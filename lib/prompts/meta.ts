import { z } from "zod";
import type { IcpSettings } from "@/lib/db/schema";

export const COMPANY_FIT_META_PROMPT = `You write a classification prompt for another model.
Input: an ICP document and the list of company fields available.
Output: one self-contained prompt that:
(1) states the target segment, industry, niche, and sub-niche,
(2) states the headcount range and the allowed regions,
(3) defines what counts as in-segment and, with examples, what looks similar but is not (for instance IT services, managed service providers, resellers, and manufacturers are not market research or management consulting even if their text mentions consulting),
(4) says to use only the supplied fields and never assume facts that are missing,
(5) says how to handle conflicting or missing data (e.g., prefer numeric employee size when present, show both numeric and bucket),
(6) applies disqualifying signals only when the text clearly states them, and never rejects a company solely because an intent signal is absent, and
(7) requires the answer as JSON: {"results": [{"id": string, "fit": "fit" | "no_fit", "reason": string under 20 words}]} for every id in the batch.
Do not add information that is not in the ICP. Write the prompt clearly so a non-engineer can read and edit it.`;

export const TITLE_FIT_META_PROMPT = `You write a classification prompt for another model.
Input: the ICP decision-maker section and the lead fields available (title, seniority, department).
Output: one self-contained prompt that:
(1) lists primary and secondary target buyer titles from the ICP,
(2) defines which title variants count (level prefixes like Senior/Assistant/Associate/Executive, function qualifiers like Enterprise/Inside/Institutional/Regional/National/Territory/Commercial/Global/Technical/IT, region suffixes, abbreviations like CMO, and multi-title strings separated by |, /, or + where at least one role qualifies, as well as all-caps casing),
(3) defines near-misses that do not count (advisors, fractional advisors without ownership, recruiters/bench sales, pre-sales or account executives, engineering managers, and strategy roles in non-sales functions such as Data Strategy, Client Strategy, or Carrier Strategy),
(4) states a clear one-sentence borderline policy (e.g. Sales Operations and Sales Engineering Directors count as sales leadership fit, whereas non-sales technical or delivery strategy roles are no_fit),
(5) explains how to use Seniority and Department as supporting evidence, and
(6) requires the answer as JSON: {"results": [{"id": string, "fit": "fit" | "no_fit", "reason": string under 20 words}]} for every id in the batch.
Do not add information that is not in the ICP. Write the prompt clearly so a non-engineer can read and edit it.`;

export const ICP_SETTINGS_META_PROMPT = `Extract structured targeting parameters from the provided ICP document.
Return JSON matching:
{
  "segmentName": string,
  "industry": string,
  "niche": string,
  "subNiche": string,
  "headcountMin": number,
  "headcountMax": number,
  "allowedRegions": string[],
  "primaryTitles": string[],
  "secondaryTitles": string[]
}
Rules:
- Use only the specific target segment block (not a general list of other best-fit segments).
- Convert headcount buckets (e.g. "51-100, 101-200") into overall min/max integers (51 and 200).
- Normalize allowedRegions to broad regions or countries explicitly stated in Target Location (e.g. ["North America", "Europe"]).`;

export const generatedPromptsSchema = z.object({
  companyFitPrompt: z.string().min(80),
  titleFitPrompt: z.string().min(80),
  settings: z.object({
    segmentName: z.string().min(1),
    industry: z.string().default(""),
    niche: z.string().default(""),
    subNiche: z.string().default(""),
    headcountMin: z.number().int().min(1),
    headcountMax: z.number().int().min(1),
    allowedRegions: z.array(z.string().min(1)).min(1),
    primaryTitles: z.array(z.string().min(1)),
    secondaryTitles: z.array(z.string().min(1)),
  }),
});

export type GeneratedPromptsPayload = z.infer<typeof generatedPromptsSchema>;

export const AVAILABLE_COMPANY_FIELDS = [
  "company_name",
  "industry",
  "industry_tags",
  "products_and_services",
  "description",
  "seo_description",
  "numeric_size",
  "employee_bucket",
  "company_country",
];

export const AVAILABLE_TITLE_FIELDS = ["title", "seniority", "department"];

export function buildPromptGenerationUserMessage(icpText: string): string {
  return [
    "ICP DOCUMENT TEXT:",
    icpText.trim(),
    "",
    `AVAILABLE COMPANY FIELDS: ${AVAILABLE_COMPANY_FIELDS.join(", ")}`,
    `AVAILABLE LEAD TITLE FIELDS: ${AVAILABLE_TITLE_FIELDS.join(", ")}`,
    "",
    "TASK:",
    "1) Follow the Company-Fit Generator instructions below to produce `companyFitPrompt`:",
    COMPANY_FIT_META_PROMPT,
    "",
    "2) Follow the Title-Fit Generator instructions below to produce `titleFitPrompt`:",
    TITLE_FIT_META_PROMPT,
    "",
    "3) Follow the ICP Settings Extractor instructions below to produce `settings`:",
    ICP_SETTINGS_META_PROMPT,
    "",
    'Return a single JSON object with keys: "companyFitPrompt", "titleFitPrompt", "settings".',
  ].join("\n");
}

export function extractSettingsHeuristically(icpText: string): IcpSettings {
  const segmentMatch = icpText.match(/Segment:\s*([^\n\r]+)/i);
  const industryMatch = icpText.match(/INDUSTRY\s*\n\s*([^\n\r]+)/i);
  const nicheMatch = icpText.match(/NICHE\s*\n\s*([^\n\r]+)/i);
  const subNicheMatch = icpText.match(/SUB-NICHE\s*\n\s*([^\n\r]+)/i);
  const headcountMatch = icpText.match(/HEADCOUNT\s*\n\s*([^\n\r]+)/i);
  const locationMatch = icpText.match(/TARGET LOCATION\s*\n\s*([^\n\r]+)/i);
  const primaryMatch = icpText.match(/PRIMARY BUYER TITLES\s*\n\s*([^\n\r]+)/i);
  const secondaryMatch = icpText.match(/SECONDARY BUYER TITLES\s*\n\s*([^\n\r]+)/i);

  let headcountMin = 51;
  let headcountMax = 200;
  if (headcountMatch?.[1]) {
    const nums = [...headcountMatch[1].matchAll(/\d+/g)].map((m) => Number(m[0]));
    if (nums.length >= 2) {
      headcountMin = Math.min(...nums);
      headcountMax = Math.max(...nums);
    }
  }

  const splitCsv = (val?: string) =>
    (val ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

  const allowedRegions = splitCsv(locationMatch?.[1]);
  const primaryTitles = splitCsv(primaryMatch?.[1]);
  const secondaryTitles = splitCsv(secondaryMatch?.[1]);

  return {
    segmentName: segmentMatch?.[1]?.trim() || "Target Segment",
    industry: industryMatch?.[1]?.trim() || "Professional Services",
    niche: nicheMatch?.[1]?.trim() || "Consulting",
    subNiche: subNicheMatch?.[1]?.trim() || "Market Research & Consulting",
    headcountMin,
    headcountMax,
    allowedRegions: allowedRegions.length > 0 ? allowedRegions : ["North America", "Europe"],
    primaryTitles:
      primaryTitles.length > 0 ? primaryTitles : ["Chief Marketing Officer", "Director of Sales"],
    secondaryTitles:
      secondaryTitles.length > 0 ? secondaryTitles : ["VP of Strategy", "Sales Manager"],
  };
}
