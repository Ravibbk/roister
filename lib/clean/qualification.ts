import { matchEmailDomain, type DomainMatchTier } from "./domains";
import { isPersonalEmailDrop, normalizeEmail } from "./email";
import { cleanCompanyName, cleanFirstName } from "./names";

export type LeadStatus = "imported" | "dropped" | "qualified" | "disqualified";
export type DropReason =
  "blank_email" | "malformed_email" | "duplicate_email" | "personal_email" | "domain_mismatch";

export interface PostFitInput {
  normalizedEmail: string;
  rawFirstName: string | null;
  rawCompanyName: string | null;
  rawCompanyWebsite: string | null;
  companyFit: "fit" | "no_fit" | "error" | null;
  titleFit: "fit" | "no_fit" | "error" | null;
}

export interface PostFitOutcome {
  status: LeadStatus;
  dropReason: DropReason | null;
  dropSubReason: string | null;
  cleanedFirstName: string;
  cleanedCompanyName: string;
  isPersonalEmail: boolean;
  domainMatchTier: DomainMatchTier;
  companyDomain: string | null;
}

export function evaluatePostFitLead(input: PostFitInput): PostFitOutcome {
  const cleanedFirstName = cleanFirstName(input.rawFirstName);
  const cleanedCompanyName = cleanCompanyName(input.rawCompanyName);
  const email = normalizeEmail(input.normalizedEmail) ?? "";
  const domainResult = matchEmailDomain({
    email,
    companyWebsite: input.rawCompanyWebsite,
    cleanedCompanyName,
  });

  const personalDrop = isPersonalEmailDrop(email, domainResult.companyDomain);

  if (input.companyFit !== "fit" || input.titleFit !== "fit") {
    return {
      status: "disqualified",
      dropReason: null,
      dropSubReason: null,
      cleanedFirstName,
      cleanedCompanyName,
      isPersonalEmail: personalDrop,
      domainMatchTier: domainResult.tier,
      companyDomain: domainResult.companyDomain,
    };
  }

  // Strict post-fit order: 1. personal email, 2. domain mismatch, 3. qualified
  if (personalDrop) {
    return {
      status: "dropped",
      dropReason: "personal_email",
      dropSubReason: "public_mailbox_provider",
      cleanedFirstName,
      cleanedCompanyName,
      isPersonalEmail: true,
      domainMatchTier: domainResult.tier,
      companyDomain: domainResult.companyDomain,
    };
  }

  if (!domainResult.matched) {
    return {
      status: "dropped",
      dropReason: "domain_mismatch",
      dropSubReason: domainResult.subReason,
      cleanedFirstName,
      cleanedCompanyName,
      isPersonalEmail: false,
      domainMatchTier: domainResult.tier,
      companyDomain: domainResult.companyDomain,
    };
  }

  return {
    status: "qualified",
    dropReason: null,
    dropSubReason: null,
    cleanedFirstName,
    cleanedCompanyName,
    isPersonalEmail: false,
    domainMatchTier: domainResult.tier,
    companyDomain: domainResult.companyDomain,
  };
}

export interface ReconciliationStats {
  totalImported: number;
  droppedBlankEmail: number;
  droppedMalformedEmail: number;
  droppedDuplicateEmail: number;
  remainingAfterPreprocessing: number;
  companyFitCount: number;
  companyNoFitCount: number;
  titleFitCount: number;
  titleNoFitCount: number;
  droppedPersonalEmail: number;
  droppedDomainMismatch: number;
  finalQualified: number;
}

export function assertReconciliationInvariant(stats: ReconciliationStats): {
  valid: boolean;
  errors: string[];
} {
  const errors: string[] = [];

  const expectedRemaining =
    stats.totalImported -
    stats.droppedBlankEmail -
    stats.droppedMalformedEmail -
    stats.droppedDuplicateEmail;
  if (expectedRemaining !== stats.remainingAfterPreprocessing) {
    errors.push(
      `Preprocessing mismatch: ${stats.totalImported} - ${stats.droppedBlankEmail} - ${stats.droppedMalformedEmail} - ${stats.droppedDuplicateEmail} = ${expectedRemaining}, got ${stats.remainingAfterPreprocessing}`,
    );
  }

  const expectedCompanyFit = stats.remainingAfterPreprocessing - stats.companyNoFitCount;
  if (expectedCompanyFit !== stats.companyFitCount) {
    errors.push(
      `Company fit mismatch: ${stats.remainingAfterPreprocessing} - ${stats.companyNoFitCount} = ${expectedCompanyFit}, got ${stats.companyFitCount}`,
    );
  }

  const expectedTitleFit = stats.companyFitCount - stats.titleNoFitCount;
  if (expectedTitleFit !== stats.titleFitCount) {
    errors.push(
      `Title fit mismatch: ${stats.companyFitCount} - ${stats.titleNoFitCount} = ${expectedTitleFit}, got ${stats.titleFitCount}`,
    );
  }

  const expectedFinal =
    stats.remainingAfterPreprocessing -
    stats.companyNoFitCount -
    stats.titleNoFitCount -
    stats.droppedPersonalEmail -
    stats.droppedDomainMismatch;
  if (expectedFinal !== stats.finalQualified) {
    errors.push(`Final qualified mismatch: expected ${expectedFinal}, got ${stats.finalQualified}`);
  }

  return { valid: errors.length === 0, errors };
}
