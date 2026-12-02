import crypto from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import pLimit from "p-limit";
import { getConfig } from "@/lib/config";
import { getDb, getPool, isTransientDbError, withDbRetry } from "@/lib/db";
import { campaigns, processingBatches, promptVersions } from "@/lib/db/schema";
import { createLlmClient } from "@/lib/llm/client";
import type { LlmClient } from "@/lib/llm/types";
import { logger } from "@/lib/logger";
import { prepareCompanyFitBatches, processCompanyFitBatch } from "@/lib/pipeline/company-fit";
import { runPostProcessingStage } from "@/lib/pipeline/post-process";
import { runPreprocessingStage } from "@/lib/pipeline/preprocess";
import { generateCampaignPrompts } from "@/lib/pipeline/prompts";
import { refreshCampaignStats } from "@/lib/pipeline/stats";
import { prepareTitleFitBatches, processTitleFitBatch } from "@/lib/pipeline/title-fit";

const WORKER_TIME_BUDGET_MS = 32_000;
const BATCH_LEASE_SECONDS = 45;

export interface WorkerTickResult {
  status: string;
  currentStage: string;
  progressed: boolean;
  shouldContinue: boolean;
  message?: string;
}

async function recordStageTiming(campaignId: string, stage: string, deltaMs: number) {
  const pool = getPool();
  await withDbRetry(() =>
    pool.query(
      `
    UPDATE campaigns
    SET stage_timings = jsonb_set(
      COALESCE(stage_timings, '{}'::jsonb),
      ARRAY[$2],
      to_jsonb(COALESCE((stage_timings->>$2)::int, 0) + $3)
    ),
    updated_at = NOW()
    WHERE id = $1
    `,
      [campaignId, stage, Math.max(0, Math.round(deltaMs))],
    ),
  );
}

async function acquireStageLease(
  campaignId: string,
  stage: string,
  workerId: string,
): Promise<boolean> {
  const pool = getPool();
  const { rows } = await withDbRetry(() =>
    pool.query<{ id: string }>(
      `
    INSERT INTO processing_jobs (campaign_id, stage, status, locked_by, locked_until, updated_at)
    VALUES ($1, $2, 'running', $3, NOW() + INTERVAL '50 seconds', NOW())
    ON CONFLICT (campaign_id) DO UPDATE
    SET
      stage = EXCLUDED.stage,
      status = 'running',
      locked_by = EXCLUDED.locked_by,
      locked_until = EXCLUDED.locked_until,
      updated_at = NOW()
    WHERE processing_jobs.locked_until IS NULL
       OR processing_jobs.locked_until < NOW()
    RETURNING id
    `,
      [campaignId, stage, workerId],
    ),
  );
  return rows.length > 0;
}

async function releaseStageLease(campaignId: string, workerId: string): Promise<void> {
  const pool = getPool();
  await withDbRetry(() =>
    pool.query(
      `UPDATE processing_jobs SET locked_until = NULL, locked_by = NULL, updated_at = NOW() WHERE campaign_id = $1 AND locked_by = $2`,
      [campaignId, workerId],
    ),
  );
}

async function claimNextBatch(
  campaignId: string,
  stage: "company_fit" | "title_fit",
  workerId: string,
): Promise<{ id: string; batchIndex: number; itemKeys: string[] } | null> {
  const pool = getPool();
  const { rows } = await withDbRetry(() =>
    pool.query<{
      id: string;
      batch_index: number;
      item_keys: string[];
    }>(
      `
    WITH candidate AS (
      SELECT id
      FROM processing_batches
      WHERE campaign_id = $1
        AND stage = $2
        AND (
          status = 'pending'
          OR (status = 'running' AND locked_until < NOW())
        )
      ORDER BY batch_index ASC
      LIMIT 1
      FOR UPDATE SKIP LOCKED
    )
    UPDATE processing_batches pb
    SET
      status = 'running',
      attempts = pb.attempts + 1,
      locked_by = $3,
      locked_until = NOW() + ($4 || ' seconds')::interval,
      updated_at = NOW()
    FROM candidate c
    WHERE pb.id = c.id
    RETURNING pb.id, pb.batch_index, pb.item_keys
    `,
      [campaignId, stage, workerId, String(BATCH_LEASE_SECONDS)],
    ),
  );

  const row = rows[0];
  if (!row) return null;
  return { id: row.id, batchIndex: row.batch_index, itemKeys: row.item_keys };
}

