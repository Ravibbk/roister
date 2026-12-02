import { describe, expect, it } from "vitest";
import { cleanCompanyName, cleanFirstName } from "@/lib/clean/names";
import { countryFitsRegions, headcountFitsRange, parseEmployeeCount } from "@/lib/clean/headcount";
import { isValidEmail, normalizeEmail } from "@/lib/clean/email";
import {
  assertReconciliationInvariant,
  evaluatePostFitLead,
  type ReconciliationStats,
} from "@/lib/clean/qualification";
import { FakeLlmClient } from "@/lib/llm/client";
import { fitBatchResponseSchema } from "@/lib/llm/types";
import { hasCompanyEnrichment } from "@/lib/pipeline/keys";
import { buildLeadsWhereSql, EXPORT_COLUMNS, serializeCsvRows } from "@/lib/pipeline/export";

interface FixtureLead {
  rowNumber: number;
  email: string;
  firstName: string;
  lastName: string;
  title: string;
  companyName: string;
  website: string;
  size: string;
  bucket: string;
  industry: string;
  description: string;
  country: string;
  domainSettings: string;
}

const TINY_FIXTURE: FixtureLead[] = [
  {
    rowNumber: 1,
    email: "",
    firstName: "Blank",
    lastName: "User",
    title: "Chief Marketing Officer",
    companyName: "Alpha Research LLC",
    website: "https://alpharesearch.com",
    size: "80",
    bucket: "51-200",
    industry: "market research",
    description: "Full-service market research and insights consultancy.",
    country: "United States",
    domainSettings: "SMTP_VALID",
  },
  {
    rowNumber: 2,
    email: "not-an-email",
    firstName: "Bad",
    lastName: "Email",
    title: "Director of Sales",
    companyName: "Alpha Research LLC",
    website: "https://alpharesearch.com",
    size: "80",
    bucket: "51-200",
    industry: "market research",
    description: "Full-service market research and insights consultancy.",
    country: "United States",
    domainSettings: "SMTP_VALID",
  },
  {
    rowNumber: 3,
    email: "Dr.Alice@alpharesearch.com",
    firstName: "Dr. Alice Ann",
    lastName: "Smith",
    title: "Chief Marketing Officer",
    companyName: "Alpha Research, LLC.",
    website: "https://alpharesearch.com",
    size: "80",
    bucket: "51-200",
    industry: "market research",
    description: "Full-service market research and insights consultancy.",
    country: "United States",
    domainSettings: "SMTP_VALID",
  },
  {
    rowNumber: 4,
    email: "  dr.alice@alpharesearch.com ",
    firstName: "Alice",
    lastName: "Smith",
    title: "Chief Marketing Officer",
    companyName: "Alpha Research, LLC.",
    website: "https://alpharesearch.com",
    size: "80",
    bucket: "51-200",
    industry: "market research",
    description: "Full-service market research and insights consultancy.",
    country: "United States",
    domainSettings: "SMTP_VALID",
  },
  {
    rowNumber: 5,
    email: "bob@alpharesearch.io",
    firstName: "Bob",
    lastName: "Jones",
    title: "Engineering Manager",
    companyName: "Alpha Research, LLC.",
    website: "https://alpharesearch.com",
    size: "80",
    bucket: "51-200",
    industry: "market research",
    description: "Full-service market research and insights consultancy.",
    country: "United States",
    domainSettings: "CATCH_ALL_VALID",
  },
  {
    rowNumber: 6,
    email: "jane@gmail.com",
    firstName: "Jane",
    lastName: "Doe",
    title: "Director of Sales",
    companyName: "Alpha Research, LLC.",
    website: "https://alpharesearch.com",
    size: "80",
    bucket: "51-200",
    industry: "market research",
    description: "Full-service market research and insights consultancy.",
    country: "United States",
    domainSettings: "SMTP_VALID",
  },
  {
    rowNumber: 7,
    email: "lee@otherco.com",
    firstName: "Lee",
    lastName: "West",
    title: "Sales Manager",
    companyName: "Alpha Research, LLC.",
    website: "https://alpharesearch.com",
    size: "80",
    bucket: "51-200",
    industry: "market research",
    description: "Full-service market research and insights consultancy.",
    country: "United States",
    domainSettings: "SMTP_VALID",
  },
  {
    rowNumber: 8,
    email: "sara@itvendor.com",
    firstName: "Sara",
    lastName: "Lee",
    title: "Director of Sales",
    companyName: "IT Vendor Inc",
    website: "https://itvendor.com",
    size: "90",
    bucket: "51-200",
    industry: "it services and it consulting",
    description: "Managed IT service provider and cloud reseller.",
    country: "United States",
    domainSettings: "SMTP_VALID",
  },
  {
    rowNumber: 9,
    email: "dan@acme.com",
    firstName: "Dan",
    lastName: "Test",
    title: "Director of Sales",
    companyName: "Acme Inc",
    website: "https://acme.com",
    size: "",
    bucket: "",
    industry: "",
    description: "",
    country: "",
    domainSettings: "",
  },
];

