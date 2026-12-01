export const PERSONAL_EMAIL_DOMAINS = new Set<string>([
  "gmail.com",
  "googlemail.com",
  "yahoo.com",
  "ymail.com",
  "hotmail.com",
  "outlook.com",
  "live.com",
  "msn.com",
  "icloud.com",
  "me.com",
  "aol.com",
  "protonmail.com",
  "proton.me",
]);

export function normalizeEmail(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().toLowerCase();
  return cleaned.length > 0 ? cleaned : null;
}

export function isValidEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  const trimmed = email.trim().toLowerCase();
  if (!trimmed || /\s/.test(trimmed)) return false;
  if (trimmed.includes("..")) return false;

  const atIndex = trimmed.indexOf("@");
  if (atIndex <= 0 || atIndex !== trimmed.lastIndexOf("@")) return false;

  const local = trimmed.slice(0, atIndex);
  const domain = trimmed.slice(atIndex + 1);
  if (!local || !domain) return false;
  if (local.startsWith(".") || local.endsWith(".")) return false;
  if (domain.startsWith(".") || domain.endsWith(".")) return false;

  const lastDot = domain.lastIndexOf(".");
  if (lastDot <= 0) return false;

  const tld = domain.slice(lastDot + 1);
  if (tld.length < 2 || !/^[a-z0-9-]+$/i.test(tld)) return false;
  if (!/^[a-z0-9.-]+$/i.test(domain)) return false;

  const labels = domain.split(".");
  if (labels.some((label) => !label || label.startsWith("-") || label.endsWith("-"))) {
    return false;
  }
  return true;
}

export function extractEmailDomain(normalizedEmail: string): string | null {
  const atIndex = normalizedEmail.indexOf("@");
  if (atIndex === -1) return null;
  return (
    normalizedEmail
      .slice(atIndex + 1)
      .trim()
      .toLowerCase() || null
  );
}

export function isPersonalEmailProvider(normalizedEmail: string): boolean {
  const domain = extractEmailDomain(normalizedEmail);
  return domain ? PERSONAL_EMAIL_DOMAINS.has(domain) : false;
}

export function isPersonalEmailDrop(
  normalizedEmail: string,
  companyRegistrableDomain: string | null | undefined,
): boolean {
  const emailDomain = extractEmailDomain(normalizedEmail);
  if (!emailDomain || !PERSONAL_EMAIL_DOMAINS.has(emailDomain)) {
    return false;
  }
  // Keep jane@gmail.com when the company itself operates on gmail.com
  if (companyRegistrableDomain && companyRegistrableDomain.toLowerCase() === emailDomain) {
    return false;
  }
  return true;
}
