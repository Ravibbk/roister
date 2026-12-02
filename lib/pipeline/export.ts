import Papa from "papaparse";
import { getPool } from "@/lib/db";

export interface ExportFilter {
  companyFit?: string;
  titleFit?: string;
  statusFilter?: string;
  search?: string;
  selectedIds?: string[];
}

export const EXPORT_COLUMNS = [
  "email",
  "first_name",
  "last_name",
  "job_title",
  "company",
  "company_website",
  "country",
  "company_fit",
  "company_fit_reason",
  "title_fit",
  "title_fit_reason",
  "email_verification",
  "linkedin",
  "campaign",
  "prompt_version",
] as const;

export function buildLeadsWhereSql(
  campaignId: string,
  filter: ExportFilter,
  options?: { defaultQualified?: boolean },
): { whereSql: string; values: unknown[] } {
  const defaultQualified = options?.defaultQualified ?? true;
  const clauses: string[] = ["l.campaign_id = $1"];
  const values: unknown[] = [campaignId];

  if (filter.selectedIds && filter.selectedIds.length > 0) {
    values.push(filter.selectedIds);
    clauses.push(`l.id = ANY($${values.length}::uuid[])`);
  } else {
    const hasCompanyFit = Boolean(filter.companyFit && filter.companyFit !== "all");
    const hasTitleFit = Boolean(filter.titleFit && filter.titleFit !== "all");
    const hasStatus = Boolean(filter.statusFilter && filter.statusFilter !== "all");
    const hasSearch = Boolean(filter.search && filter.search.trim());

    if (hasCompanyFit && filter.companyFit) {
      values.push(filter.companyFit);
      clauses.push(`l.company_fit = $${values.length}`);
    }

    if (hasTitleFit && filter.titleFit) {
      if (filter.titleFit === "not_evaluated") {
        clauses.push(`l.title_fit IS NULL`);
      } else {
        values.push(filter.titleFit);
        clauses.push(`l.title_fit = $${values.length}`);
      }
    }

    if (hasStatus && filter.statusFilter) {
      if (filter.statusFilter === "qualified" || filter.statusFilter === "disqualified") {
        values.push(filter.statusFilter);
        clauses.push(`l.status = $${values.length}`);
      } else if (filter.statusFilter === "error") {
        clauses.push(`(l.company_fit = 'error' OR l.title_fit = 'error')`);
      } else {
        values.push(filter.statusFilter);
        clauses.push(`l.drop_reason = $${values.length}`);
      }
    } else if (defaultQualified && !hasCompanyFit && !hasTitleFit && !hasSearch) {
      // Default export contains qualified leads only when no specific filter is active
      clauses.push(`l.status = 'qualified'`);
    }

    if (hasSearch && filter.search) {
      values.push(`%${filter.search.trim()}%`);
      const p = `$${values.length}`;
      clauses.push(
        `(l.normalized_email ILIKE ${p} OR l.raw_email ILIKE ${p} OR l.cleaned_first_name ILIKE ${p} OR l.raw_first_name ILIKE ${p} OR l.cleaned_company_name ILIKE ${p} OR l.raw_company_name ILIKE ${p} OR l.raw_title ILIKE ${p})`,
      );
    }
  }

  return { whereSql: clauses.join(" AND "), values };
}

export function serializeCsvRows(
  rows: Record<string, string | number | null>[],
  includeHeader: boolean,
): string {
  return Papa.unparse(rows, {
    columns: [...EXPORT_COLUMNS],
    header: includeHeader,
    newline: "\r\n",
  });
}

export function createLeadsCsvStream(params: {
  campaignId: string;
  campaignName: string;
  filter: ExportFilter;
}): ReadableStream<Uint8Array> {
  const pool = getPool();
  const encoder = new TextEncoder();
  const { whereSql, values } = buildLeadsWhereSql(params.campaignId, params.filter);
  const CHUNK_SIZE = 1000;
  let lastRowNumber = 0;
  let sentHeader = false;

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const chunkValues = [...values, lastRowNumber, CHUNK_SIZE];
        const rowParam = `$${values.length + 1}`;
        const limitParam = `$${values.length + 2}`;

        const { rows } = await pool.query<{
          row_number: number;
          normalized_email: string | null;
          raw_email: string | null;
          cleaned_first_name: string | null;
          raw_first_name: string | null;
          raw_last_name: string | null;
          raw_title: string | null;
          cleaned_company_name: string | null;
          raw_company_name: string | null;
          raw_company_website: string | null;
          effective_country: string | null;
          raw_country: string | null;
          company_fit: string | null;
          company_fit_reason: string | null;
          title_fit: string | null;
          title_fit_reason: string | null;
          raw_domain_settings: string | null;
          raw_linkedin: string | null;
          company_fit_prompt_version: number | null;
          title_fit_prompt_version: number | null;
        }>(
          `
          SELECT
            l.row_number,
            l.normalized_email,
            l.raw_email,
            l.cleaned_first_name,
            l.raw_first_name,
            l.raw_last_name,
            l.raw_title,
            l.cleaned_company_name,
            l.raw_company_name,
            l.raw_company_website,
            l.effective_country,
            l.raw_country,
            l.company_fit,
            l.company_fit_reason,
            l.title_fit,
            l.title_fit_reason,
            l.raw_domain_settings,
            l.raw_linkedin,
            l.company_fit_prompt_version,
            l.title_fit_prompt_version
          FROM leads l
          WHERE ${whereSql}
            AND l.row_number > ${rowParam}
          ORDER BY l.row_number ASC
          LIMIT ${limitParam}
          `,
          chunkValues,
        );

        if (rows.length === 0) {
          if (!sentHeader) {
            controller.enqueue(encoder.encode(EXPORT_COLUMNS.join(",") + "\r\n"));
          }
          controller.close();
          return;
        }

        lastRowNumber = rows[rows.length - 1]!.row_number;

        const mapped = rows.map((r) => ({
          email: r.normalized_email ?? r.raw_email ?? "",
          first_name: r.cleaned_first_name || r.raw_first_name || "",
          last_name: r.raw_last_name ?? "",
          job_title: r.raw_title ?? "",
          company: r.cleaned_company_name || r.raw_company_name || "",
          company_website: r.raw_company_website ?? "",
          country: r.effective_country ?? r.raw_country ?? "",
          company_fit: r.company_fit ?? "",
          company_fit_reason: r.company_fit_reason ?? "",
          title_fit: r.title_fit ?? "",
          title_fit_reason: r.title_fit_reason ?? "",
          email_verification: r.raw_domain_settings ?? "",
          linkedin: r.raw_linkedin ?? "",
          campaign: params.campaignName,
          prompt_version: `c${r.company_fit_prompt_version ?? 0}-t${r.title_fit_prompt_version ?? 0}`,
        }));

        const csvChunk = serializeCsvRows(mapped, !sentHeader);
        sentHeader = true;
        controller.enqueue(encoder.encode(csvChunk + "\r\n"));
      } catch (err) {
        controller.error(err);
      }
    },
  });
}
