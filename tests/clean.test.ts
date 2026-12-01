import fs from "node:fs";
import path from "node:path";
import Papa from "papaparse";
import { describe, expect, it } from "vitest";
import { mapCsvRecordToCanonical } from "@/lib/clean/csv-columns";
import { matchEmailDomain, normalizeCompanyWebsite } from "@/lib/clean/domains";
import {
  isPersonalEmailDrop,
  isPersonalEmailProvider,
  isValidEmail,
  normalizeEmail,
  PERSONAL_EMAIL_DOMAINS,
} from "@/lib/clean/email";
import { countryFitsRegions, headcountFitsRange, parseEmployeeCount } from "@/lib/clean/headcount";
import { cleanCompanyName, cleanFirstName } from "@/lib/clean/names";
import { assertReconciliationInvariant, evaluatePostFitLead } from "@/lib/clean/qualification";

describe("email normalization and validation", () => {
  it.each([
    ["john@example.com", true],
    ["JOHN@EXAMPLE.COM", true],
    ["  john+tag@sub.example.co.uk  ", true],
    ["jturner@gsdsol.com", true],
    ["", false],
    ["   ", false],
    ["not-an-email", false],
    ["not-an-email-2", false],
    ["not-an-email-3", false],
    ["a@b", false],
    ["b@b", false],
    ["c@b", false],
    ["a..b@example.com", false],
    ["a b@example.com", false],
    ["@example.com", false],
    ["user@.com", false],
    ["user@domain.c", false],
  ])("validates %j as %s", (raw, expected) => {
    const normalized = normalizeEmail(raw);
    expect(isValidEmail(normalized)).toBe(expected);
  });

  it("deduplicates case-insensitively after trimming", () => {
    const inputs = ["john@example.com", "JOHN@example.com", "  john@example.com "];
    const seen = new Set<string>();
    const kept: string[] = [];
    let dropped = 0;

    for (const raw of inputs) {
      const norm = normalizeEmail(raw);
      if (!norm) continue;
      if (seen.has(norm)) {
        dropped++;
      } else {
        seen.add(norm);
        kept.push(norm);
      }
    }

    expect(kept).toEqual(["john@example.com"]);
    expect(dropped).toBe(2);
  });
});

describe("personal email detection", () => {
  it.each([...PERSONAL_EMAIL_DOMAINS])("flags %s as a personal email provider", (domain) => {
    expect(isPersonalEmailProvider(`user@${domain}`)).toBe(true);
    expect(isPersonalEmailDrop(`user@${domain}`, "acme.com")).toBe(true);
  });

  it("keeps personal provider address when company domain matches provider", () => {
    expect(isPersonalEmailDrop("jane@gmail.com", "gmail.com")).toBe(false);
    expect(isPersonalEmailDrop("jane@gmail.com", "acme.com")).toBe(true);
  });
});

describe("3-tier domain matching", () => {
  it.each([
    {
      name: "assignment example 1: jane@gmail.com with acme.com -> drop",
      email: "jane@gmail.com",
      website: "https://acme.com",
      company: "Acme Inc",
      matched: false,
      tier: "mismatch",
    },
    {
      name: "assignment example 2: jane@gmail.com with gmail.com -> keep (tier 1)",
      email: "jane@gmail.com",
      website: "https://gmail.com",
      company: "Gmail",
      matched: true,
      tier: "tier_1_exact_registrable",
    },
    {
      name: "assignment example 3: lee@otherco.com with acme.com -> drop",
      email: "lee@otherco.com",
      website: "https://acme.com",
      company: "Acme Inc",
      matched: false,
      tier: "mismatch",
    },
    {
      name: "assignment example 4: pat@acme.io with acme.com -> keep (tier 1)",
      email: "pat@acme.io",
      website: "https://acme.com",
      company: "Acme Inc",
      matched: true,
      tier: "tier_1_exact_registrable",
    },
    {
      name: "assignment example 5: john@acme.com with acme.com -> keep (tier 1)",
      email: "john@acme.com",
      website: "https://acme.com",
      company: "Acme Inc",
      matched: true,
      tier: "tier_1_exact_registrable",
    },
    {
      name: "public suffix co.uk and subdomain stripping",
      email: "pat@mail.acme.co.uk",
      website: "https://www.acme.com/about",
      company: "Acme Inc",
      matched: true,
      tier: "tier_1_exact_registrable",
    },
    {
      name: "sample FSET: fset.ca against https://fset.inc",
      email: "jason.lava@fset.ca",
      website: "https://fset.inc",
      company: "FSET",
      matched: true,
      tier: "tier_1_exact_registrable",
    },
    {
      name: "sample Certified Power Solutions: prefix >= 8 chars (tier 2)",
      email: "mwhiteside@certifiedpower.com",
      website: "http://www.certifiedpowersolutions.com",
      company: "Certified Power Solutions",
      matched: true,
      tier: "tier_2_prefix",
    },
    {
      name: "sample Johns Brothers Security: prefix >= 8 chars (tier 2)",
      email: "pfirnstahl@johnsbrothers.com",
      website: "http://www.johnsbrotherssecurity.com",
      company: "Johns Brothers Security",
      matched: true,
      tier: "tier_2_prefix",
    },
    {
      name: "sample FILTEC: linktr.ee/filtec rescued by tier 3 path slug",
      email: "howiszak@filtec.com",
      website: "https://linktr.ee/filtec",
      company: "FILTEC",
      matched: true,
      tier: "tier_3_slug",
    },
    {
      name: "shared platform linktr.ee never matches email on linktr.ee",
      email: "spam@linktr.ee",
      website: "https://linktr.ee/filtec",
      company: "FILTEC",
      matched: false,
      tier: "mismatch",
    },
    {
      name: "sample Hunley: tpm.com against thehunleygroup.com -> mismatch",
      email: "jdugan@tpm.com",
      website: "http://www.thehunleygroup.com",
      company: "Hunley",
      matched: false,
      tier: "mismatch",
    },
    {
      name: "missing company website falls back to tier 3 slug match",
      email: "alice@acme.com",
      website: null,
      company: "Acme Inc",
      matched: true,
      tier: "tier_3_slug",
    },
    {
      name: "missing company website with non-matching email reports missing_domain",
      email: "alice@unrelated.com",
      website: null,
      company: "Acme Inc",
      matched: false,
      tier: "missing_domain",
    },
  ])("$name", ({ email, website, company, matched, tier }) => {
    const res = matchEmailDomain({
      email,
      companyWebsite: website,
      cleanedCompanyName: cleanCompanyName(company),
    });
    expect(res.matched).toBe(matched);
    expect(res.tier).toBe(tier);
  });

  it("treats linktr.ee as shared platform with null registrableDomain", () => {
    const site = normalizeCompanyWebsite("https://linktr.ee/filtec");
    expect(site.isSharedPlatform).toBe(true);
    expect(site.registrableDomain).toBeNull();
    expect(site.pathSlugs).toContain("filtec");
  });
});

