import { getPool, withDbRetry } from "@/lib/db";
import type { CampaignStatsRow } from "./types";

export async function refreshCampaignStats(campaignId: string): Promise<CampaignStatsRow> {
  const pool = getPool();
  const { rows } = await withDbRetry(() =>
    pool.query<CampaignStatsRow>(
      `
    WITH lead_agg AS (
      SELECT
        COUNT(*)::int AS total_imported,
        COUNT(*) FILTER (WHERE drop_reason = 'blank_email')::int AS dropped_blank_email,
        COUNT(*) FILTER (WHERE drop_reason = 'malformed_email')::int AS dropped_malformed_email,
        COUNT(*) FILTER (WHERE drop_reason = 'duplicate_email')::int AS dropped_duplicate_email,
        COUNT(*) FILTER (
          WHERE drop_reason IS NULL
             OR drop_reason NOT IN ('blank_email', 'malformed_email', 'duplicate_email')
        )::int AS remaining_after_preprocessing,
        COUNT(DISTINCT company_key) FILTER (
          WHERE (drop_reason IS NULL OR drop_reason NOT IN ('blank_email', 'malformed_email', 'duplicate_email'))
            AND company_key IS NOT NULL
        )::int AS distinct_companies_total,
        COUNT(DISTINCT company_key) FILTER (
          WHERE (drop_reason IS NULL OR drop_reason NOT IN ('blank_email', 'malformed_email', 'duplicate_email'))
            AND company_key IS NOT NULL
            AND company_fit IN ('fit', 'no_fit')
        )::int AS distinct_companies_scored,
        COUNT(*) FILTER (
          WHERE (drop_reason IS NULL OR drop_reason NOT IN ('blank_email', 'malformed_email', 'duplicate_email'))
            AND company_fit = 'fit'
        )::int AS company_fit_count,
        COUNT(*) FILTER (
          WHERE (drop_reason IS NULL OR drop_reason NOT IN ('blank_email', 'malformed_email', 'duplicate_email'))
            AND company_fit = 'no_fit'
        )::int AS company_no_fit_count,
        COUNT(*) FILTER (
          WHERE (drop_reason IS NULL OR drop_reason NOT IN ('blank_email', 'malformed_email', 'duplicate_email'))
            AND company_fit = 'error'
        )::int AS company_error_count,
        COUNT(DISTINCT title_key) FILTER (
          WHERE company_fit = 'fit' AND title_key IS NOT NULL
        )::int AS distinct_titles_total,
        COUNT(DISTINCT title_key) FILTER (
          WHERE company_fit = 'fit' AND title_key IS NOT NULL AND title_fit IN ('fit', 'no_fit')
        )::int AS distinct_titles_scored,
        COUNT(*) FILTER (
          WHERE company_fit = 'fit' AND title_fit = 'fit'
        )::int AS title_fit_count,
        COUNT(*) FILTER (
          WHERE company_fit = 'fit' AND title_fit = 'no_fit'
        )::int AS title_no_fit_count,
        COUNT(*) FILTER (
          WHERE company_fit = 'fit' AND title_fit = 'error'
        )::int AS title_error_count,
        COUNT(*) FILTER (WHERE drop_reason = 'personal_email')::int AS dropped_personal_email,
        COUNT(*) FILTER (WHERE drop_reason = 'domain_mismatch')::int AS dropped_domain_mismatch,
        COUNT(*) FILTER (WHERE status = 'qualified')::int AS final_qualified
      FROM leads
      WHERE campaign_id = $1
    ),
    err_agg AS (
      SELECT COUNT(*)::int AS import_error_count
      FROM import_errors
      WHERE campaign_id = $1
    )
    INSERT INTO campaign_stats (
      campaign_id,
      total_imported,
      dropped_blank_email,
      dropped_malformed_email,
      dropped_duplicate_email,
      remaining_after_preprocessing,
      distinct_companies_total,
      distinct_companies_scored,
      company_fit_count,
      company_no_fit_count,
      company_error_count,
      distinct_titles_total,
      distinct_titles_scored,
      title_fit_count,
      title_no_fit_count,
      title_error_count,
      dropped_personal_email,
      dropped_domain_mismatch,
      final_qualified,
      import_error_count,
      model_error_count,
      updated_at
    )
    SELECT
      $1,
      l.total_imported,
      l.dropped_blank_email,
      l.dropped_malformed_email,
      l.dropped_duplicate_email,
      l.remaining_after_preprocessing,
      l.distinct_companies_total,
      l.distinct_companies_scored,
      l.company_fit_count,
      l.company_no_fit_count,
      l.company_error_count,
      l.distinct_titles_total,
      l.distinct_titles_scored,
      l.title_fit_count,
      l.title_no_fit_count,
      l.title_error_count,
      l.dropped_personal_email,
      l.dropped_domain_mismatch,
      l.final_qualified,
      e.import_error_count,
      l.company_error_count + l.title_error_count,
      NOW()
    FROM lead_agg l, err_agg e
    ON CONFLICT (campaign_id) DO UPDATE SET
      total_imported = EXCLUDED.total_imported,
      dropped_blank_email = EXCLUDED.dropped_blank_email,
      dropped_malformed_email = EXCLUDED.dropped_malformed_email,
      dropped_duplicate_email = EXCLUDED.dropped_duplicate_email,
      remaining_after_preprocessing = EXCLUDED.remaining_after_preprocessing,
      distinct_companies_total = EXCLUDED.distinct_companies_total,
      distinct_companies_scored = EXCLUDED.distinct_companies_scored,
      company_fit_count = EXCLUDED.company_fit_count,
      company_no_fit_count = EXCLUDED.company_no_fit_count,
      company_error_count = EXCLUDED.company_error_count,
      distinct_titles_total = EXCLUDED.distinct_titles_total,
      distinct_titles_scored = EXCLUDED.distinct_titles_scored,
      title_fit_count = EXCLUDED.title_fit_count,
      title_no_fit_count = EXCLUDED.title_no_fit_count,
      title_error_count = EXCLUDED.title_error_count,
      dropped_personal_email = EXCLUDED.dropped_personal_email,
      dropped_domain_mismatch = EXCLUDED.dropped_domain_mismatch,
      final_qualified = EXCLUDED.final_qualified,
      import_error_count = EXCLUDED.import_error_count,
      model_error_count = EXCLUDED.model_error_count,
      updated_at = NOW()
    RETURNING
      campaign_id AS "campaignId",
      total_imported AS "totalImported",
      dropped_blank_email AS "droppedBlankEmail",
      dropped_malformed_email AS "droppedMalformedEmail",
      dropped_duplicate_email AS "droppedDuplicateEmail",
      remaining_after_preprocessing AS "remainingAfterPreprocessing",
      distinct_companies_total AS "distinctCompaniesTotal",
      distinct_companies_scored AS "distinctCompaniesScored",
      company_fit_count AS "companyFitCount",
      company_no_fit_count AS "companyNoFitCount",
      company_error_count AS "companyErrorCount",
      distinct_titles_total AS "distinctTitlesTotal",
      distinct_titles_scored AS "distinctTitlesScored",
      title_fit_count AS "titleFitCount",
      title_no_fit_count AS "titleNoFitCount",
      title_error_count AS "titleErrorCount",
      dropped_personal_email AS "droppedPersonalEmail",
      dropped_domain_mismatch AS "droppedDomainMismatch",
      final_qualified AS "finalQualified",
      import_error_count AS "importErrorCount",
      model_error_count AS "modelErrorCount"
    `,
      [campaignId],
    ),
  );

  return rows[0]!;
}
