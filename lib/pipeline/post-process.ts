import { evaluatePostFitLead } from "@/lib/clean/qualification";
import { getPool } from "@/lib/db";
import { logger } from "@/lib/logger";
import { refreshCampaignStats } from "./stats";
import type { CampaignStatsRow } from "./types";

export async function runPostProcessingStage(campaignId: string): Promise<CampaignStatsRow> {
  const startedAt = Date.now();
  const pool = getPool();
  const CHUNK_SIZE = 5000;
  let lastRowNumber = 0;

  while (true) {
    const { rows } = await pool.query<{
      id: string;
      row_number: number;
      normalized_email: string;
      raw_first_name: string | null;
      raw_company_name: string | null;
      raw_company_website: string | null;
      company_fit: "fit" | "no_fit" | "error" | null;
      title_fit: "fit" | "no_fit" | "error" | null;
    }>(
      `
      SELECT
        id,
        row_number,
        normalized_email,
        raw_first_name,
        raw_company_name,
        raw_company_website,
        company_fit,
        title_fit
      FROM leads
      WHERE campaign_id = $1
        AND (drop_reason IS NULL OR drop_reason NOT IN ('blank_email', 'malformed_email', 'duplicate_email'))
        AND row_number > $2
      ORDER BY row_number ASC
      LIMIT $3
      `,
      [campaignId, lastRowNumber, CHUNK_SIZE],
    );

    if (rows.length === 0) break;
    lastRowNumber = rows[rows.length - 1]!.row_number;

    const ids: string[] = [];
    const statuses: string[] = [];
    const dropReasons: (string | null)[] = [];
    const dropSubReasons: (string | null)[] = [];
    const cleanedFirstNames: string[] = [];
    const cleanedCompanyNames: string[] = [];
    const companyDomains: (string | null)[] = [];
    const isPersonalFlags: boolean[] = [];
    const domainTiers: string[] = [];

    for (const r of rows) {
      // Keep model errors distinct so "Retry failed" can pick them up without defaulting to no_fit
      if (r.company_fit === "error" || (r.company_fit === "fit" && r.title_fit === "error")) {
        continue;
      }

      const outcome = evaluatePostFitLead({
        normalizedEmail: r.normalized_email,
        rawFirstName: r.raw_first_name,
        rawCompanyName: r.raw_company_name,
        rawCompanyWebsite: r.raw_company_website,
        companyFit: r.company_fit,
        titleFit: r.title_fit,
      });

      ids.push(r.id);
      statuses.push(outcome.status);
      dropReasons.push(outcome.dropReason);
      dropSubReasons.push(outcome.dropSubReason);
      cleanedFirstNames.push(outcome.cleanedFirstName);
      cleanedCompanyNames.push(outcome.cleanedCompanyName);
      companyDomains.push(outcome.companyDomain);
      isPersonalFlags.push(outcome.isPersonalEmail);
      domainTiers.push(outcome.domainMatchTier);
    }

    if (ids.length > 0) {
      await pool.query(
        `
        UPDATE leads l
        SET
          status = v.status,
          drop_reason = v.drop_reason,
          drop_sub_reason = v.drop_sub_reason,
          cleaned_first_name = v.cfn,
          cleaned_company_name = v.ccn,
          company_domain = v.cdom,
          is_personal_email = v.ipers,
          domain_match_tier = v.dtier,
          qualified_at = CASE WHEN v.status = 'qualified' THEN NOW() ELSE NULL END
        FROM UNNEST(
          $1::uuid[],
          $2::text[],
          $3::text[],
          $4::text[],
          $5::text[],
          $6::text[],
          $7::text[],
          $8::boolean[],
          $9::text[]
        ) AS v(id, status, drop_reason, drop_sub_reason, cfn, ccn, cdom, ipers, dtier)
        WHERE l.id = v.id
        `,
        [
          ids,
          statuses,
          dropReasons,
          dropSubReasons,
          cleanedFirstNames,
          cleanedCompanyNames,
          companyDomains,
          isPersonalFlags,
          domainTiers,
        ],
      );
    }
  }

  const stats = await refreshCampaignStats(campaignId);
  logger.info("post_processing_completed", {
    campaignId,
    stage: "finalize",
    durationMs: Date.now() - startedAt,
    count: stats.finalQualified,
  });

  return stats;
}