describe("person first name cleaning", () => {
  it.each([
    ["Dr. Jane", "Jane"],
    ["Dr. Mary Ann", "Mary"],
    ["Prof. John", "John"],
    ["Professor Alice Marie", "Alice"],
    ["Mr. Bob", "Bob"],
    ["Mrs Jane", "Jane"],
    ["Ms. Clara", "Clara"],
    ["Miss Emily Rose", "Emily"],
    ["Sir Isaac", "Isaac"],
    ["Jane Smith", "Jane Smith"],
    ["Mary Beth", "Mary Beth"],
    ["Nicole Crisostomo", "Nicole Crisostomo"],
    ["Peter J", "Peter J"],
    ["Robert W", "Robert W"],
    ["MD IBRAHIM", "MD IBRAHIM"],
    ["לימור", "לימור"],
    ["🚀 Sarah Ann", "Sarah"],
    ["Dr.", "Dr."],
    ["   ", ""],
  ])("cleans %j -> %j", (input, expected) => {
    expect(cleanFirstName(input)).toBe(expected);
  });
});

describe("company name cleaning", () => {
  it.each([
    ["Forceget Supply Chain Logistics - Powered by AI", "Forceget Supply Chain Logistics"],
    ["TFWW, Inc (TForce Worldwide)", "TForce Worldwide"],
    ["Acme Inc", "Acme"],
    ["Northwind LLC", "Northwind"],
    ["Example Ltd.", "Example"],
    ["Automated Logistics Systems, LLC.", "Automated Logistics Systems"],
    ["Hubbard Supply Co.", "Hubbard Supply"],
    ["xiQ, Inc.", "xiQ"],
    ["Sweet Futures 1, LLC", "Sweet Futures 1"],
    ["Golden Star Technology Inc (GST)", "Golden Star Technology"],
    ["Innovative, from Clarivate", "Innovative"],
    ["The Marlin Alliance, Inc.", "The Marlin Alliance"],
    ["ITS - Internet Travel Solutions", "ITS"],
    ["Capital Inc Partners", "Capital Inc Partners"],
    ["Quarry (now Marketbridge)", "Quarry"],
    ["Quantum Outsourcing Group®", "Quantum Outsourcing Group"],
    ["Pharmacy Healthcare Solutions, LLC (PHSL)", "Pharmacy Healthcare Solutions"],
    ["Example L.L.C.", "Example"],
    ["Euro Group GmbH", "Euro Group"],
  ])("cleans %j -> %j", (input, expected) => {
    expect(cleanCompanyName(input)).toBe(expected);
  });
});

