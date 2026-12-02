import fs from "node:fs";
import path from "node:path";
import Papa from "papaparse";

const COUNTS = [10_000, 30_000, 100_000] as const;

function parseArgs(): number[] {
  const arg = process.argv[2];
  if (!arg) return [...COUNTS];
  const n = Number(arg);
  if (!Number.isFinite(n) || n <= 0) {
    throw new Error("Usage: npm run gen:large [rowCount]");
  }
  return [n];
}

function main() {
  const targets = parseArgs();
  const samplePath = path.resolve(process.cwd(), "samples/roister_market_research_mixed.csv");
  const raw = fs.readFileSync(samplePath, "utf8").replace(/^\uFEFF/, "");
  const parsed = Papa.parse<Record<string, string>>(raw, {
    header: true,
    skipEmptyLines: true,
  });

  const headers = parsed.meta.fields ?? [];
  const enrichedRows = parsed.data.filter(
    (r) => (r["Company Industry"] ?? "").trim() !== "" && (r["Email"] ?? "").trim() !== "",
  );
  const blankRows = parsed.data.filter((r) => (r["Email"] ?? "").trim() === "");

  const extraTitles = [
    "Chief Marketing Officer",
    "Director of Sales",
    "Regional Sales Manager",
    "VP of Strategy",
    "Engineering Manager",
    "Director of Sales Operations",
    "Vice President of Data Strategy",
    "CMO Advisor",
  ];

  for (const targetCount of targets) {
    const outPath = path.resolve(
      process.cwd(),
      `samples/synthetic_${Math.round(targetCount / 1000)}k.csv`,
    );
    const stream = fs.createWriteStream(outPath, { encoding: "utf8" });
    stream.write(Papa.unparse([headers], { header: false }) + "\r\n");

    const CHUNK = 2000;
    let buffer: Record<string, string>[] = [];

    for (let i = 0; i < targetCount; i++) {
      const mod = i % 100;
      let row: Record<string, string>;

      if (mod < 3 && blankRows.length > 0) {
        // 3% blank emails
        row = { ...blankRows[i % blankRows.length]! };
      } else if (mod === 3) {
        // 1% malformed emails
        row = { ...enrichedRows[i % enrichedRows.length]! };
        row["Email"] = `bad-email-${i}`;
      } else if (mod === 4) {
        // 1% duplicate emails (case variants)
        row = { ...enrichedRows[0]! };
        row["Email"] = Math.floor(i / 100) % 2 === 0 ? "YEV@TERASKY.COM" : "yev@terasky.com";
      } else {
        // Varied company + email + title so distinct companies scale realistically (~1,200 companies per 30k rows)
        const companyBucket = Math.floor(i / 25);
        const base = enrichedRows[companyBucket % enrichedRows.length]!;
        row = { ...base };
        const origDomain = (base["Email"]?.split("@")[1] ?? "example.com").toLowerCase();
        const domainParts = origDomain.split(".");
        const newDomain = `${domainParts[0] ?? "co"}-${companyBucket}.${domainParts.slice(1).join(".") || "com"}`;

        if (mod === 5) {
          // 1% personal email
          row["Email"] = `lead${i}@gmail.com`;
        } else if (mod === 6) {
          // 1% domain mismatch
          row["Email"] = `lead${i}@unrelated-${companyBucket}.com`;
        } else {
          row["Email"] = `lead${i}@${newDomain}`;
        }

        const baseComp = base["Company Name"] || "Consulting Co";
        row["Company Name"] = `${baseComp} Group ${companyBucket}`;
        row["Company Website"] = `https://www.${newDomain}`;
        row["Title"] = extraTitles[i % extraTitles.length]!;

        if (mod === 7) {
          row["First Name"] = `Dr. ${base["First Name"] || "Alex"}`;
        }
      }

      buffer.push(row);
      if (buffer.length >= CHUNK) {
        stream.write(
          Papa.unparse(buffer, { columns: headers, header: false, newline: "\r\n" }) + "\r\n",
        );
        buffer = [];
      }
    }

    if (buffer.length > 0) {
      stream.write(
        Papa.unparse(buffer, { columns: headers, header: false, newline: "\r\n" }) + "\r\n",
      );
    }
    stream.end();
    console.log(`Generated ${targetCount.toLocaleString()} rows -> ${outPath}`);
  }
}

main();