describe("fixture pipeline integration and batch recovery", () => {
  it("runs the entire pipeline end-to-end with FakeLlmClient and reconciles every counter", async () => {
    const fakeLlm = new FakeLlmClient((opts) => {
      const payload = JSON.parse(opts.userPrompt) as {
        items: Array<{ id: string; industry?: string; title?: string }>;
      };
      if (opts.systemPrompt.includes("COMPANY")) {
        return {
          results: payload.items.map((item) => ({
            id: item.id,
            fit: item.industry === "market research" ? "fit" : "no_fit",
            reason:
              item.industry === "market research"
                ? "Market research consultancy in target segment"
                : "IT managed service provider outside segment",
          })),
        };
      }
      return {
        results: payload.items.map((item) => ({
          id: item.id,
          fit: item.title === "Engineering Manager" ? "no_fit" : "fit",
          reason:
            item.title === "Engineering Manager"
              ? "Engineering leadership is outside sales/marketing/strategy"
              : "Target buyer decision maker title",
        })),
      };
    });

    // 1. Preprocessing
    let blank = 0;
    let malformed = 0;
    let duplicate = 0;
    const seenEmails = new Set<string>();
    const surviving: Array<FixtureLead & { normalizedEmail: string }> = [];

    for (const row of TINY_FIXTURE) {
      const norm = normalizeEmail(row.email);
      if (!norm) {
        blank++;
      } else if (!isValidEmail(norm)) {
        malformed++;
      } else if (seenEmails.has(norm)) {
        duplicate++;
      } else {
        seenEmails.add(norm);
        surviving.push({ ...row, normalizedEmail: norm });
      }
    }

    // 2. Hybrid Company Fit (deterministic gates + deduped LLM)
    const companyResults = new Map<string, { fit: "fit" | "no_fit"; reason: string }>();
    const companiesToScore: Array<{ id: string; industry: string }> = [];

    for (const row of surviving) {
      if (companyResults.has(row.companyName)) continue;
      const enriched = hasCompanyEnrichment({
        rawCompanyIndustry: row.industry,
        rawCompanyDescription: row.description,
        rawCompanySeoDescription: null,
        rawCompanySize: row.size,
        rawCompanyEmployeeCount: row.bucket,
        rawCompanyCountry: row.country,
        rawCountry: row.country,
      });
      if (!enriched) {
        companyResults.set(row.companyName, {
          fit: "no_fit",
          reason: "insufficient_company_data",
        });
        continue;
      }
      const hcOk = headcountFitsRange(parseEmployeeCount(row.size, row.bucket), 51, 200);
      const regOk = countryFitsRegions(row.country, ["North America", "Europe"]);
      if (hcOk === false || regOk === false) {
        companyResults.set(row.companyName, { fit: "no_fit", reason: "Outside firmographics" });
        continue;
      }
      if (!companiesToScore.some((c) => c.id === row.companyName)) {
        companiesToScore.push({ id: row.companyName, industry: row.industry });
      }
    }

    const companyRes = await fakeLlm.generateJson(
      {
        systemPrompt: "COMPANY FIT PROMPT",
        userPrompt: JSON.stringify({ items: companiesToScore }),
      },
      fitBatchResponseSchema,
    );
    for (const item of companyRes.data.results) {
      companyResults.set(item.id, { fit: item.fit, reason: item.reason });
    }

    // 3. Title Fit (only on company_fit === 'fit', deduped)
    const companyFitLeads = surviving.filter(
      (r) => companyResults.get(r.companyName)?.fit === "fit",
    );
    const uniqueTitles = [...new Set(companyFitLeads.map((r) => r.title))];
    const titleRes = await fakeLlm.generateJson(
      {
        systemPrompt: "TITLE FIT PROMPT",
        userPrompt: JSON.stringify({ items: uniqueTitles.map((t) => ({ id: t, title: t })) }),
      },
      fitBatchResponseSchema,
    );
    const titleResults = new Map(titleRes.data.results.map((r) => [r.id, r]));

    // 4. Post-fit checks & qualification
    let personalDrops = 0;
    let domainDrops = 0;
    const qualifiedRows: Array<Record<string, string>> = [];

    for (const lead of companyFitLeads) {
      const cFit = companyResults.get(lead.companyName)!;
      const tFit = titleResults.get(lead.title)!;
      if (tFit.fit !== "fit") continue;

      const outcome = evaluatePostFitLead({
        normalizedEmail: lead.normalizedEmail,
        rawFirstName: lead.firstName,
        rawCompanyName: lead.companyName,
        rawCompanyWebsite: lead.website,
        companyFit: cFit.fit,
        titleFit: tFit.fit,
      });

      if (outcome.dropReason === "personal_email") personalDrops++;
      if (outcome.dropReason === "domain_mismatch") domainDrops++;
      if (outcome.status === "qualified") {
        qualifiedRows.push({
          email: lead.normalizedEmail,
          first_name: cleanFirstName(lead.firstName),
          last_name: lead.lastName,
          job_title: lead.title,
          company: cleanCompanyName(lead.companyName),
          company_website: lead.website,
          country: lead.country,
          company_fit: cFit.fit,
          company_fit_reason: cFit.reason,
          title_fit: tFit.fit,
          title_fit_reason: tFit.reason,
          email_verification: lead.domainSettings,
          linkedin: "",
          campaign: "Fixture",
          prompt_version: "c1-t1",
        });
      }
    }

    const companyNoFitCount = surviving.filter(
      (r) => companyResults.get(r.companyName)?.fit === "no_fit",
    ).length;
    const titleNoFitCount = companyFitLeads.filter(
      (r) => titleResults.get(r.title)?.fit === "no_fit",
    ).length;

    const stats: ReconciliationStats = {
      totalImported: TINY_FIXTURE.length,
      droppedBlankEmail: blank,
      droppedMalformedEmail: malformed,
      droppedDuplicateEmail: duplicate,
      remainingAfterPreprocessing: surviving.length,
      companyFitCount: companyFitLeads.length,
      companyNoFitCount,
      titleFitCount: companyFitLeads.length - titleNoFitCount,
      titleNoFitCount,
      droppedPersonalEmail: personalDrops,
      droppedDomainMismatch: domainDrops,
      finalQualified: qualifiedRows.length,
    };

    expect(stats).toEqual({
      totalImported: 9,
      droppedBlankEmail: 1,
      droppedMalformedEmail: 1,
      droppedDuplicateEmail: 1,
      remainingAfterPreprocessing: 6,
      companyFitCount: 4,
      companyNoFitCount: 2,
      titleFitCount: 3,
      titleNoFitCount: 1,
      droppedPersonalEmail: 1,
      droppedDomainMismatch: 1,
      finalQualified: 1,
    });
    expect(assertReconciliationInvariant(stats).valid).toBe(true);
    expect(fakeLlm.calls).toBe(2); // 1 deduped company call + 1 deduped title call

    const csv = serializeCsvRows(qualifiedRows, true);
    expect(csv).toContain(
      "dr.alice@alpharesearch.com,Alice,Smith,Chief Marketing Officer,Alpha Research",
    );
  });

  it("recovers from batch failure: batches 1 and 2 succeed, batch 3 fails, resume finishes without redoing 1 and 2", async () => {
    interface Batch {
      batchIndex: number;
      status: "pending" | "completed" | "failed";
      item: string;
    }

    const batches: Batch[] = [
      { batchIndex: 0, status: "pending", item: "co-1" },
      { batchIndex: 1, status: "pending", item: "co-2" },
      { batchIndex: 2, status: "pending", item: "co-3" },
    ];
    const cache = new Map<string, "fit" | "no_fit">();
    const executionLog: number[] = [];
    let failOnBatch2Once = true;

    const runPending = async () => {
      for (const b of batches) {
        if (b.status === "completed") continue;
        executionLog.push(b.batchIndex);
        if (b.batchIndex === 2 && failOnBatch2Once) {
          failOnBatch2Once = false;
          b.status = "failed";
          throw new Error("Simulated transient 503 on batch 3");
        }
        cache.set(b.item, "fit");
        b.status = "completed";
      }
    };

    await expect(runPending()).rejects.toThrow("Simulated transient 503");
    expect(batches.map((b) => b.status)).toEqual(["completed", "completed", "failed"]);
    expect(executionLog).toEqual([0, 1, 2]);

    // Resume resets failed -> pending and continues without redoing batches 0 and 1
    batches.forEach((b) => {
      if (b.status === "failed") b.status = "pending";
    });
    await runPending();

    expect(batches.map((b) => b.status)).toEqual(["completed", "completed", "completed"]);
    expect(executionLog).toEqual([0, 1, 2, 2]);
    expect(cache.size).toBe(3);
  });

  it("defaults CSV export to qualified leads when UI sends 'all' filters, while preserving selected/filtered exports", () => {
    expect(EXPORT_COLUMNS).toEqual([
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
    ]);

    const defaultExport = buildLeadsWhereSql("camp-1", {
      companyFit: "all",
      titleFit: "all",
      statusFilter: "all",
      search: "",
    });
    expect(defaultExport.whereSql).toContain("l.status = 'qualified'");

    const filteredExport = buildLeadsWhereSql("camp-1", {
      companyFit: "no_fit",
      titleFit: "all",
      statusFilter: "all",
    });
    expect(filteredExport.whereSql).toContain("l.company_fit = $2");
    expect(filteredExport.whereSql).not.toContain("l.status = 'qualified'");

    const tableBrowse = buildLeadsWhereSql(
      "camp-1",
      { companyFit: "all", titleFit: "all", statusFilter: "all" },
      { defaultQualified: false },
    );
    expect(tableBrowse.whereSql).toBe("l.campaign_id = $1");
  });
});
