import { parse as parseDomain } from "tldts";

export type DomainMatchTier =
  "tier_1_exact_registrable" | "tier_2_prefix" | "tier_3_slug" | "missing_domain" | "mismatch";

export interface DomainMatchResult {
  matched: boolean;
  tier: DomainMatchTier;
  subReason: string | null;
  emailDomain: string | null;
  companyDomain: string | null;
}

export const SHARED_PLATFORM_DOMAINS = new Set<string>([
  "linktr.ee",
  "bit.ly",
  "tinyurl.com",
  "beacons.ai",
  "stan.store",
  "carrd.co",
  "bio.link",
  "tap.bio",
  "lnk.bio",
  "wixsite.com",
  "wordpress.com",
  "blogspot.com",
  "sites.google.com",
  "linkedin.com",
  "facebook.com",
  "x.com",
  "twitter.com",
  "instagram.com",
  "youtube.com",
  "medium.com",
  "github.io",
  "notion.site",
  "hubspot.com",
  "hubspotpagebuilder.com",
  "pardot.com",
  "mktoweb.com",
  "webflow.io",
]);

const GENERIC_PATH_SEGMENTS = new Set<string>([
  "about",
  "aboutus",
  "home",
  "index",
  "services",
  "contact",
  "contactus",
  "en",
  "us",
  "en-us",
  "company",
  "solutions",
]);

export function slugifyAlphaNum(input: string | null | undefined): string {
  if (!input) return "";
  return input.toLowerCase().replace(/[^a-z0-9]/g, "");
}

export interface NormalizedWebsite {
  registrableDomain: string | null;
  label: string | null;
  pathSlugs: string[];
  isSharedPlatform: boolean;
  hasWebsite: boolean;
}

export function normalizeCompanyWebsite(website: string | null | undefined): NormalizedWebsite {
  const raw = (website ?? "").trim();
  if (!raw) {
    return {
      registrableDomain: null,
      label: null,
      pathSlugs: [],
      isSharedPlatform: false,
      hasWebsite: false,
    };
  }

  const withScheme = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  let hostname = "";
  let pathname = "";
  try {
    const parsedUrl = new URL(withScheme);
    hostname = parsedUrl.hostname.toLowerCase();
    pathname = parsedUrl.pathname;
  } catch {
    return {
      registrableDomain: null,
      label: null,
      pathSlugs: [],
      isSharedPlatform: false,
      hasWebsite: false,
    };
  }

  const tld = parseDomain(hostname);
  const registrable = tld.domain?.toLowerCase() ?? null;
  const label = tld.domainWithoutSuffix?.toLowerCase() ?? null;

  const pathSlugs = pathname
    .split("/")
    .map((seg) => slugifyAlphaNum(seg))
    .filter((seg) => seg.length >= 2 && !GENERIC_PATH_SEGMENTS.has(seg));

  const isSharedPlatform =
    registrable !== null &&
    (SHARED_PLATFORM_DOMAINS.has(registrable) || SHARED_PLATFORM_DOMAINS.has(hostname));

  if (isSharedPlatform) {
    return {
      registrableDomain: null,
      label: null,
      pathSlugs,
      isSharedPlatform: true,
      hasWebsite: true,
    };
  }

  return {
    registrableDomain: registrable,
    label,
    pathSlugs,
    isSharedPlatform: false,
    hasWebsite: true,
  };
}

export function extractEmailRegistrable(email: string): {
  registrableDomain: string | null;
  label: string | null;
} {
  const atIndex = email.indexOf("@");
  if (atIndex === -1) return { registrableDomain: null, label: null };
  const host = email
    .slice(atIndex + 1)
    .trim()
    .toLowerCase();
  if (!host) return { registrableDomain: null, label: null };
  const tld = parseDomain(host);
  return {
    registrableDomain: tld.domain?.toLowerCase() ?? host,
    label: tld.domainWithoutSuffix?.toLowerCase() ?? host.split(".")[0] ?? null,
  };
}

export function matchEmailDomain(params: {
  email: string;
  companyWebsite?: string | null;
  cleanedCompanyName?: string | null;
}): DomainMatchResult {
  const { registrableDomain: emailDomain, label: emailLabel } = extractEmailRegistrable(
    params.email.trim().toLowerCase(),
  );
  const site = normalizeCompanyWebsite(params.companyWebsite);
  const companySlug = slugifyAlphaNum(params.cleanedCompanyName);

  if (!emailDomain || !emailLabel) {
    return {
      matched: false,
      tier: "mismatch",
      subReason: "invalid_email_domain",
      emailDomain,
      companyDomain: site.registrableDomain,
    };
  }

  // Tier 1: exact registrable label across TLDs (e.g. acme.io vs acme.com, mail.acme.co.uk vs acme.com)
  if (site.label && emailLabel === site.label) {
    return {
      matched: true,
      tier: "tier_1_exact_registrable",
      subReason: null,
      emailDomain,
      companyDomain: site.registrableDomain,
    };
  }

  // Tier 2: one registrable label is a prefix of the other, shorter >= 8 chars
  if (site.label) {
    const shorterLen = Math.min(emailLabel.length, site.label.length);
    if (
      shorterLen >= 8 &&
      (emailLabel.startsWith(site.label) || site.label.startsWith(emailLabel))
    ) {
      return {
        matched: true,
        tier: "tier_2_prefix",
        subReason: null,
        emailDomain,
        companyDomain: site.registrableDomain,
      };
    }
  }

  // Tier 3: email label matches cleaned company name slug or a website path slug (e.g. linktr.ee/filtec)
  const tier3Match =
    emailLabel.length >= 3 &&
    ((companySlug.length >= 3 && emailLabel === companySlug) ||
      site.pathSlugs.includes(emailLabel));

  if (tier3Match) {
    return {
      matched: true,
      tier: "tier_3_slug",
      subReason: null,
      emailDomain,
      companyDomain: site.registrableDomain,
    };
  }

  if (!site.hasWebsite || (!site.registrableDomain && !site.isSharedPlatform)) {
    return {
      matched: false,
      tier: "missing_domain",
      subReason: "missing_company_domain",
      emailDomain,
      companyDomain: null,
    };
  }

  return {
    matched: false,
    tier: "mismatch",
    subReason: site.isSharedPlatform ? "shared_platform_mismatch" : "domain_mismatch",
    emailDomain,
    companyDomain: site.registrableDomain,
  };
}
