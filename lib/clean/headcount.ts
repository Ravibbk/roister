export interface ParsedHeadcount {
  numeric: number | null;
  min: number | null;
  max: number | null;
  source: "numeric" | "bucket" | "none";
}

function parseSingleToken(token: string): number | null {
  const cleaned = token.trim().replace(/,/g, "").toUpperCase();
  if (!cleaned) return null;
  const kMatch = cleaned.match(/^(\d+(?:\.\d+)?)K\+?$/);
  if (kMatch) {
    return Math.round(Number(kMatch[1]) * 1000);
  }
  const numMatch = cleaned.match(/^(\d+)\+?$/);
  if (numMatch) {
    return Number(numMatch[1]);
  }
  return null;
}

export function parseEmployeeCount(
  rawSize: string | null | undefined,
  rawBucket: string | null | undefined,
): ParsedHeadcount {
  const sizeStr = (rawSize ?? "").trim();
  if (sizeStr) {
    const numeric = parseSingleToken(sizeStr);
    if (numeric !== null && Number.isFinite(numeric) && numeric >= 0) {
      return { numeric, min: numeric, max: numeric, source: "numeric" };
    }
  }

  const bucketStr = (rawBucket ?? "").trim();
  if (bucketStr) {
    const rangeMatch = bucketStr.match(/^([0-9,.]+[Kk]?)\s*[-–]\s*([0-9,.]+[Kk]?)$/);
    if (rangeMatch) {
      const min = parseSingleToken(rangeMatch[1] ?? "");
      const max = parseSingleToken(rangeMatch[2] ?? "");
      if (min !== null && max !== null) {
        return {
          numeric: Math.round((min + max) / 2),
          min,
          max,
          source: "bucket",
        };
      }
    }
    const plusMatch = bucketStr.match(/^([0-9,.]+[Kk]?)\+$/);
    if (plusMatch) {
      const min = parseSingleToken(plusMatch[1] ?? "");
      if (min !== null) {
        return { numeric: min, min, max: null, source: "bucket" };
      }
    }
    const single = parseSingleToken(bucketStr);
    if (single !== null) {
      return { numeric: single, min: single, max: single, source: "bucket" };
    }
  }

  return { numeric: null, min: null, max: null, source: "none" };
}

export function headcountFitsRange(
  parsed: ParsedHeadcount,
  targetMin: number,
  targetMax: number,
): boolean | null {
  if (parsed.source === "none") return null;
  if (parsed.source === "numeric" && parsed.numeric !== null) {
    return parsed.numeric >= targetMin && parsed.numeric <= targetMax;
  }
  if (parsed.min !== null) {
    const upper = parsed.max ?? Number.MAX_SAFE_INTEGER;
    return upper >= targetMin && parsed.min <= targetMax;
  }
  return null;
}

const NORTH_AMERICA_COUNTRIES = new Set<string>([
  "united states",
  "united states of america",
  "usa",
  "us",
  "u.s.",
  "u.s.a.",
  "canada",
  "ca",
  "mexico",
  "mx",
]);

const EUROPE_COUNTRIES = new Set<string>([
  "united kingdom",
  "uk",
  "great britain",
  "england",
  "scotland",
  "wales",
  "northern ireland",
  "ireland",
  "france",
  "germany",
  "spain",
  "portugal",
  "italy",
  "netherlands",
  "belgium",
  "luxembourg",
  "switzerland",
  "austria",
  "denmark",
  "norway",
  "sweden",
  "finland",
  "iceland",
  "poland",
  "czech republic",
  "czechia",
  "slovakia",
  "hungary",
  "romania",
  "bulgaria",
  "greece",
  "croatia",
  "slovenia",
  "estonia",
  "latvia",
  "lithuania",
  "ukraine",
  "serbia",
  "malta",
  "cyprus",
]);

export function mapCountryToRegion(country: string | null | undefined): string | null {
  const c = (country ?? "").trim().toLowerCase();
  if (!c) return null;
  if (NORTH_AMERICA_COUNTRIES.has(c)) return "North America";
  if (EUROPE_COUNTRIES.has(c)) return "Europe";
  return "Other";
}

export function countryFitsRegions(
  country: string | null | undefined,
  allowedRegions: string[],
): boolean | null {
  const c = (country ?? "").trim().toLowerCase();
  if (!c) return null;
  const region = mapCountryToRegion(c);
  const normalizedAllowed = allowedRegions.map((r) => r.trim().toLowerCase());
  if (normalizedAllowed.includes(c)) return true;
  if (region && normalizedAllowed.includes(region.toLowerCase())) return true;
  if (
    region === "North America" &&
    (normalizedAllowed.includes("us") ||
      normalizedAllowed.includes("usa") ||
      normalizedAllowed.includes("united states"))
  ) {
    return c === "united states" || c === "usa" || c === "us";
  }
  return false;
}