describe("headcount and region parsing", () => {
  it("prefers numeric Company Size over conflicting bucket", () => {
    const parsed = parseEmployeeCount("139", "201-500");
    expect(parsed.source).toBe("numeric");
    expect(parsed.numeric).toBe(139);
    expect(headcountFitsRange(parsed, 51, 200)).toBe(true);
  });

  it("handles formatted numbers and K+ buckets", () => {
    expect(parseEmployeeCount("1,200", "1001-5000").numeric).toBe(1200);
    const large = parseEmployeeCount(null, "10K+");
    expect(large.min).toBe(10000);
    expect(headcountFitsRange(large, 51, 200)).toBe(false);
  });

  it("checks North America and Europe regions", () => {
    expect(countryFitsRegions("United States", ["North America", "Europe"])).toBe(true);
    expect(countryFitsRegions("Canada", ["North America", "Europe"])).toBe(true);
    expect(countryFitsRegions("United Kingdom", ["North America", "Europe"])).toBe(true);
    expect(countryFitsRegions("Israel", ["North America", "Europe"])).toBe(false);
  });
});

describe("qualification logic and reconciliation invariant", () => {
  it("evaluates every rejection combination deterministically", () => {
    expect(
      evaluatePostFitLead({
        normalizedEmail: "jane@acme.com",
        rawFirstName: "Dr. Jane",
        rawCompanyName: "Acme Inc",
        rawCompanyWebsite: "https://acme.com",
        companyFit: "no_fit",
        titleFit: null,
      }).status,
    ).toBe("disqualified");

    expect(
      evaluatePostFitLead({
        normalizedEmail: "jane@acme.com",
        rawFirstName: "Dr. Jane",
        rawCompanyName: "Acme Inc",
        rawCompanyWebsite: "https://acme.com",
        companyFit: "fit",
        titleFit: "no_fit",
      }).status,
    ).toBe("disqualified");

    const personalDrop = evaluatePostFitLead({
      normalizedEmail: "jane@gmail.com",
      rawFirstName: "Jane",
      rawCompanyName: "Acme Inc",
      rawCompanyWebsite: "https://acme.com",
      companyFit: "fit",
      titleFit: "fit",
    });
    expect(personalDrop.status).toBe("dropped");
    expect(personalDrop.dropReason).toBe("personal_email");

    const gmailCompanyKeep = evaluatePostFitLead({
      normalizedEmail: "jane@gmail.com",
      rawFirstName: "Jane",
      rawCompanyName: "Gmail",
      rawCompanyWebsite: "https://gmail.com",
      companyFit: "fit",
      titleFit: "fit",
    });
    expect(gmailCompanyKeep.status).toBe("qualified");

    const domainDrop = evaluatePostFitLead({
      normalizedEmail: "lee@otherco.com",
      rawFirstName: "Lee",
      rawCompanyName: "Acme Inc",
      rawCompanyWebsite: "https://acme.com",
      companyFit: "fit",
      titleFit: "fit",
    });
    expect(domainDrop.status).toBe("dropped");
    expect(domainDrop.dropReason).toBe("domain_mismatch");

    const qualified = evaluatePostFitLead({
      normalizedEmail: "pat@acme.io",
      rawFirstName: "Dr. Pat Ann",
      rawCompanyName: "Acme Inc",
      rawCompanyWebsite: "https://acme.com",
      companyFit: "fit",
      titleFit: "fit",
    });
    expect(qualified.status).toBe("qualified");
    expect(qualified.cleanedFirstName).toBe("Pat");
    expect(qualified.cleanedCompanyName).toBe("Acme");
    expect(qualified.domainMatchTier).toBe("tier_1_exact_registrable");
  });

  it("asserts the wireframe reconciliation arithmetic", () => {
    const res = assertReconciliationInvariant({
      totalImported: 12430,
      droppedBlankEmail: 284,
      droppedMalformedEmail: 71,
      droppedDuplicateEmail: 173,
      remainingAfterPreprocessing: 11902,
      companyFitCount: 8764,
      companyNoFitCount: 3138,
      titleFitCount: 6921,
      titleNoFitCount: 1843,
      droppedPersonalEmail: 432,
      droppedDomainMismatch: 519,
      finalQualified: 5970,
    });
    expect(res.valid).toBe(true);
  });
});

describe("sample CSV preprocessing oracle", () => {
  it("matches exact counts on samples/roister_market_research_mixed.csv (337/114/6/7/210)", () => {
    const csvPath = path.resolve(process.cwd(), "samples/roister_market_research_mixed.csv");
    const raw = fs.readFileSync(csvPath, "utf8").replace(/^\uFEFF/, "");
    const parsed = Papa.parse<Record<string, string>>(raw, {
      header: true,
      skipEmptyLines: true,
    });

    expect(parsed.errors).toEqual([]);
    expect(parsed.data.length).toBe(337);

    let blank = 0;
    let malformed = 0;
    let duplicate = 0;
    let remaining = 0;
    const seen = new Set<string>();

    for (const row of parsed.data) {
      const mapped = mapCsvRecordToCanonical(row);
      const norm = normalizeEmail(mapped.email);
      if (!norm) {
        blank++;
      } else if (!isValidEmail(norm)) {
        malformed++;
      } else if (seen.has(norm)) {
        duplicate++;
      } else {
        seen.add(norm);
        remaining++;
      }
    }

    expect(blank).toBe(114);
    expect(malformed).toBe(6);
    expect(duplicate).toBe(7);
    expect(remaining).toBe(210);
  });
});