async function runTrackedFitBatch(batchId: string, execute: () => Promise<unknown>): Promise<void> {
  const db = getDb();
  try {
    await execute();
    await withDbRetry(() =>
      db
        .update(processingBatches)
        .set({ status: "completed", lockedUntil: null, updatedAt: new Date() })
        .where(eq(processingBatches.id, batchId)),
    );
  } catch (err) {
    if (isTransientDbError(err)) {
      // Release transient socket-error batches back to pending so the next tick retries cleanly.
      await withDbRetry(() =>
        db
          .update(processingBatches)
          .set({ status: "pending", lockedUntil: null, updatedAt: new Date() })
          .where(eq(processingBatches.id, batchId)),
      ).catch(() => undefined);
    } else {
      await withDbRetry(() =>
        db
          .update(processingBatches)
          .set({
            status: "failed",
            lockedUntil: null,
            lastError: err instanceof Error ? err.message : String(err),
            updatedAt: new Date(),
          })
          .where(eq(processingBatches.id, batchId)),
      ).catch(() => undefined);
    }
    throw err;
  }
}

async function getActivePrompt(campaignId: string, kind: "company_fit" | "title_fit") {
  const db = getDb();
  const [row] = await withDbRetry(() =>
    db
      .select()
      .from(promptVersions)
      .where(
        and(
          eq(promptVersions.campaignId, campaignId),
          eq(promptVersions.kind, kind),
          eq(promptVersions.isActive, true),
        ),
      )
      .orderBy(desc(promptVersions.version))
      .limit(1),
  );
  return row ?? null;
}

