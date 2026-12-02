import { getPool } from "@/lib/db";
import { fitBatchResponseSchema, LlmError, type LlmClient } from "@/lib/llm/types";
import { logger } from "@/lib/logger";

interface DistinctTitleCandidate {
  title_key: string;
  raw_title: string | null;
  raw_seniority: string | null;
  raw_department: string | null;
}

export async function prepareTitleFitBatches(params: {
  campaignId: string;
  promptVersion: number;
  batchSize: number;
}): Promise<{ cachedAppliedKeys: number; batchCount: number }> {
  const pool = getPool();

  // If batches were already materialized for this stage, do not re-number or overwrite them
  const existingRes = await pool.query<{ exists: boolean }>(
    `SELECT EXISTS(SELECT 1 FROM processing_batches WHERE campaign_id = $1 AND stage = 'title_fit') AS exists`,
    [params.campaignId],
  );
  if (existingRes.rows[0]?.exists) {
    return { cachedAppliedKeys: 0, batchCount: 0 };
  }

  // Apply cached decisions from title_fit_cache first
  const cacheApplied = await pool.query(
    `
    UPDATE leads l
    SET
      title_fit = c.fit,
      title_fit_reason = c.reason,
      title_fit_model = c.model,
      title_fit_prompt_version = c.prompt_version,
      title_fit_at = c.created_at,
      status = CASE WHEN c.fit = 'no_fit' THEN 'disqualified' ELSE l.status END
    FROM title_fit_cache c
    WHERE l.campaign_id = $1
      AND c.campaign_id = $1
      AND c.prompt_version = $2
      AND l.title_key = c.title_key
      AND l.status = 'imported'
      AND l.company_fit = 'fit'
      AND l.title_fit IS NULL
    `,
    [params.campaignId, params.promptVersion],
  );

  const { rows } = await pool.query<{ title_key: string }>(
    `
    SELECT DISTINCT title_key
    FROM leads
    WHERE campaign_id = $1
      AND status = 'imported'
      AND company_fit = 'fit'
      AND title_fit IS NULL
      AND title_key IS NOT NULL
    ORDER BY title_key ASC
    `,
    [params.campaignId],
  );

  const keys = rows.map((r) => r.title_key);
  const batchIndices: number[] = [];
  const batchPayloads: string[] = [];
  for (let i = 0; i < keys.length; i += params.batchSize) {
    const slice = keys.slice(i, i + params.batchSize);
    batchIndices.push(batchIndices.length);
    batchPayloads.push(JSON.stringify(slice));
  }

  if (batchIndices.length > 0) {
    await pool.query(
      `
      INSERT INTO processing_batches (campaign_id, stage, batch_index, status, item_keys)
      SELECT $1, 'title_fit', v.idx, 'pending', v.keys::jsonb
      FROM UNNEST($2::int[], $3::text[]) AS v(idx, keys)
      ON CONFLICT (campaign_id, stage, batch_index) DO NOTHING
      `,
      [params.campaignId, batchIndices, batchPayloads],
    );
  }

  return {
    cachedAppliedKeys: cacheApplied.rowCount ?? 0,
    batchCount: batchIndices.length,
  };
}

