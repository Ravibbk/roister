import { normalizeCompanyWebsite, slugifyAlphaNum } from "@/lib/clean/domains";
import { cleanCompanyName } from "@/lib/clean/names";

export function hasCompanyEnrichment(row: {
  rawCompanyIndustry: string | null;
  rawCompanyDescription: string | null;
  rawCompanySeoDescription: string | null;
  rawCompanySize: string | null;
  rawCompanyEmployeeCount: string | null;
  rawCompanyCountry: string | null;
  rawCountry: string | null;
}): boolean {
  return Boolean(
    row.rawCompanyIndustry?.trim() ||
    row.rawCompanyDescription?.trim() ||
    row.rawCompanySeoDescription?.trim() ||
    row.rawCompanySize?.trim() ||
    row.rawCompanyEmployeeCount?.trim() ||
    row.rawCompanyCountry?.trim() ||
    row.rawCountry?.trim(),
  );
}

export function buildCompanyKey(row: {
  rawCompanyName: string | null;
  rawCompanyWebsite: string | null;
  rawCompanyIndustry: string | null;
  rawCompanyEmployeeCount: string | null;
  rawCompanySize: string | null;
  rawCompanyDescription: string | null;
  rawCompanySeoDescription: string | null;
  rawCompanyCountry: string | null;
  rawCountry: string | null;
}): string {
  const cleanedName = cleanCompanyName(row.rawCompanyName);
  const nameSlug = slugifyAlphaNum(cleanedName) || "unknown";
  const site = normalizeCompanyWebsite(row.rawCompanyWebsite);
  const enriched = hasCompanyEnrichment(row);

  if (!enriched) {
    return `noenr:${site.registrableDomain ?? nameSlug}`;
  }
  if (site.registrableDomain) {
    return `dom:${site.registrableDomain}`;
  }
  const indSlug = slugifyAlphaNum(row.rawCompanyIndustry) || "none";
  const bandSlug = slugifyAlphaNum(row.rawCompanyEmployeeCount || row.rawCompanySize) || "none";
  return `name:${nameSlug}|${indSlug}|${bandSlug}`;
}

export function buildTitleKey(row: {
  rawTitle: string | null;
  rawSeniority: string | null;
  rawDepartment: string | null;
}): string {
  const title = (row.rawTitle ?? "").trim().toLowerCase().replace(/\s+/g, " ") || "unknown";
  const seniority = (row.rawSeniority ?? "").trim().toLowerCase() || "-";
  const department = (row.rawDepartment ?? "").trim().toLowerCase() || "-";
  return `${title}|${seniority}|${department}`;
}