export async function runWorkerTick(
  campaignId: string,
  options?: { llmClient?: LlmClient },
): Promise<WorkerTickResult> {
  const cfg = getConfig();
  const db = getDb();
  const pool = getPool();
  const workerId = crypto.randomUUID();
  const tickStart = Date.now();
  const llmClient = options?.llmClient ?? createLlmClient();

  const [campaign] = await withDbRetry(() =>
    db.select().from(campaigns).where(eq(campaigns.id, campaignId)).limit(1),
  );

  if (!campaign) {
    throw new Error("Campaign not found");
  }

  if (
    campaign.status === "COMPLETED" ||
    campaign.status === "FAILED" ||
    campaign.status === "PAUSED"
  ) {
    return {
      status: campaign.status,
      currentStage: campaign.currentStage,
      progressed: false,
      shouldContinue: false,
    };
  }

  if (campaign.pauseRequested || campaign.stopRequested) {
    await db
      .update(campaigns)
      .set({
        status: "PAUSED",
        pauseRequested: false,
        stopRequested: false,
        updatedAt: new Date(),
      })
      .where(eq(campaigns.id, campaignId));
    return {
      status: "PAUSED",
      currentStage: campaign.currentStage,
      progressed: false,
      shouldContinue: false,
    };
  }

  // Ensure startedAt is set on first active tick
  if (!campaign.startedAt) {
    await db
      .update(campaigns)
      .set({ startedAt: new Date(), updatedAt: new Date() })
      .where(eq(campaigns.id, campaignId));
  }

  try {
    // Stage 1: Preprocessing
    if (campaign.status === "UPLOADED" || campaign.status === "PREPROCESSING") {
      const leased = await acquireStageLease(campaignId, "clean", workerId);
      if (!leased) {
        return {
          status: campaign.status,
          currentStage: campaign.currentStage,
          progressed: false,
          shouldContinue: false,
        };
      }
      try {
        await db
          .update(campaigns)
          .set({ status: "PREPROCESSING", currentStage: "clean", updatedAt: new Date() })
          .where(eq(campaigns.id, campaignId));

        const stageStart = Date.now();
        const summary = await runPreprocessingStage(campaignId);
        await recordStageTiming(campaignId, "clean", Date.now() - stageStart);

        if (summary.remaining === 0) {
          await db
            .update(campaigns)
            .set({
              status: "COMPLETED",
              currentStage: "completed",
              finishedAt: new Date(),
              error: null,
              updatedAt: new Date(),
            })
            .where(eq(campaigns.id, campaignId));
          return {
            status: "COMPLETED",
            currentStage: "completed",
            progressed: true,
            shouldContinue: false,
            message: "Completed cleanly with zero leads remaining after preprocessing.",
          };
        }

        await db
          .update(campaigns)
          .set({ status: "PROMPT_READY", currentStage: "company_fit", updatedAt: new Date() })
          .where(eq(campaigns.id, campaignId));

        return {
          status: "PROMPT_READY",
          currentStage: "company_fit",
          progressed: true,
          shouldContinue: true,
        };
      } finally {
        await releaseStageLease(campaignId, workerId);
      }
    }

    // Stage 2: Prompt generation + prepare company_fit batches
    if (campaign.status === "PROMPT_READY") {
      const leased = await acquireStageLease(campaignId, "prompt_generation", workerId);
      if (!leased) {
        return {
          status: campaign.status,
          currentStage: campaign.currentStage,
          progressed: false,
          shouldContinue: false,
        };
      }
      try {
        const stageStart = Date.now();
        const generated = await generateCampaignPrompts(campaignId, llmClient);
        await prepareCompanyFitBatches({
          campaignId,
          settings: generated.settings,
          promptVersion: generated.companyPromptVersion,
          batchSize: cfg.COMPANY_FIT_BATCH_SIZE,
        });
        await refreshCampaignStats(campaignId);
        await recordStageTiming(campaignId, "prompt_generation", Date.now() - stageStart);

        await db
          .update(campaigns)
          .set({ status: "COMPANY_FIT", currentStage: "company_fit", updatedAt: new Date() })
          .where(eq(campaigns.id, campaignId));

        return {
          status: "COMPANY_FIT",
          currentStage: "company_fit",
          progressed: true,
          shouldContinue: true,
        };
      } finally {
        await releaseStageLease(campaignId, workerId);
      }
    }

    // Stage 3: Company Fit
    if (campaign.status === "COMPANY_FIT") {
      const activePrompt = await getActivePrompt(campaignId, "company_fit");
      if (!activePrompt) {
        throw new Error("Active company-fit prompt not found");
      }
      const settings = campaign.icpSettings;
      if (!settings) {
        throw new Error("ICP settings missing on campaign");
      }

      // Ensure batches exist if campaign resumed or re-run directly into COMPANY_FIT
      await prepareCompanyFitBatches({
        campaignId,
        settings,
        promptVersion: activePrompt.version,
        batchSize: cfg.COMPANY_FIT_BATCH_SIZE,
      });

      const stageStart = Date.now();
      const limit = pLimit(cfg.MAX_CONCURRENT_BATCHES);
      let anyBatchWorked = false;

      while (Date.now() - tickStart < WORKER_TIME_BUDGET_MS) {
        const [fresh] = await db
          .select({
            pauseRequested: campaigns.pauseRequested,
            stopRequested: campaigns.stopRequested,
          })
          .from(campaigns)
          .where(eq(campaigns.id, campaignId))
          .limit(1);

        if (fresh?.pauseRequested || fresh?.stopRequested) {
          await db
            .update(campaigns)
            .set({
              status: "PAUSED",
              pauseRequested: false,
              stopRequested: false,
              updatedAt: new Date(),
            })
            .where(eq(campaigns.id, campaignId));
          await refreshCampaignStats(campaignId);
          return {
            status: "PAUSED",
            currentStage: "company_fit",
            progressed: anyBatchWorked,
            shouldContinue: false,
          };
        }

        const claimed: Array<{ id: string; batchIndex: number; itemKeys: string[] }> = [];
        for (let i = 0; i < cfg.MAX_CONCURRENT_BATCHES; i++) {
          const b = await claimNextBatch(campaignId, "company_fit", workerId);
          if (!b) break;
          claimed.push(b);
        }

        if (claimed.length === 0) break;
        anyBatchWorked = true;

        await Promise.all(
          claimed.map((batch) =>
            limit(() =>
              runTrackedFitBatch(batch.id, () =>
                processCompanyFitBatch({
                  campaignId,
                  batchIndex: batch.batchIndex,
                  itemKeys: batch.itemKeys,
                  promptBody: activePrompt.body,
                  promptVersion: activePrompt.version,
                  llmClient,
                }),
              ),
            ),
          ),
        );

        await withDbRetry(() => refreshCampaignStats(campaignId));
      }

      await recordStageTiming(campaignId, "company_fit", Date.now() - stageStart);

      const remainingRes = await withDbRetry(() =>
        pool.query<{ cnt: number }>(
          `
        SELECT COUNT(*)::int AS cnt
        FROM processing_batches
        WHERE campaign_id = $1
          AND stage = 'company_fit'
          AND status IN ('pending', 'running')
        `,
          [campaignId],
        ),
      );

      if ((remainingRes.rows[0]?.cnt ?? 0) === 0) {
        const titlePrompt = await getActivePrompt(campaignId, "title_fit");
        if (!titlePrompt) {
          throw new Error("Active title-fit prompt not found");
        }
        await prepareTitleFitBatches({
          campaignId,
          promptVersion: titlePrompt.version,
          batchSize: cfg.TITLE_FIT_BATCH_SIZE,
        });
        await refreshCampaignStats(campaignId);
        await db
          .update(campaigns)
          .set({ status: "TITLE_FIT", currentStage: "title_fit", updatedAt: new Date() })
          .where(eq(campaigns.id, campaignId));

        return {
          status: "TITLE_FIT",
          currentStage: "title_fit",
          progressed: true,
          shouldContinue: true,
        };
      }

      return {
        status: "COMPANY_FIT",
        currentStage: "company_fit",
        progressed: anyBatchWorked,
        shouldContinue: true,
      };
    }

    // Stage 4: Title Fit
    if (campaign.status === "TITLE_FIT") {
      const activePrompt = await getActivePrompt(campaignId, "title_fit");
      if (!activePrompt) {
        throw new Error("Active title-fit prompt not found");
      }

      await prepareTitleFitBatches({
        campaignId,
        promptVersion: activePrompt.version,
        batchSize: cfg.TITLE_FIT_BATCH_SIZE,
      });

      const stageStart = Date.now();
      const limit = pLimit(cfg.MAX_CONCURRENT_BATCHES);
      let anyBatchWorked = false;

      while (Date.now() - tickStart < WORKER_TIME_BUDGET_MS) {
        const [fresh] = await db
          .select({
            pauseRequested: campaigns.pauseRequested,
            stopRequested: campaigns.stopRequested,
          })
          .from(campaigns)
          .where(eq(campaigns.id, campaignId))
          .limit(1);

        if (fresh?.pauseRequested || fresh?.stopRequested) {
          await db
            .update(campaigns)
            .set({
              status: "PAUSED",
              pauseRequested: false,
              stopRequested: false,
              updatedAt: new Date(),
            })
            .where(eq(campaigns.id, campaignId));
          await refreshCampaignStats(campaignId);
          return {
            status: "PAUSED",
            currentStage: "title_fit",
            progressed: anyBatchWorked,
            shouldContinue: false,
          };
        }

        const claimed: Array<{ id: string; batchIndex: number; itemKeys: string[] }> = [];
        for (let i = 0; i < cfg.MAX_CONCURRENT_BATCHES; i++) {
          const b = await claimNextBatch(campaignId, "title_fit", workerId);
          if (!b) break;
          claimed.push(b);
        }

        if (claimed.length === 0) break;
        anyBatchWorked = true;

        await Promise.all(
          claimed.map((batch) =>
            limit(() =>
              runTrackedFitBatch(batch.id, () =>
                processTitleFitBatch({
                  campaignId,
                  batchIndex: batch.batchIndex,
                  itemKeys: batch.itemKeys,
                  promptBody: activePrompt.body,
                  promptVersion: activePrompt.version,
                  llmClient,
                }),
              ),
            ),
          ),
        );

        await withDbRetry(() => refreshCampaignStats(campaignId));
      }

      await recordStageTiming(campaignId, "title_fit", Date.now() - stageStart);

      const remainingRes = await withDbRetry(() =>
        pool.query<{ cnt: number }>(
          `
        SELECT COUNT(*)::int AS cnt
        FROM processing_batches
        WHERE campaign_id = $1
          AND stage = 'title_fit'
          AND status IN ('pending', 'running')
        `,
          [campaignId],
        ),
      );

      if ((remainingRes.rows[0]?.cnt ?? 0) === 0) {
        await db
          .update(campaigns)
          .set({ status: "POST_PROCESSING", currentStage: "finalize", updatedAt: new Date() })
          .where(eq(campaigns.id, campaignId));

        return {
          status: "POST_PROCESSING",
          currentStage: "finalize",
          progressed: true,
          shouldContinue: true,
        };
      }

      return {
        status: "TITLE_FIT",
        currentStage: "title_fit",
        progressed: anyBatchWorked,
        shouldContinue: true,
      };
    }

    // Stage 5: Post-processing & finalize
    if (campaign.status === "POST_PROCESSING") {
      const leased = await acquireStageLease(campaignId, "finalize", workerId);
      if (!leased) {
        return {
          status: campaign.status,
          currentStage: campaign.currentStage,
          progressed: false,
          shouldContinue: false,
        };
      }
      try {
        const stageStart = Date.now();
        await runPostProcessingStage(campaignId);
        await recordStageTiming(campaignId, "finalize", Date.now() - stageStart);

        await db
          .update(campaigns)
          .set({
            status: "COMPLETED",
            currentStage: "completed",
            finishedAt: new Date(),
            error: null,
            updatedAt: new Date(),
          })
          .where(eq(campaigns.id, campaignId));

        return {
          status: "COMPLETED",
          currentStage: "completed",
          progressed: true,
          shouldContinue: false,
        };
      } finally {
        await releaseStageLease(campaignId, workerId);
      }
    }

    return {
      status: campaign.status,
      currentStage: campaign.currentStage,
      progressed: false,
      shouldContinue: false,
    };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    if (isTransientDbError(err)) {
      logger.warn("worker_tick_transient_db_error", {
        campaignId,
        stage: campaign.currentStage,
        error: rawMsg,
      });
      return {
        status: campaign.status,
        currentStage: campaign.currentStage,
        progressed: false,
        shouldContinue: true,
      };
    }

    const safeMsg = rawMsg.includes("LLM_API_KEY")
      ? "LLM API key is missing or invalid. Check your server environment configuration."
      : `A processing batch failed (${campaign.currentStage}): completed batches are saved and you can retry or resume.`;

    logger.error("worker_tick_failed", {
      campaignId,
      stage: campaign.currentStage,
      error: rawMsg,
    });

    await withDbRetry(() =>
      db
        .update(campaigns)
        .set({
          status: "FAILED",
          error: safeMsg,
          updatedAt: new Date(),
        })
        .where(eq(campaigns.id, campaignId)),
    );

    return {
      status: "FAILED",
      currentStage: campaign.currentStage,
      progressed: false,
      shouldContinue: false,
      message: safeMsg,
    };
  }
}