export async function processTitleFitBatch(params: {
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

  const { rows: profiles } = await pool.query<DistinctTitleCandidate>(
    `
    SELECT DISTINCT ON (title_key)
      title_key,
      raw_title,
      raw_seniority,
      raw_department
    FROM leads
    WHERE campaign_id = $1
      AND company_fit = 'fit'
      AND title_key = ANY($2::text[])
    ORDER BY title_key, row_number ASC
    `,
    [params.campaignId, params.itemKeys],
  );

  const { rows: cachedRows } = await pool.query<{ title_key: string }>(
    `
    SELECT title_key
    FROM title_fit_cache
    WHERE campaign_id = $1
      AND prompt_version = $2
      AND title_key = ANY($3::text[])
    `,
    [params.campaignId, params.promptVersion, params.itemKeys],
  );
  const alreadyCached = new Set(cachedRows.map((r) => r.title_key));
  const toClassify = profiles.filter((p) => !alreadyCached.has(p.title_key));

  const formatItem = (p: DistinctTitleCandidate) => ({
    id: p.title_key,
    title: p.raw_title,
    seniority: p.raw_seniority,
    department: p.raw_department,
  });

  const resolved = new Map<string, { fit: "fit" | "no_fit"; reason: string; model: string }>();
  let llmCalls = 0;
  let promptTokens = 0;
  let completionTokens = 0;

  const runBatchCall = async (subset: DistinctTitleCandidate[]) => {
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

    const validIds = new Set(subset.map((s) => s.title_key));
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
      logger.warn("title_fit_batch_parse_error", {
        campaignId: params.campaignId,
        stage: "title_fit",
        batchIndex: params.batchIndex,
        error: err instanceof Error ? err.message : String(err),
      });
    }

    const missing = toClassify.filter((p) => !resolved.has(p.title_key));
    if (missing.length > 0) {
      try {
        await runBatchCall(missing);
      } catch (err) {
        if (err instanceof LlmError) {
          throw err;
        }
        logger.error("title_fit_retry_failed", {
          campaignId: params.campaignId,
          stage: "title_fit",
          batchIndex: params.batchIndex,
          count: missing.length,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  if (resolved.size > 0) {
    const tKeys: string[] = [];
    const tFits: string[] = [];
    const tReasons: string[] = [];
    const tModels: string[] = [];

    for (const [k, v] of resolved.entries()) {
      tKeys.push(k);
      tFits.push(v.fit);
      tReasons.push(v.reason);
      tModels.push(v.model);
    }

    await pool.query(
      `
      INSERT INTO title_fit_cache (campaign_id, title_key, prompt_version, fit, reason, model)
      SELECT $1, v.tkey, $2, v.fit, v.reason, v.model
      FROM UNNEST($3::text[], $4::text[], $5::text[], $6::text[]) AS v(tkey, fit, reason, model)
      ON CONFLICT (campaign_id, title_key, prompt_version) DO NOTHING
      `,
      [params.campaignId, params.promptVersion, tKeys, tFits, tReasons, tModels],
    );
  }

  await pool.query(
    `
    UPDATE leads l
    SET
      title_fit = c.fit,
      title_fit_reason = c.reason,
      title_fit_model = c.model,
      title_fit_prompt_version = c.prompt_version,
      title_fit_at = NOW(),
      status = CASE WHEN c.fit = 'no_fit' THEN 'disqualified' ELSE l.status END
    FROM title_fit_cache c
    WHERE l.campaign_id = $1
      AND c.campaign_id = $1
      AND c.prompt_version = $2
      AND l.title_key = c.title_key
      AND l.title_key = ANY($3::text[])
      AND l.company_fit = 'fit'
      AND l.status = 'imported'
    `,
    [params.campaignId, params.promptVersion, params.itemKeys],
  );

  const failedKeys = toClassify.map((p) => p.title_key).filter((k) => !resolved.has(k));

  if (failedKeys.length > 0) {
    await pool.query(
      `
      UPDATE leads
      SET
        title_fit = 'error',
        title_fit_reason = 'Model failed to classify title after retry',
        title_fit_model = $2,
        title_fit_prompt_version = $3,
        title_fit_at = NOW()
      WHERE campaign_id = $1
        AND company_fit = 'fit'
        AND title_key = ANY($4::text[])
        AND status = 'imported'
      `,
      [params.campaignId, params.llmClient.model, params.promptVersion, failedKeys],
    );

    await pool.query(
      `
      INSERT INTO processing_errors (campaign_id, stage, batch_index, item_key, message)
      SELECT $1, 'title_fit', $2, k, 'Model returned missing or invalid JSON output after retry'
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

  logger.info("title_fit_batch_completed", {
    campaignId: params.campaignId,
    stage: "title_fit",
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
