import { countryFitsRegions, headcountFitsRange, parseEmployeeCount } from "@/lib/clean/headcount";
import { getPool } from "@/lib/db";
import type { IcpSettings } from "@/lib/db/schema";
import { fitBatchResponseSchema, LlmError, type LlmClient } from "@/lib/llm/types";
import { logger } from "@/lib/logger";
import { hasCompanyEnrichment } from "./keys";

interface DistinctCompanyCandidate {
  company_key: string;
  raw_company_name: string | null;
  raw_company_industry: string | null;
  raw_company_industry_tags: string | null;
  raw_company_products_services: string | null;
  raw_company_description: string | null;
  raw_company_seo_description: string | null;
  raw_company_size: string | null;
  raw_company_employee_count: string | null;
  raw_company_country: string | null;
  raw_country: string | null;
  effective_country: string | null;
}

export async function prepareCompanyFitBatches(params: {
  campaignId: string;
  settings: IcpSettings;
  promptVersion: number;
  batchSize: number;
}): Promise<{ deterministicRejectedKeys: number; cachedAppliedKeys: number; batchCount: number }> {
  const pool = getPool();

  // If batches were already materialized for this stage, do not re-number or overwrite them
  const existingRes = await pool.query<{ exists: boolean }>(
    `SELECT EXISTS(SELECT 1 FROM processing_batches WHERE campaign_id = $1 AND stage = 'company_fit') AS exists`,
    [params.campaignId],
  );
  if (existingRes.rows[0]?.exists) {
    return { deterministicRejectedKeys: 0, cachedAppliedKeys: 0, batchCount: 0 };
  }

  // 1. Apply cached decisions from company_fit_cache first
  const cacheApplied = await pool.query(
    `
    UPDATE leads l
    SET
      company_fit = c.fit,
      company_fit_reason = c.reason,
      company_fit_model = c.model,
      company_fit_prompt_version = c.prompt_version,
      company_fit_at = c.created_at,
      status = CASE WHEN c.fit = 'no_fit' THEN 'disqualified' ELSE l.status END
    FROM company_fit_cache c
    WHERE l.campaign_id = $1
      AND c.campaign_id = $1
      AND c.prompt_version = $2
      AND l.company_key = c.company_key
      AND l.status = 'imported'
      AND l.company_fit IS NULL
    `,
    [params.campaignId, params.promptVersion],
  );

  // 2. Load distinct remaining company profiles for deterministic gates + batch creation
  const { rows } = await pool.query<DistinctCompanyCandidate>(
    `
    SELECT DISTINCT ON (company_key)
      company_key,
      raw_company_name,
      raw_company_industry,
      raw_company_industry_tags,
      raw_company_products_services,
      raw_company_description,
      raw_company_seo_description,
      raw_company_size,
      raw_company_employee_count,
      raw_company_country,
      raw_country,
      effective_country
    FROM leads
    WHERE campaign_id = $1
      AND status = 'imported'
      AND company_fit IS NULL
      AND company_key IS NOT NULL
    ORDER BY company_key, row_number ASC
    `,
    [params.campaignId],
  );

  const detKeys: string[] = [];
  const detReasons: string[] = [];
  const llmKeys: string[] = [];

  for (const row of rows) {
    const enriched = hasCompanyEnrichment({
      rawCompanyIndustry: row.raw_company_industry,
      rawCompanyDescription: row.raw_company_description,
      rawCompanySeoDescription: row.raw_company_seo_description,
      rawCompanySize: row.raw_company_size,
      rawCompanyEmployeeCount: row.raw_company_employee_count,
      rawCompanyCountry: row.raw_company_country,
      rawCountry: row.raw_country,
    });

    if (!enriched) {
      detKeys.push(row.company_key);
      detReasons.push("insufficient_company_data");
      continue;
    }

    const hc = parseEmployeeCount(row.raw_company_size, row.raw_company_employee_count);
    const hcOk = headcountFitsRange(hc, params.settings.headcountMin, params.settings.headcountMax);
    if (hcOk === false) {
      detKeys.push(row.company_key);
      detReasons.push(
        `Headcount outside target range (${params.settings.headcountMin}-${params.settings.headcountMax})`,
      );
      continue;
    }

    const regionOk = countryFitsRegions(row.effective_country, params.settings.allowedRegions);
    if (regionOk === false) {
      detKeys.push(row.company_key);
      detReasons.push(
        `Company country (${row.effective_country ?? "unknown"}) outside target regions`,
      );
      continue;
    }

    llmKeys.push(row.company_key);
  }

  if (detKeys.length > 0) {
    await pool.query(
      `
      UPDATE leads l
      SET
        company_fit = 'no_fit',
        company_fit_reason = v.reason,
        company_fit_model = 'deterministic',
        company_fit_prompt_version = $2,
        company_fit_at = NOW(),
        status = 'disqualified'
      FROM UNNEST($3::text[], $4::text[]) AS v(ckey, reason)
      WHERE l.campaign_id = $1
        AND l.company_key = v.ckey
        AND l.status = 'imported'
        AND l.company_fit IS NULL
      `,
      [params.campaignId, params.promptVersion, detKeys, detReasons],
    );
  }

  // 3. Create idempotent LLM batches in one bulk UNNEST insert
  const batchIndices: number[] = [];
  const batchPayloads: string[] = [];
  for (let i = 0; i < llmKeys.length; i += params.batchSize) {
    const slice = llmKeys.slice(i, i + params.batchSize);
    batchIndices.push(batchIndices.length);
    batchPayloads.push(JSON.stringify(slice));
  }

  if (batchIndices.length > 0) {
    await pool.query(
      `
      INSERT INTO processing_batches (campaign_id, stage, batch_index, status, item_keys)
      SELECT $1, 'company_fit', v.idx, 'pending', v.keys::jsonb
      FROM UNNEST($2::int[], $3::text[]) AS v(idx, keys)
      ON CONFLICT (campaign_id, stage, batch_index) DO NOTHING
      `,
      [params.campaignId, batchIndices, batchPayloads],
    );
  }

  return {
    deterministicRejectedKeys: detKeys.length,
    cachedAppliedKeys: cacheApplied.rowCount ?? 0,
    batchCount: batchIndices.length,
  };
}

