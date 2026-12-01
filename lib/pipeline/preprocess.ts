import { matchEmailDomain } from "@/lib/clean/domains";
import { isPersonalEmailDrop } from "@/lib/clean/email";
import { parseEmployeeCount } from "@/lib/clean/headcount";
import { cleanCompanyName, cleanFirstName } from "@/lib/clean/names";
import { getPool } from "@/lib/db";
import { logger } from "@/lib/logger";
import { buildCompanyKey, buildTitleKey } from "./keys";
import { refreshCampaignStats } from "./stats";

export interface PreprocessSummary {
  totalImported: number;
  droppedBlankEmail: number;
  droppedMalformedEmail: number;
  droppedDuplicateEmail: number;
  remaining: number;
  durationMs: number;
}

/**
 * Pragmatic SQL validation equivalent to lib/clean/email.ts:isValidEmail:
 * - No whitespace
 * - No consecutive dots
 * - Single '@' with non-empty local part (not starting/ending with '.')
 * - Domain has >= 1 dot, valid labels, and TLD of at least 2 alphanumeric/hyphen chars
 */
const SQL_VALID_EMAIL_REGEX = "^[^@\\s.][^@\\s]*@[^@\\s.]+(\\.[^@\\s.]+)*\\.[a-z0-9-]{2,}$";

