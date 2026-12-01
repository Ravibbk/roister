import fs from "node:fs";
import path from "node:path";
import Papa from "papaparse";
import { createLlmClient } from "@/lib/llm/client";
import { fitBatchResponseSchema } from "@/lib/llm/types";
import { buildPromptGenerationUserMessage, generatedPromptsSchema } from "@/lib/prompts/meta";

async function main() {
  const goldenPath = path.resolve(process.cwd(), "samples/title_golden.csv");
  const icpSampleText = `Roister Ideal Customer Profile v5
Segment: Market Research & Consulting Firms
INDUSTRY: Professional Services
NICHE: Consulting
SUB-NICHE: Market Research & Consulting
HEADCOUNT: 51-100, 101-200
TARGET LOCATION: North America, Europe
PRIMARY BUYER TITLES: Chief Marketing Officer, Director of Sales
SECONDARY BUYER TITLES: VP of Strategy, Sales Manager`;

  const rawCsv = fs.readFileSync(goldenPath, "utf8");
  const parsed = Papa.parse<{
    title: string;
    seniority: string;
    department: string;
    expected_fit: "fit" | "no_fit";
    notes: string;
  }>(rawCsv, { header: true, skipEmptyLines: true });

  const llm = createLlmClient();
  const promptRes = await llm.generateJson(
    {
      systemPrompt:
        "You are an expert B2B outbound sales operations prompt engineer. Return valid JSON only.",
      userPrompt: buildPromptGenerationUserMessage(icpSampleText),
      temperature: 0,
    },
    generatedPromptsSchema,
  );

  const items = parsed.data.map((row, i) => ({
    id: String(i + 1),
    title: row.title,
    seniority: row.seniority || null,
    department: row.department || null,
  }));

  const evalRes = await llm.generateJson(
    {
      systemPrompt: promptRes.data.titleFitPrompt,
      userPrompt: JSON.stringify({ items }),
      temperature: 0,
    },
    fitBatchResponseSchema,
  );

  const byId = new Map(evalRes.data.results.map((r) => [r.id, r]));
  let correct = 0;
  const mismatches: Array<{ title: string; expected: string; got: string; reason: string }> = [];

  parsed.data.forEach((row, i) => {
    const id = String(i + 1);
    const pred = byId.get(id);
    const got = pred?.fit ?? "missing";
    if (got === row.expected_fit) {
      correct++;
    } else {
      mismatches.push({
        title: row.title,
        expected: row.expected_fit,
        got,
        reason: pred?.reason ?? "",
      });
    }
  });

  const pct = ((correct / parsed.data.length) * 100).toFixed(1);
  console.log(
    `Title Eval Agreement: ${correct}/${parsed.data.length} (${pct}%) on model ${llm.model}`,
  );
  if (mismatches.length > 0) {
    console.log("Mismatches:");
    console.table(mismatches);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
