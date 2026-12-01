export interface CanonicalLeadInput {
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  fullName: string | null;
  jobTitle: string | null;
  companyName: string | null;
  companyWebsite: string | null;
  companyEmployeeCount: string | null;
  companySize: string | null;
  companyIndustry: string | null;
  companyIndustryTags: string | null;
  companyProductsServices: string | null;
  companyDescription: string | null;
  companySeoDescription: string | null;
  country: string | null;
  companyCountry: string | null;
  seniority: string | null;
  department: string | null;
  domainSettings: string | null;
  businessStatus: string | null;
  linkedin: string | null;
}

export type CanonicalColumnKey = keyof CanonicalLeadInput;

const HEADER_ALIAS_MAP: Record<string, CanonicalColumnKey> = {
  email: "email",
  "email address": "email",
  "work email": "email",
  "first name": "firstName",
  firstname: "firstName",
  "last name": "lastName",
  lastname: "lastName",
  "full name": "fullName",
  fullname: "fullName",
  name: "fullName",
  title: "jobTitle",
  "job title": "jobTitle",
  role: "jobTitle",
  position: "jobTitle",
  "company name": "companyName",
  company: "companyName",
  organization: "companyName",
  "company website": "companyWebsite",
  website: "companyWebsite",
  "company domain": "companyWebsite",
  domain: "companyWebsite",
  "company employee count": "companyEmployeeCount",
  "employee count": "companyEmployeeCount",
  employees: "companyEmployeeCount",
  "company size": "companySize",
  "company industry": "companyIndustry",
  industry: "companyIndustry",
  "company industry tags": "companyIndustryTags",
  "industry tags": "companyIndustryTags",
  "company product and services": "companyProductsServices",
  "company products and services": "companyProductsServices",
  "products and services": "companyProductsServices",
  "company description": "companyDescription",
  description: "companyDescription",
  "company seo description": "companySeoDescription",
  "seo description": "companySeoDescription",
  country: "country",
  "company country": "companyCountry",
  location: "country",
  seniority: "seniority",
  department: "department",
  "domain settings": "domainSettings",
  "email verification": "domainSettings",
  "business status": "businessStatus",
  linkedin: "linkedin",
  "linkedin url": "linkedin",
};

export function normalizeHeaderName(header: string): string {
  return header
    .replace(/^\uFEFF/, "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

export function buildHeaderMapping(headers: string[]): Record<CanonicalColumnKey, number | null> {
  const mapping: Record<CanonicalColumnKey, number | null> = {
    email: null,
    firstName: null,
    lastName: null,
    fullName: null,
    jobTitle: null,
    companyName: null,
    companyWebsite: null,
    companyEmployeeCount: null,
    companySize: null,
    companyIndustry: null,
    companyIndustryTags: null,
    companyProductsServices: null,
    companyDescription: null,
    companySeoDescription: null,
    country: null,
    companyCountry: null,
    seniority: null,
    department: null,
    domainSettings: null,
    businessStatus: null,
    linkedin: null,
  };

  // Prefer exact Company Name over Organization fallback, and Country over Location fallback
  const priorityScores: Partial<Record<CanonicalColumnKey, number>> = {};

  headers.forEach((rawHeader, idx) => {
    const normalized = normalizeHeaderName(rawHeader);
    if (normalized === "company name for emails") {
      // Explicit rule: ignore pre-cleaned Company Name for Emails
      return;
    }
    const key = HEADER_ALIAS_MAP[normalized];
    if (!key) return;

    let priority = 2;
    if (normalized === "organization" || normalized === "location") priority = 1;

    if (mapping[key] === null || (priorityScores[key] ?? 0) < priority) {
      mapping[key] = idx;
      priorityScores[key] = priority;
    }
  });

  return mapping;
}

export function validateRequiredColumns(
  mapping: Record<CanonicalColumnKey, number | null>,
): string[] {
  const missing: string[] = [];
  if (mapping.email === null) missing.push("Email");
  if (mapping.companyName === null) missing.push("Company Name");
  if (mapping.jobTitle === null) missing.push("Title");
  return missing;
}

export function mapCsvRecordToCanonical(
  row: Record<string, string | undefined>,
): CanonicalLeadInput {
  const normalizedEntries = new Map<string, string>();
  for (const [key, val] of Object.entries(row)) {
    const nk = normalizeHeaderName(key);
    if (nk === "company name for emails") continue;
    if (val !== undefined) {
      normalizedEntries.set(nk, val.trim());
    }
  }

  const pick = (...names: string[]): string | null => {
    for (const n of names) {
      const val = normalizedEntries.get(n);
      if (val !== undefined && val !== "") return val;
    }
    return null;
  };

  return {
    email: pick("email", "email address", "work email"),
    firstName: pick("first name", "firstname"),
    lastName: pick("last name", "lastname"),
    fullName: pick("full name", "fullname", "name"),
    jobTitle: pick("title", "job title", "role", "position"),
    companyName: pick("company name", "company", "organization"),
    companyWebsite: pick("company website", "website", "company domain", "domain"),
    companyEmployeeCount: pick("company employee count", "employee count", "employees"),
    companySize: pick("company size"),
    companyIndustry: pick("company industry", "industry"),
    companyIndustryTags: pick("company industry tags", "industry tags"),
    companyProductsServices: pick(
      "company product and services",
      "company products and services",
      "products and services",
    ),
    companyDescription: pick("company description", "description"),
    companySeoDescription: pick("company seo description", "seo description"),
    country: pick("country", "location"),
    companyCountry: pick("company country"),
    seniority: pick("seniority"),
    department: pick("department"),
    domainSettings: pick("domain settings", "email verification"),
    businessStatus: pick("business status"),
    linkedin: pick("linkedin", "linkedin url"),
  };
}