export async function runPreprocessingStage(campaignId: string): Promise<PreprocessSummary> {
  const startedAt = Date.now();
  const pool = getPool();

  // Reset any prior preprocessing state so re-runs are idempotent
  await pool.query(
    `
    UPDATE leads
    SET
      normalized_email = NULLIF(LOWER(BTRIM(raw_email)), ''),
      status = 'imported',
      drop_reason = NULL,
      drop_sub_reason = NULL
    WHERE campaign_id = $1
    `,
    [campaignId],
  );

  // 1. Blank email
  await pool.query(
    `
    UPDATE leads
    SET status = 'dropped', drop_reason = 'blank_email'
    WHERE campaign_id = $1
      AND status = 'imported'
      AND normalized_email IS NULL
    `,
    [campaignId],
  );

  // 2. Malformed email
  await pool.query(
    `
    UPDATE leads
    SET status = 'dropped', drop_reason = 'malformed_email'
    WHERE campaign_id = $1
      AND status = 'imported'
      AND (
        normalized_email ~ '\\s'
        OR normalized_email LIKE '%..%'
        OR split_part(normalized_email, '@', 1) LIKE '%.'
        OR normalized_email !~ $2
      )
    `,
    [campaignId, SQL_VALID_EMAIL_REGEX],
  );

  // 3. Duplicate email (keep lowest row_number)
  await pool.query(
    `
    WITH ranked AS (
      SELECT
        id,
        ROW_NUMBER() OVER (PARTITION BY normalized_email ORDER BY row_number ASC) AS rn
      FROM leads
      WHERE campaign_id = $1
        AND status = 'imported'
    )
    UPDATE leads l
    SET status = 'dropped', drop_reason = 'duplicate_email'
    FROM ranked r
    WHERE l.id = r.id
      AND r.rn > 1
    `,
    [campaignId],
  );

  // 4. Precompute cleaned names, company/title keys, personal flag, and domain match tier in chunks
  const CHUNK_SIZE = 2000;
  let lastRowNumber = 0;

  while (true) {
    const { rows } = await pool.query<{
      id: string;
      row_number: number;
      normalized_email: string;
      raw_first_name: string | null;
      raw_company_name: string | null;
      raw_company_website: string | null;
      raw_company_employee_count: string | null;
      raw_company_size: string | null;
      raw_company_industry: string | null;
      raw_company_description: string | null;
      raw_company_seo_description: string | null;
      raw_country: string | null;
      raw_company_country: string | null;
      raw_title: string | null;
      raw_seniority: string | null;
      raw_department: string | null;
    }>(
      `
      SELECT
        id,
        row_number,
        normalized_email,
        raw_first_name,
        raw_company_name,
        raw_company_website,
        raw_company_employee_count,
        raw_company_size,
        raw_company_industry,
        raw_company_description,
        raw_company_seo_description,
        raw_country,
        raw_company_country,
        raw_title,
        raw_seniority,
        raw_department
      FROM leads
      WHERE campaign_id = $1
        AND status = 'imported'
        AND row_number > $2
      ORDER BY row_number ASC
      LIMIT $3
      `,
      [campaignId, lastRowNumber, CHUNK_SIZE],
    );

    if (rows.length === 0) break;
    lastRowNumber = rows[rows.length - 1]!.row_number;

    const ids: string[] = [];
    const cleanedFirstNames: string[] = [];
    const cleanedCompanyNames: string[] = [];
    const companyDomains: (string | null)[] = [];
    const companyKeys: string[] = [];
    const titleKeys: string[] = [];
    const parsedHeadcounts: (number | null)[] = [];
    const effectiveCountries: (string | null)[] = [];
    const isPersonalFlags: boolean[] = [];
    const domainTiers: string[] = [];

    for (const r of rows) {
      const cfn = cleanFirstName(r.raw_first_name);
      const ccn = cleanCompanyName(r.raw_company_name);
      const domRes = matchEmailDomain({
        email: r.normalized_email,
        companyWebsite: r.raw_company_website,
        cleanedCompanyName: ccn,
      });
      const personal = isPersonalEmailDrop(r.normalized_email, domRes.companyDomain);
      const hc = parseEmployeeCount(r.raw_company_size, r.raw_company_employee_count);
      const effCountry =
        (r.raw_company_country ?? "").trim() || (r.raw_country ?? "").trim() || null;

      ids.push(r.id);
      cleanedFirstNames.push(cfn);
      cleanedCompanyNames.push(ccn);
      companyDomains.push(domRes.companyDomain);
      companyKeys.push(
        buildCompanyKey({
          rawCompanyName: r.raw_company_name,
          rawCompanyWebsite: r.raw_company_website,
          rawCompanyIndustry: r.raw_company_industry,
          rawCompanyEmployeeCount: r.raw_company_employee_count,
          rawCompanySize: r.raw_company_size,
          rawCompanyDescription: r.raw_company_description,
          rawCompanySeoDescription: r.raw_company_seo_description,
          rawCompanyCountry: r.raw_company_country,
          rawCountry: r.raw_country,
        }),
      );
      titleKeys.push(
        buildTitleKey({
          rawTitle: r.raw_title,
          rawSeniority: r.raw_seniority,
          rawDepartment: r.raw_department,
        }),
      );
      parsedHeadcounts.push(hc.numeric);
      effectiveCountries.push(effCountry);
      isPersonalFlags.push(personal);
      domainTiers.push(domRes.tier);
    }

    await pool.query(
      `
      UPDATE leads l
      SET
        cleaned_first_name = v.cfn,
        cleaned_company_name = v.ccn,
        company_domain = v.cdom,
        company_key = v.ckey,
        title_key = v.tkey,
        parsed_headcount = v.phc,
        effective_country = v.ecountry,
        is_personal_email = v.ipers,
        domain_match_tier = v.dtier
      FROM UNNEST(
        $1::uuid[],
        $2::text[],
        $3::text[],
        $4::text[],
        $5::text[],
        $6::text[],
        $7::int[],
        $8::text[],
        $9::boolean[],
        $10::text[]
      ) AS v(id, cfn, ccn, cdom, ckey, tkey, phc, ecountry, ipers, dtier)
      WHERE l.id = v.id
      `,
      [
        ids,
        cleanedFirstNames,
        cleanedCompanyNames,
        companyDomains,
        companyKeys,
        titleKeys,
        parsedHeadcounts,
        effectiveCountries,
        isPersonalFlags,
        domainTiers,
      ],
    );
  }

  const stats = await refreshCampaignStats(campaignId);
  const durationMs = Date.now() - startedAt;

  logger.info("preprocessing_completed", {
    campaignId,
    stage: "clean",
    durationMs,
    count: stats.remainingAfterPreprocessing,
  });

  return {
    totalImported: stats.totalImported,
    droppedBlankEmail: stats.droppedBlankEmail,
    droppedMalformedEmail: stats.droppedMalformedEmail,
    droppedDuplicateEmail: stats.droppedDuplicateEmail,
    remaining: stats.remainingAfterPreprocessing,
    durationMs,
  };
}
