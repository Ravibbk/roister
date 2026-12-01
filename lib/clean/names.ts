const PERSON_PREFIX_REGEX = /^(?:dr|prof|professor|mr|mrs|ms|miss|sir)\.?(?=\s|$)/iu;
const SYMBOLS_AND_EMOJI_REGEX =
  /[\p{Emoji_Presentation}\p{Extended_Pictographic}\p{So}\p{Sk}\uFE0F\u200D]/gu;

const TRAILING_COMPANY_SUFFIX_REGEX =
  /(?:,\s*|\s+)(?:p\.?t\.?e\.?\s+l\.?t\.?d\.?|p\.?t\.?y\.?\s+l\.?t\.?d\.?|p\.?v\.?t\.?\s+l\.?t\.?d\.?|c\.?o\.?,?\s+l\.?t\.?d\.?|l\.?l\.?c\.?|l\.?l\.?p\.?|p\.?l\.?l\.?c\.?|p\.?l\.?c\.?|l\.?p\.?|inc\.?|incorporated|corp\.?|corporation|limited|ltd\.?|gmbh|co\.?|s\.?a\.?|b\.?v\.?|a\.?g\.?|s\.?a\.?r\.?l\.?|s\.?r\.?l\.?)\s*[.,]*$/iu;

const TRADEMARK_SYMBOLS_REGEX = /[®™©]/gu;

export function cleanFirstName(raw: string | null | undefined): string {
  const original = (raw ?? "").trim();
  if (!original) return "";

  let working = original;
  let removed = false;

  const withoutSymbols = working.replace(SYMBOLS_AND_EMOJI_REGEX, " ");
  if (withoutSymbols !== working) {
    removed = true;
    working = withoutSymbols;
  }

  working = working.replace(/\s+/g, " ").trim();

  while (true) {
    const match = working.match(PERSON_PREFIX_REGEX);
    if (!match) break;
    removed = true;
    working = working.slice(match[0].length).trim();
  }

  working = working.replace(/\s+/g, " ").trim();

  if (!working) {
    return original;
  }

  if (removed) {
    const words = working.split(" ").filter(Boolean);
    if (words.length > 1) {
      return words[0] ?? original;
    }
  }

  return working;
}

function stripTrailingLegalSuffixes(name: string): string {
  let working = name.trim();
  while (true) {
    const next = working.replace(TRAILING_COMPANY_SUFFIX_REGEX, "").trim();
    if (next === working || !next) break;
    working = next;
  }
  return working.replace(/[,\s]+$/, "").trim();
}

function isShortAbbreviation(value: string): boolean {
  const compact = value.replace(/[^A-Za-z0-9]/g, "");
  if (compact.length < 2 || compact.length > 6) return false;
  return /^[A-Z0-9]+$/.test(compact);
}

export function cleanCompanyName(raw: string | null | undefined): string {
  const original = (raw ?? "").trim();
  if (!original) return "";

  let working = original.replace(TRADEMARK_SYMBOLS_REGEX, "").replace(/\s+/g, " ").trim();

  // Handle trailing parenthetical: prefer inner brand if outer is a short abbreviation
  const parenMatch = working.match(/^(.*?)\s*\(([^()]+)\)\s*$/);
  if (parenMatch) {
    const outer = (parenMatch[1] ?? "").trim();
    const inner = (parenMatch[2] ?? "").trim();
    const outerCore = stripTrailingLegalSuffixes(outer);

    if (
      outerCore &&
      inner &&
      isShortAbbreviation(outerCore) &&
      inner.length > outerCore.length + 2 &&
      !/^(?:now|formerly)\b/i.test(inner)
    ) {
      working = inner;
    } else if (outer) {
      working = outer;
    }
  }

  // Strip subsidiary attribution like "Innovative, from Clarivate"
  working = working.replace(/,\s+from\s+.+$/i, "").trim();

  // Strip headlines/taglines after spaced separators (-, |, :, em-dash, en-dash)
  working = working.replace(/\s+(?:-|\||:|—|–)\s+.+$/, "").trim();

  // Strip legal entity suffixes only at the end of the company name
  working = stripTrailingLegalSuffixes(working);

  working = working.replace(/\s+/g, " ").trim();
  return working || original;
}