export async function triggerNextWorkerTick(campaignId: string): Promise<void> {
  const cfg = getConfig();
  const explicitAppUrl = process.env.NEXT_PUBLIC_APP_URL?.trim();
  const platformUrl =
    process.env.RENDER_EXTERNAL_URL?.trim() ||
    (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL.trim()}` : undefined);
  const baseUrl = (explicitAppUrl || platformUrl || cfg.NEXT_PUBLIC_APP_URL).replace(/\/$/, "");
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (cfg.CRON_SECRET) {
    headers["x-worker-secret"] = cfg.CRON_SECRET;
  }

  try {
    await fetch(`${baseUrl}/api/campaigns/${campaignId}/worker`, {
      method: "POST",
      headers,
      signal: AbortSignal.timeout(1500),
    });
  } catch {
    // Expected on short dispatch timeout; client polling & cron rescue serve as fallback
  }
}

export async function prepareRerunFit(campaignId: string): Promise<void> {
  const pool = getPool();
  await pool.query(
    `
    UPDATE leads
    SET
      status = 'imported',
      drop_reason = NULL,
      drop_sub_reason = NULL,
      company_fit = NULL,
      company_fit_reason = NULL,
      company_fit_model = NULL,
      company_fit_prompt_version = NULL,
      company_fit_at = NULL,
      title_fit = NULL,
      title_fit_reason = NULL,
      title_fit_model = NULL,
      title_fit_prompt_version = NULL,
      title_fit_at = NULL,
      qualified_at = NULL
    WHERE campaign_id = $1
      AND (drop_reason IS NULL OR drop_reason NOT IN ('blank_email', 'malformed_email', 'duplicate_email'))
    `,
    [campaignId],
  );

  await pool.query(`DELETE FROM processing_batches WHERE campaign_id = $1`, [campaignId]);
  await pool.query(`DELETE FROM processing_errors WHERE campaign_id = $1`, [campaignId]);

  await pool.query(
    `
    UPDATE campaigns
    SET
      status = 'COMPANY_FIT',
      current_stage = 'company_fit',
      pause_requested = false,
      stop_requested = false,
      finished_at = NULL,
      error = NULL,
      updated_at = NOW()
    WHERE id = $1
    `,
    [campaignId],
  );

  await refreshCampaignStats(campaignId);
}

export async function prepareRetryFailed(campaignId: string): Promise<{ retriedStage: string }> {
  const pool = getPool();

  const errCounts = await pool.query<{ company_errs: number; title_errs: number }>(
    `
    SELECT
      COUNT(*) FILTER (WHERE company_fit = 'error')::int AS company_errs,
      COUNT(*) FILTER (WHERE company_fit = 'fit' AND title_fit = 'error')::int AS title_errs
    FROM leads
    WHERE campaign_id = $1
    `,
    [campaignId],
  );

  const companyErrs = errCounts.rows[0]?.company_errs ?? 0;
  const titleErrs = errCounts.rows[0]?.title_errs ?? 0;

  const failedBatchRes = await pool.query<{ stage: string; cnt: number }>(
    `SELECT stage, COUNT(*)::int AS cnt FROM processing_batches WHERE campaign_id = $1 AND status = 'failed' GROUP BY stage`,
    [campaignId],
  );
  const failedCompanyBatches = failedBatchRes.rows.find((r) => r.stage === "company_fit")?.cnt ?? 0;
  const failedTitleBatches = failedBatchRes.rows.find((r) => r.stage === "title_fit")?.cnt ?? 0;

  await pool.query(
    `UPDATE processing_batches SET status = 'pending', locked_until = NULL WHERE campaign_id = $1 AND status = 'failed'`,
    [campaignId],
  );

  if (companyErrs > 0 || failedCompanyBatches > 0) {
    if (companyErrs > 0) {
      await pool.query(
        `
        UPDATE leads
        SET company_fit = NULL, company_fit_reason = NULL, status = 'imported'
        WHERE campaign_id = $1 AND company_fit = 'error'
        `,
        [campaignId],
      );
      await pool.query(
        `DELETE FROM processing_batches WHERE campaign_id = $1 AND stage = 'company_fit'`,
        [campaignId],
      );
    }
    await pool.query(
      `UPDATE campaigns SET status = 'COMPANY_FIT', current_stage = 'company_fit', error = NULL, finished_at = NULL, updated_at = NOW() WHERE id = $1`,
      [campaignId],
    );
    await refreshCampaignStats(campaignId);
    return { retriedStage: "company_fit" };
  }

  if (titleErrs > 0 || failedTitleBatches > 0) {
    if (titleErrs > 0) {
      await pool.query(
        `
        UPDATE leads
        SET title_fit = NULL, title_fit_reason = NULL, status = 'imported'
        WHERE campaign_id = $1 AND company_fit = 'fit' AND title_fit = 'error'
        `,
        [campaignId],
      );
      await pool.query(
        `DELETE FROM processing_batches WHERE campaign_id = $1 AND stage = 'title_fit'`,
        [campaignId],
      );
    }
    await pool.query(
      `UPDATE campaigns SET status = 'TITLE_FIT', current_stage = 'title_fit', error = NULL, finished_at = NULL, updated_at = NOW() WHERE id = $1`,
      [campaignId],
    );
    await refreshCampaignStats(campaignId);
    return { retriedStage: "title_fit" };
  }

  // Otherwise resume whatever stage failed
  const [camp] = await getDb()
    .select({ currentStage: campaigns.currentStage })
    .from(campaigns)
    .where(eq(campaigns.id, campaignId))
    .limit(1);

  const stageToStatus: Record<string, string> = {
    clean: "PREPROCESSING",
    company_fit: "COMPANY_FIT",
    title_fit: "TITLE_FIT",
    finalize: "POST_PROCESSING",
  };
  const nextStatus = stageToStatus[camp?.currentStage ?? "company_fit"] ?? "COMPANY_FIT";
  await pool.query(
    `UPDATE campaigns SET status = $2, error = NULL, updated_at = NOW() WHERE id = $1`,
    [campaignId, nextStatus],
  );
  return { retriedStage: camp?.currentStage ?? "company_fit" };
}
