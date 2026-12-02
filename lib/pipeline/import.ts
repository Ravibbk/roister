import { z } from "zod";
import { getConfig } from "@/lib/config";
import { getDb, getPool, withDbRetry } from "@/lib/db";
import { importChunks, importErrors } from "@/lib/db/schema";
import { logger } from "@/lib/logger";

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

  const countRes = await withDbRetry(() =>
    pool.query<{ total: number }>(
      `SELECT COALESCE(total_imported, 0)::int AS total FROM campaign_stats WHERE campaign_id = $1`,
      [campaignId],
    ),
  );
  const currentTotal = countRes.rows[0]?.total ?? 0;
  if (currentTotal + payload.rows.length > cfg.MAX_CAMPAIGN_ROWS) {
    throw new Error(
      `Campaign row limit exceeded: maximum ${cfg.MAX_CAMPAIGN_ROWS.toLocaleString()} rows allowed per campaign.`,
    );
  }

  // Check if this chunk was already completed before doing any inserts
  const existingChunk = await withDbRetry(() =>
    pool.query<{ id: string }>(
      `SELECT id FROM import_chunks WHERE campaign_id = $1 AND chunk_index = $2 LIMIT 1`,
      [campaignId, payload.chunkIndex],
    ),
  );

  if (existingChunk.rows.length > 0) {
    logger.info("import_chunk_duplicate", {
      campaignId,
      stage: "import",
      batchIndex: payload.chunkIndex,
    });
    return { duplicateChunk: true, insertedRows: 0, insertedErrors: 0 };
  }

  // Use UNNEST array binding (23 params total instead of 23 * N bind parameters) for fast bulk insert
  if (payload.rows.length > 0) {
    const rowNumbers: number[] = [];
    const rawEmail: (string | null)[] = [];
    const rawFirstName: (string | null)[] = [];
    const rawLastName: (string | null)[] = [];
    const rawFullName: (string | null)[] = [];
    const rawTitle: (string | null)[] = [];
    const rawCompanyName: (string | null)[] = [];
    const rawCompanyWebsite: (string | null)[] = [];
    const rawCompanyEmployeeCount: (string | null)[] = [];
    const rawCompanySize: (string | null)[] = [];
    const rawCompanyIndustry: (string | null)[] = [];
    const rawCompanyIndustryTags: (string | null)[] = [];
    const rawCompanyProductsServices: (string | null)[] = [];
    const rawCompanyDescription: (string | null)[] = [];
    const rawCompanySeoDescription: (string | null)[] = [];
    const rawCountry: (string | null)[] = [];
    const rawCompanyCountry: (string | null)[] = [];
    const rawSeniority: (string | null)[] = [];
    const rawDepartment: (string | null)[] = [];
    const rawDomainSettings: (string | null)[] = [];
    const rawBusinessStatus: (string | null)[] = [];
    const rawLinkedin: (string | null)[] = [];

    for (const r of payload.rows) {
      rowNumbers.push(r.rowNumber);
      rawEmail.push(r.email);
      rawFirstName.push(r.firstName);
      rawLastName.push(r.lastName);
      rawFullName.push(r.fullName);
      rawTitle.push(r.jobTitle);
      rawCompanyName.push(r.companyName);
      rawCompanyWebsite.push(r.companyWebsite);
      rawCompanyEmployeeCount.push(r.companyEmployeeCount);
      rawCompanySize.push(r.companySize);
      rawCompanyIndustry.push(r.companyIndustry);
      rawCompanyIndustryTags.push(r.companyIndustryTags);
      rawCompanyProductsServices.push(r.companyProductsServices);
      rawCompanyDescription.push(r.companyDescription);
      rawCompanySeoDescription.push(r.companySeoDescription);
      rawCountry.push(r.country);
      rawCompanyCountry.push(r.companyCountry);
      rawSeniority.push(r.seniority);
      rawDepartment.push(r.department);
      rawDomainSettings.push(r.domainSettings);
      rawBusinessStatus.push(r.businessStatus);
      rawLinkedin.push(r.linkedin);
    }

    await withDbRetry(() =>
      pool.query(
        `
      INSERT INTO leads (
        campaign_id,
        row_number,
        raw_email,
        raw_first_name,
        raw_last_name,
        raw_full_name,
        raw_title,
        raw_company_name,
        raw_company_website,
        raw_company_employee_count,
        raw_company_size,
        raw_company_industry,
        raw_company_industry_tags,
        raw_company_products_services,
        raw_company_description,
        raw_company_seo_description,
        raw_country,
        raw_company_country,
        raw_seniority,
        raw_department,
        raw_domain_settings,
        raw_business_status,
        raw_linkedin,
        status
      )
      SELECT
        $1,
        v.row_number,
        v.raw_email,
        v.raw_first_name,
        v.raw_last_name,
        v.raw_full_name,
        v.raw_title,
        v.raw_company_name,
        v.raw_company_website,
        v.raw_company_employee_count,
        v.raw_company_size,
        v.raw_company_industry,
        v.raw_company_industry_tags,
        v.raw_company_products_services,
        v.raw_company_description,
        v.raw_company_seo_description,
        v.raw_country,
        v.raw_company_country,
        v.raw_seniority,
        v.raw_department,
        v.raw_domain_settings,
        v.raw_business_status,
        v.raw_linkedin,
        'imported'
      FROM UNNEST(
        $2::int[],
        $3::text[],
        $4::text[],
        $5::text[],
        $6::text[],
        $7::text[],
        $8::text[],
        $9::text[],
        $10::text[],
        $11::text[],
        $12::text[],
        $13::text[],
        $14::text[],
        $15::text[],
        $16::text[],
        $17::text[],
        $18::text[],
        $19::text[],
        $20::text[],
        $21::text[],
        $22::text[],
        $23::text[]
      ) AS v(
        row_number,
        raw_email,
        raw_first_name,
        raw_last_name,
        raw_full_name,
        raw_title,
        raw_company_name,
        raw_company_website,
        raw_company_employee_count,
        raw_company_size,
        raw_company_industry,
        raw_company_industry_tags,
        raw_company_products_services,
        raw_company_description,
        raw_company_seo_description,
        raw_country,
        raw_company_country,
        raw_seniority,
        raw_department,
        raw_domain_settings,
        raw_business_status,
        raw_linkedin
      )
      ON CONFLICT (campaign_id, row_number) DO NOTHING
      `,
        [
          campaignId,
          rowNumbers,
          rawEmail,
          rawFirstName,
          rawLastName,
          rawFullName,
          rawTitle,
          rawCompanyName,
          rawCompanyWebsite,
          rawCompanyEmployeeCount,
          rawCompanySize,
          rawCompanyIndustry,
          rawCompanyIndustryTags,
          rawCompanyProductsServices,
          rawCompanyDescription,
          rawCompanySeoDescription,
          rawCountry,
          rawCompanyCountry,
          rawSeniority,
          rawDepartment,
          rawDomainSettings,
          rawBusinessStatus,
          rawLinkedin,
        ],
      ),
    );
  }

  if (payload.errors.length > 0) {
    const SUB_BATCH_SIZE = 1000;
    for (let i = 0; i < payload.errors.length; i += SUB_BATCH_SIZE) {
      const slice = payload.errors.slice(i, i + SUB_BATCH_SIZE);
      await withDbRetry(() =>
        db.insert(importErrors).values(
          slice.map((e) => ({
            campaignId,
            rowNumber: e.rowNumber,
            message: e.message,
            rawLine: e.rawLine.slice(0, 1000),
          })),
        ),
      );
    }
  }

  const insertedChunk = await withDbRetry(() =>
    db
      .insert(importChunks)
      .values({
        campaignId,
        chunkIndex: payload.chunkIndex,
        rowCount: payload.rows.length,
        errorCount: payload.errors.length,
      })
      .onConflictDoNothing({ target: [importChunks.campaignId, importChunks.chunkIndex] })
      .returning({ id: importChunks.id }),
  );

  if (insertedChunk.length > 0) {
    await withDbRetry(() =>
      pool.query(
        `
      INSERT INTO campaign_stats (campaign_id, total_imported, import_error_count, updated_at)
      VALUES ($1, $2, $3, NOW())
      ON CONFLICT (campaign_id) DO UPDATE
      SET
        total_imported = campaign_stats.total_imported + EXCLUDED.total_imported,
        import_error_count = campaign_stats.import_error_count + EXCLUDED.import_error_count,
        updated_at = NOW()
      `,
        [campaignId, payload.rows.length, payload.errors.length],
      ),
    );
  }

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