export async function processCompanyFitBatch(params: {
  campaignId: string;
  batchIndex: number;
  itemKeys: string[];
  promptBody: string;
  promptVersion: number;
  llmClient: LlmClient;
}): Promise<{
  scoredCount: number;
  errorCount: number;
  llmCalls: number;
  promptTokens: number;
  completionTokens: number;
}> {
  const startedAt = Date.now();
  const pool = getPool();

  if (params.itemKeys.length === 0) {
    return { scoredCount: 0, errorCount: 0, llmCalls: 0, promptTokens: 0, completionTokens: 0 };
  }

  const { rows: profiles } = await pool.query<DistinctCompanyCandidate>(
    `
    SELECT DISTINCT ON (company_key)
      company_key,
      raw_company_name,
      raw_company_industry,
      raw_company_industry_tags,
      raw_company_products_services,
      raw_company_description,
      raw_company_seo_description,
      raw_company_size,
      raw_company_employee_count,
      raw_company_country,
      raw_country,
      effective_country
    FROM leads
    WHERE campaign_id = $1
      AND company_key = ANY($2::text[])
    ORDER BY company_key, row_number ASC
    `,
    [params.campaignId, params.itemKeys],
  );

  // Filter out anything already cached in case of partial retry
  const { rows: cachedRows } = await pool.query<{ company_key: string }>(
    `
    SELECT company_key
    FROM company_fit_cache
    WHERE campaign_id = $1
      AND prompt_version = $2
      AND company_key = ANY($3::text[])
    `,
    [params.campaignId, params.promptVersion, params.itemKeys],
  );
  const alreadyCached = new Set(cachedRows.map((r) => r.company_key));
  const toClassify = profiles.filter((p) => !alreadyCached.has(p.company_key));

  const formatItem = (p: DistinctCompanyCandidate) => ({
    id: p.company_key,
    company_name: p.raw_company_name,
    industry: p.raw_company_industry,
    industry_tags: p.raw_company_industry_tags,
    products_and_services: p.raw_company_products_services,
    description: (p.raw_company_description ?? "").slice(0, 1200) || null,
    seo_description: (p.raw_company_seo_description ?? "").slice(0, 400) || null,
    numeric_size: p.raw_company_size,
    employee_bucket: p.raw_company_employee_count,
    company_country: p.effective_country,
  });

  const resolved = new Map<string, { fit: "fit" | "no_fit"; reason: string; model: string }>();
  let llmCalls = 0;
  let promptTokens = 0;
  let completionTokens = 0;

  const runBatchCall = async (subset: DistinctCompanyCandidate[]) => {
    if (subset.length === 0) return;
    llmCalls++;
    const res = await params.llmClient.generateJson(
      {
        systemPrompt: params.promptBody,
        userPrompt: JSON.stringify({ items: subset.map(formatItem) }),
        temperature: 0,
      },
      fitBatchResponseSchema,
    );
    promptTokens += res.usage.promptTokens;
    completionTokens += res.usage.completionTokens;

    const validIds = new Set(subset.map((s) => s.company_key));
    for (const item of res.data.results) {
      if (validIds.has(item.id)) {
        resolved.set(item.id, { fit: item.fit, reason: item.reason, model: res.model });
      }
    }
  };

  if (toClassify.length > 0) {
    try {
      await runBatchCall(toClassify);
    } catch (err) {
      if (err instanceof LlmError) {
        throw err;
      }
      logger.warn("company_fit_batch_parse_error", {
        campaignId: params.campaignId,
        stage: "company_fit",
        batchIndex: params.batchIndex,
        error: err instanceof Error ? err.message : String(err),
      });
    }

    // Retry only missing/invalid items once
    const missing = toClassify.filter((p) => !resolved.has(p.company_key));
    if (missing.length > 0) {
      try {
        await runBatchCall(missing);
      } catch (err) {
        if (err instanceof LlmError) {
          throw err;
        }
        logger.error("company_fit_retry_failed", {
          campaignId: params.campaignId,
          stage: "company_fit",
          batchIndex: params.batchIndex,
          count: missing.length,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  // Persist resolved decisions to company_fit_cache and fan out to leads
  if (resolved.size > 0) {
    const cKeys: string[] = [];
    const cFits: string[] = [];
    const cReasons: string[] = [];
    const cModels: string[] = [];

    for (const [k, v] of resolved.entries()) {
      cKeys.push(k);
      cFits.push(v.fit);
      cReasons.push(v.reason);
      cModels.push(v.model);
    }

    await pool.query(
      `
      INSERT INTO company_fit_cache (campaign_id, company_key, prompt_version, fit, reason, model)
      SELECT $1, v.ckey, $2, v.fit, v.reason, v.model
      FROM UNNEST($3::text[], $4::text[], $5::text[], $6::text[]) AS v(ckey, fit, reason, model)
      ON CONFLICT (campaign_id, company_key, prompt_version) DO NOTHING
      `,
      [params.campaignId, params.promptVersion, cKeys, cFits, cReasons, cModels],
    );
  }

  // Fan out ALL cached results for params.itemKeys (covers both newly scored and previously cached)
  await pool.query(
    `
    UPDATE leads l
    SET
      company_fit = c.fit,
      company_fit_reason = c.reason,
      company_fit_model = c.model,
      company_fit_prompt_version = c.prompt_version,
      company_fit_at = NOW(),
      status = CASE WHEN c.fit = 'no_fit' THEN 'disqualified' ELSE l.status END
    FROM company_fit_cache c
    WHERE l.campaign_id = $1
      AND c.campaign_id = $1
      AND c.prompt_version = $2
      AND l.company_key = c.company_key
      AND l.company_key = ANY($3::text[])
      AND l.status = 'imported'
    `,
    [params.campaignId, params.promptVersion, params.itemKeys],
  );

  // Mark any still-unresolved items as error (never silently default to no_fit)
  const failedKeys = toClassify.map((p) => p.company_key).filter((k) => !resolved.has(k));

  if (failedKeys.length > 0) {
    await pool.query(
      `
      UPDATE leads
      SET
        company_fit = 'error',
        company_fit_reason = 'Model failed to classify company after retry',
        company_fit_model = $2,
        company_fit_prompt_version = $3,
        company_fit_at = NOW()
      WHERE campaign_id = $1
        AND company_key = ANY($4::text[])
        AND status = 'imported'
      `,
      [params.campaignId, params.llmClient.model, params.promptVersion, failedKeys],
    );

    await pool.query(
      `
      INSERT INTO processing_errors (campaign_id, stage, batch_index, item_key, message)
      SELECT $1, 'company_fit', $2, k, 'Model returned missing or invalid JSON output after retry'
      FROM UNNEST($3::text[]) AS k
      `,
      [params.campaignId, params.batchIndex, failedKeys],
    );
  }

  if (llmCalls > 0) {
    await pool.query(
      `
      UPDATE campaigns
      SET
        total_llm_calls = total_llm_calls + $2,
        total_prompt_tokens = total_prompt_tokens + $3,
        total_completion_tokens = total_completion_tokens + $4,
        updated_at = NOW()
      WHERE id = $1
      `,
      [params.campaignId, llmCalls, promptTokens, completionTokens],
    );
  }

  logger.info("company_fit_batch_completed", {
    campaignId: params.campaignId,
    stage: "company_fit",
    batchIndex: params.batchIndex,
    count: resolved.size,
    failedCount: failedKeys.length,
    promptTokens,
    completionTokens,
    durationMs: Date.now() - startedAt,
  });

  return {
    scoredCount: resolved.size,
    errorCount: failedKeys.length,
    llmCalls,
    promptTokens,
    completionTokens,
  };
}
