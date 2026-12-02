import { NextResponse } from "next/server";
import { z } from "zod";
import { getPool } from "@/lib/db";
import { buildLeadsWhereSql } from "@/lib/pipeline/export";

export const runtime = "nodejs";

const uuidSchema = z.string().uuid();

const SORT_COLUMNS: Record<string, string> = {
  row_number: "l.row_number",
  email: "COALESCE(l.normalized_email, l.raw_email, '')",
  first_name: "COALESCE(l.cleaned_first_name, l.raw_first_name, '')",
  company: "COALESCE(l.cleaned_company_name, l.raw_company_name, '')",
};

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json({ error: "Invalid campaign id." }, { status: 400 });
  }

  try {
    const url = new URL(request.url);
    const page = Math.max(1, Number(url.searchParams.get("page") || "1") || 1);
    const pageSize = Math.min(
      100,
      Math.max(1, Number(url.searchParams.get("pageSize") || "50") || 50),
    );
    const cursorParam = url.searchParams.get("cursor");
    const companyFit = url.searchParams.get("companyFit") || "all";
    const titleFit = url.searchParams.get("titleFit") || "all";
    const statusFilter = url.searchParams.get("statusFilter") || "all";
    const search = url.searchParams.get("search") || "";
    const sortBy = url.searchParams.get("sortBy") || "row_number";
    const sortDir = url.searchParams.get("sortDir") === "desc" ? "DESC" : "ASC";

    const hasFilters =
      companyFit !== "all" ||
      titleFit !== "all" ||
      statusFilter !== "all" ||
      search.trim().length > 0;

    const filterObj = {
      companyFit,
      titleFit,
      statusFilter,
      search,
    };

    const clauses: string[] = ["l.campaign_id = $1"];
    const values: unknown[] = [id];

    if (hasFilters) {
      const built = buildLeadsWhereSql(id, filterObj, { defaultQualified: false });
      clauses.length = 0;
      clauses.push(built.whereSql);
      values.length = 0;
      values.push(...built.values);
    }

    const whereSql = clauses.join(" AND ");
    const pool = getPool();

    let total = 0;
    if (!hasFilters) {
      const statsRes = await pool.query<{ total_imported: number }>(
        `SELECT COALESCE(total_imported, 0)::int AS total_imported FROM campaign_stats WHERE campaign_id = $1`,
        [id],
      );
      total = statsRes.rows[0]?.total_imported ?? 0;
    } else {
      const countRes = await pool.query<{ cnt: number }>(
        `SELECT COUNT(*)::int AS cnt FROM leads l WHERE ${whereSql}`,
        values,
      );
      total = countRes.rows[0]?.cnt ?? 0;
    }

    const orderExpr = SORT_COLUMNS[sortBy] ?? "l.row_number";
    const tieBreaker = sortBy === "row_number" ? "" : `, l.row_number ${sortDir}`;

    let paginationClause = "";
    const queryValues = [...values];

    if (cursorParam && sortBy === "row_number") {
      const cursorNum = Number(cursorParam);
      if (Number.isFinite(cursorNum)) {
        queryValues.push(cursorNum);
        const op = sortDir === "DESC" ? "<" : ">";
        paginationClause = `AND l.row_number ${op} $${queryValues.length}`;
      }
    }

    queryValues.push(pageSize);
    const limitParam = `$${queryValues.length}`;
    let offsetSql = "";
    if (!cursorParam || sortBy !== "row_number") {
      const offset = (page - 1) * pageSize;
      queryValues.push(offset);
      offsetSql = `OFFSET $${queryValues.length}`;
    }

    const { rows } = await pool.query(
      `
      SELECT
        l.id,
        l.row_number AS "rowNumber",
        l.raw_email AS "rawEmail",
        l.normalized_email AS "normalizedEmail",
        l.raw_first_name AS "rawFirstName",
        l.cleaned_first_name AS "cleanedFirstName",
        l.raw_last_name AS "rawLastName",
        l.raw_title AS "rawTitle",
        l.raw_company_name AS "rawCompanyName",
        l.cleaned_company_name AS "cleanedCompanyName",
        l.raw_company_website AS "rawCompanyWebsite",
        l.company_domain AS "companyDomain",
        l.effective_country AS "effectiveCountry",
        l.parsed_headcount AS "parsedHeadcount",
        l.is_personal_email AS "isPersonalEmail",
        l.domain_match_tier AS "domainMatchTier",
        l.status,
        l.drop_reason AS "dropReason",
        l.drop_sub_reason AS "dropSubReason",
        l.company_fit AS "companyFit",
        l.company_fit_reason AS "companyFitReason",
        l.title_fit AS "titleFit",
        l.title_fit_reason AS "titleFitReason",
        l.raw_domain_settings AS "domainSettings"
      FROM leads l
      WHERE ${whereSql} ${paginationClause}
      ORDER BY ${orderExpr} ${sortDir}${tieBreaker}
      LIMIT ${limitParam} ${offsetSql}
      `,
      queryValues,
    );

    return NextResponse.json({
      leads: rows,
      total,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
      nextCursor: rows.length > 0 ? rows[rows.length - 1]!.rowNumber : null,
    });
  } catch {
    return NextResponse.json({ error: "Failed to fetch leads." }, { status: 500 });
  }
}
