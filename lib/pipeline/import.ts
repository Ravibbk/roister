import { z } from "zod";
import { getConfig } from "@/lib/config";
import { getDb, getPool } from "@/lib/db";
import { importChunks, importErrors, leads } from "@/lib/db/schema";
import { logger } from "@/lib/logger";
import { refreshCampaignStats } from "./stats";

export const importLeadRowSchema = z.object({
  rowNumber: z.number().int().min(1),
  email: z.string().nullable(),
  firstName: z.string().nullable(),
  lastName: z.string().nullable(),
  fullName: z.string().nullable(),
  jobTitle: z.string().nullable(),
  companyName: z.string().nullable(),
  companyWebsite: z.string().nullable(),
  companyEmployeeCount: z.string().nullable(),
  companySize: z.string().nullable(),
  companyIndustry: z.string().nullable(),
  companyIndustryTags: z.string().nullable(),
  companyProductsServices: z.string().nullable(),
  companyDescription: z.string().nullable(),
  companySeoDescription: z.string().nullable(),
  country: z.string().nullable(),
  companyCountry: z.string().nullable(),
  seniority: z.string().nullable(),
  department: z.string().nullable(),
  domainSettings: z.string().nullable(),
  businessStatus: z.string().nullable(),
  linkedin: z.string().nullable(),
});

export const importErrorRowSchema = z.object({
  rowNumber: z.number().int().min(1),
  message: z.string().min(1).max(500),
  rawLine: z.string().max(1000),
});

export const importChunkPayloadSchema = z.object({
  chunkIndex: z.number().int().min(0),
  rows: z.array(importLeadRowSchema).max(5000),
  errors: z.array(importErrorRowSchema).max(5000).default([]),
});

export type ImportChunkPayload = z.infer<typeof importChunkPayloadSchema>;

export async function ingestImportChunk(
  campaignId: string,
  payload: ImportChunkPayload,
): Promise<{ duplicateChunk: boolean; insertedRows: number; insertedErrors: number }> {
  const startedAt = Date.now();
  const cfg = getConfig();
  const pool = getPool();
  const db = getDb();

  // Check per-campaign row limit before committing new chunk
  const countRes = await pool.query<{ total: number }>(
    `SELECT COALESCE(total_imported, 0)::int AS total FROM campaign_stats WHERE campaign_id = $1`,
    [campaignId],
  );
  const currentTotal = countRes.rows[0]?.total ?? 0;
  if (currentTotal + payload.rows.length > cfg.MAX_CAMPAIGN_ROWS) {
    throw new Error(
      `Campaign row limit exceeded: maximum ${cfg.MAX_CAMPAIGN_ROWS.toLocaleString()} rows allowed per campaign.`,
    );
  }

  // Idempotent gate on (campaign_id, chunk_index)
  const insertedChunk = await db
    .insert(importChunks)
    .values({
      campaignId,
      chunkIndex: payload.chunkIndex,
      rowCount: payload.rows.length,
      errorCount: payload.errors.length,
    })
    .onConflictDoNothing({ target: [importChunks.campaignId, importChunks.chunkIndex] })
    .returning({ id: importChunks.id });

  if (insertedChunk.length === 0) {
    logger.info("import_chunk_duplicate", {
      campaignId,
      stage: "import",
      batchIndex: payload.chunkIndex,
    });
    return { duplicateChunk: true, insertedRows: 0, insertedErrors: 0 };
  }

  const SUB_BATCH_SIZE = 1000;
  for (let i = 0; i < payload.rows.length; i += SUB_BATCH_SIZE) {
    const slice = payload.rows.slice(i, i + SUB_BATCH_SIZE);
    await db
      .insert(leads)
      .values(
        slice.map((r) => ({
          campaignId,
          rowNumber: r.rowNumber,
          rawEmail: r.email,
          rawFirstName: r.firstName,
          rawLastName: r.lastName,
          rawFullName: r.fullName,
          rawTitle: r.jobTitle,
          rawCompanyName: r.companyName,
          rawCompanyWebsite: r.companyWebsite,
          rawCompanyEmployeeCount: r.companyEmployeeCount,
          rawCompanySize: r.companySize,
          rawCompanyIndustry: r.companyIndustry,
          rawCompanyIndustryTags: r.companyIndustryTags,
          rawCompanyProductsServices: r.companyProductsServices,
          rawCompanyDescription: r.companyDescription,
          rawCompanySeoDescription: r.companySeoDescription,
          rawCountry: r.country,
          rawCompanyCountry: r.companyCountry,
          rawSeniority: r.seniority,
          rawDepartment: r.department,
          rawDomainSettings: r.domainSettings,
          rawBusinessStatus: r.businessStatus,
          rawLinkedin: r.linkedin,
          status: "imported" as const,
        })),
      )
      .onConflictDoNothing({ target: [leads.campaignId, leads.rowNumber] });
  }

  for (let i = 0; i < payload.errors.length; i += SUB_BATCH_SIZE) {
    const slice = payload.errors.slice(i, i + SUB_BATCH_SIZE);
    await db.insert(importErrors).values(
      slice.map((e) => ({
        campaignId,
        rowNumber: e.rowNumber,
        message: e.message,
        rawLine: e.rawLine.slice(0, 1000),
      })),
    );
  }

  await refreshCampaignStats(campaignId);

  logger.info("import_chunk_ingested", {
    campaignId,
    stage: "import",
    batchIndex: payload.chunkIndex,
    count: payload.rows.length,
    durationMs: Date.now() - startedAt,
  });

  return {
    duplicateChunk: false,
    insertedRows: payload.rows.length,
    insertedErrors: payload.errors.length,
  };
}
