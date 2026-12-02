"use client";

import { FileText, Upload, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import Papa from "papaparse";
import { useRef, useState } from "react";
import {
  buildHeaderMapping,
  mapCsvRecordToCanonical,
  validateRequiredColumns,
} from "@/lib/clean/csv-columns";

const CHUNK_SIZE = 1500;
const MAX_CHUNK_JSON_BYTES = 2_500_000;
const SOFT_ROW_WARNING = 30000;
const MAX_PDF_BYTES = 10 * 1024 * 1024;

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

interface ParsedCsvPayload {
  rows: Array<ReturnType<typeof mapCsvRecordToCanonical> & { rowNumber: number }>;
  errors: Array<{ rowNumber: number; message: string; rawLine: string }>;
}

function parseCsvFileInWorker(file: File): Promise<ParsedCsvPayload> {
  return new Promise((resolve, reject) => {
    const rows: ParsedCsvPayload["rows"] = [];
    const errors: ParsedCsvPayload["errors"] = [];
    let headersChecked = false;
    let rowCounter = 0;

    Papa.parse<Record<string, string>>(file, {
      header: true,
      worker: true,
      skipEmptyLines: true,
      delimitersToGuess: [",", ";", "\t", "|"],
      transformHeader: (h) => h.replace(/^\uFEFF/, "").trim(),
      chunk: (results, parser) => {
        if (!headersChecked) {
          headersChecked = true;
          const fields = results.meta.fields ?? [];
          if (fields.length === 0) {
            parser.abort();
            reject(new Error("The CSV file appears to have no header row."));
            return;
          }
          const mapping = buildHeaderMapping(fields);
          const missing = validateRequiredColumns(mapping);
          if (missing.length > 0) {
            parser.abort();
            reject(new Error(`CSV is missing required columns: ${missing.join(", ")}.`));
            return;
          }
        }

        const errByRow = new Map<number, string>();
        for (const err of results.errors) {
          if (typeof err.row === "number") {
            errByRow.set(err.row, err.message);
          }
        }

        results.data.forEach((record, localIdx) => {
          rowCounter++;
          const parseErr = errByRow.get(localIdx);
          if (parseErr) {
            errors.push({
              rowNumber: rowCounter,
              message: parseErr,
              rawLine: JSON.stringify(record).slice(0, 1000),
            });
            return;
          }
          const mapped = mapCsvRecordToCanonical(record);
          rows.push({ rowNumber: rowCounter, ...mapped });
        });
      },
      complete: () => {
        if (rows.length === 0 && errors.length === 0) {
          reject(new Error("The CSV file contains no data rows."));
          return;
        }
        resolve({ rows, errors });
      },
      error: (err) => {
        reject(new Error(err.message || "Failed to parse CSV file."));
      },
    });
  });
}

export default function CreateCampaignPage() {
  const router = useRouter();
  const csvInputRef = useRef<HTMLInputElement | null>(null);
  const pdfInputRef = useRef<HTMLInputElement | null>(null);

  const [name, setName] = useState("");
  const [csvFile, setCsvFile] = useState<File | null>(null);
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [csvDragActive, setCsvDragActive] = useState(false);
  const [pdfDragActive, setPdfDragActive] = useState(false);

  const [validationError, setValidationError] = useState<string | null>(null);
  const [rowCountEstimate, setRowCountEstimate] = useState<number | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{
    label: string;
    percent: number;
  } | null>(null);

  const handleSelectCsv = async (file: File | null) => {
    setValidationError(null);
    setRowCountEstimate(null);
    if (!file) {
      setCsvFile(null);
      return;
    }
    if (!file.name.toLowerCase().endsWith(".csv") && file.type !== "text/csv") {
      setValidationError("Leads file must be a .csv file.");
      return;
    }
    if (file.size === 0) {
      setValidationError("The selected CSV file is empty.");
      return;
    }
    setCsvFile(file);

    // Quick line estimate so we can show a non-blocking warning above 30,000 rows
    const textSample = await file.slice(0, 512 * 1024).text();
    const lines = textSample.split(/\r?\n/).length;
    if (file.size > 512 * 1024 && lines > 10) {
      const avgLineBytes = (512 * 1024) / lines;
      setRowCountEstimate(Math.round(file.size / avgLineBytes));
    } else {
      setRowCountEstimate(Math.max(0, lines - 1));
    }
  };

  const handleSelectPdf = (file: File | null) => {
    setValidationError(null);
    if (!file) {
      setPdfFile(null);
      return;
    }
    if (!file.name.toLowerCase().endsWith(".pdf") && file.type !== "application/pdf") {
      setValidationError("ICP file must be a .pdf document.");
      return;
    }
    if (file.size === 0) {
      setValidationError("The selected PDF file is empty.");
      return;
    }
    if (file.size > MAX_PDF_BYTES) {
      setValidationError("ICP PDF exceeds the 10 MB size limit.");
      return;
    }
    setPdfFile(file);
  };

  const isValid = name.trim().length >= 2 && csvFile !== null && pdfFile !== null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isValid || !csvFile || !pdfFile || submitting) return;

    setSubmitting(true);
    setValidationError(null);

    try {
      setUploadProgress({ label: "Extracting ICP PDF and creating campaign...", percent: 5 });

      const formData = new FormData();
      formData.append("name", name.trim());
      formData.append("icpFile", pdfFile);

      const createRes = await fetch("/api/campaigns", {
        method: "POST",
        body: formData,
      });
      const createData = (await createRes.json()) as { id?: string; error?: string };
      if (!createRes.ok || !createData.id) {
        throw new Error(createData.error || "Failed to create campaign.");
      }

      const campaignId = createData.id;

      setUploadProgress({ label: "Parsing leads CSV in browser...", percent: 15 });
      const parsed = await parseCsvFileInWorker(csvFile);

      const totalRows = parsed.rows.length;
      let cursorIdx = 0;
      let chunkIndex = 0;

      while (cursorIdx < totalRows || chunkIndex === 0) {
        const rowSlice: ParsedCsvPayload["rows"] = [];
        let approxBytes = 0;
        while (cursorIdx < totalRows && rowSlice.length < CHUNK_SIZE) {
          const row = parsed.rows[cursorIdx]!;
          const rowBytes = JSON.stringify(row).length;
          if (rowSlice.length > 0 && approxBytes + rowBytes > MAX_CHUNK_JSON_BYTES) {
            break;
          }
          rowSlice.push(row);
          approxBytes += rowBytes;
          cursorIdx++;
        }

        const errorSlice = chunkIndex === 0 ? parsed.errors : [];
        const res = await fetch(`/api/campaigns/${campaignId}/import`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chunkIndex,
            rows: rowSlice,
            errors: errorSlice,
          }),
        });

        const chunkJson = (await res.json()) as { error?: string };
        if (!res.ok) {
          throw new Error(chunkJson.error || `Failed uploading chunk ${chunkIndex + 1}.`);
        }

        chunkIndex++;
        const pct = totalRows > 0 ? 15 + Math.round((cursorIdx / totalRows) * 80) : 95;
        setUploadProgress({
          label: `Uploading leads (${cursorIdx.toLocaleString()} / ${totalRows.toLocaleString()})...`,
          percent: pct,
        });

        if (cursorIdx >= totalRows) break;
      }

      setUploadProgress({ label: "Starting pipeline...", percent: 98 });
      const completeRes = await fetch(`/api/campaigns/${campaignId}/import`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "complete",
          filename: csvFile.name,
          byteSize: csvFile.size,
          totalRows,
        }),
      });
      if (!completeRes.ok) {
        const errJson = (await completeRes.json().catch(() => ({}))) as { error?: string };
        throw new Error(errJson.error || "Failed to start processing.");
      }

      router.push(`/campaigns/${campaignId}`);
    } catch (err) {
      setValidationError(err instanceof Error ? err.message : "Failed to create campaign.");
      setUploadProgress(null);
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto max-w-2xl">
      <div className="rounded-xl border border-slate-200 bg-white p-6 sm:p-8 shadow-xs">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Create Campaign</h1>

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-6 space-y-6">
          <div>
            <label
              htmlFor="campaign-name"
              className="block text-sm font-medium text-slate-800 mb-1.5"
            >
              Campaign Name
            </label>
            <input
              id="campaign-name"
              type="text"
              value={name}
              disabled={submitting}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Honeybadger - Tech Companies"
              className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20 disabled:bg-slate-50"
            />
          </div>

          {/* Leads CSV drop zone */}
          <div>
            <label className="block text-sm font-medium text-slate-800 mb-1.5">
              Upload Leads CSV
            </label>
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setCsvDragActive(true);
              }}
              onDragLeave={() => setCsvDragActive(false)}
              onDrop={(e) => {
                e.preventDefault();
                setCsvDragActive(false);
                const dropped = e.dataTransfer.files[0] ?? null;
                void handleSelectCsv(dropped);
              }}
              className={`rounded-xl border-2 border-dashed p-6 text-center transition-colors ${
                csvDragActive ? "border-blue-600 bg-blue-50/40" : "border-slate-300 bg-slate-50/40"
              }`}
            >
              <input
                ref={csvInputRef}
                type="file"
                accept=".csv,text/csv"
                disabled={submitting}
                onChange={(e) => void handleSelectCsv(e.target.files?.[0] ?? null)}
                className="sr-only"
                id="leads-csv-input"
              />
              {csvFile ? (
                <div className="flex items-center justify-between gap-3 text-left">
                  <div className="flex items-center gap-3 min-w-0">
                    <FileText className="h-5 w-5 shrink-0 text-blue-600" />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-slate-900">{csvFile.name}</p>
                      <p className="text-xs text-slate-500">
                        {formatBytes(csvFile.size)}
                        {rowCountEstimate !== null
                          ? ` • ~${rowCountEstimate.toLocaleString()} rows`
                          : ""}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => {
                      setCsvFile(null);
                      setRowCountEstimate(null);
                      if (csvInputRef.current) csvInputRef.current.value = "";
                    }}
                    className="inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-200/70 disabled:opacity-50"
                  >
                    <X className="h-3.5 w-3.5" />
                    Remove
                  </button>
                </div>
              ) : (
                <div className="space-y-1.5">
                  <Upload className="mx-auto h-6 w-6 text-slate-400" />
                  <p className="text-sm text-slate-600">
                    Drag and drop your CSV here, or{" "}
                    <label
                      htmlFor="leads-csv-input"
                      className="cursor-pointer font-medium text-blue-600 hover:text-blue-700"
                    >
                      choose file
                    </label>
                  </p>
                  <p className="text-xs text-slate-500">CSV (up to ~30,000 rows)</p>
                </div>
              )}
            </div>
            {rowCountEstimate !== null && rowCountEstimate > SOFT_ROW_WARNING && (
              <p className="mt-2 text-xs text-amber-700">
                Large file detected (~{rowCountEstimate.toLocaleString()} rows). Upload runs in
                chunks of {CHUNK_SIZE.toLocaleString()} rows and may take a bit longer to process.
              </p>
            )}
          </div>

          {/* ICP PDF drop zone */}
          <div>
            <label className="block text-sm font-medium text-slate-800 mb-1.5">
              Upload ICP (PDF)
            </label>
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setPdfDragActive(true);
              }}
              onDragLeave={() => setPdfDragActive(false)}
              onDrop={(e) => {
                e.preventDefault();
                setPdfDragActive(false);
                const dropped = e.dataTransfer.files[0] ?? null;
                handleSelectPdf(dropped);
              }}
              className={`rounded-xl border-2 border-dashed p-6 text-center transition-colors ${
                pdfDragActive ? "border-blue-600 bg-blue-50/40" : "border-slate-300 bg-slate-50/40"
              }`}
            >
              <input
                ref={pdfInputRef}
                type="file"
                accept=".pdf,application/pdf"
                disabled={submitting}
                onChange={(e) => handleSelectPdf(e.target.files?.[0] ?? null)}
                className="sr-only"
                id="icp-pdf-input"
              />
              {pdfFile ? (
                <div className="flex items-center justify-between gap-3 text-left">
                  <div className="flex items-center gap-3 min-w-0">
                    <FileText className="h-5 w-5 shrink-0 text-blue-600" />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-slate-900">{pdfFile.name}</p>
                      <p className="text-xs text-slate-500">{formatBytes(pdfFile.size)}</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => {
                      setPdfFile(null);
                      if (pdfInputRef.current) pdfInputRef.current.value = "";
                    }}
                    className="inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-200/70 disabled:opacity-50"
                  >
                    <X className="h-3.5 w-3.5" />
                    Remove
                  </button>
                </div>
              ) : (
                <div className="space-y-1.5">
                  <Upload className="mx-auto h-6 w-6 text-slate-400" />
                  <p className="text-sm text-slate-600">
                    Drag and drop your ICP here, or{" "}
                    <label
                      htmlFor="icp-pdf-input"
                      className="cursor-pointer font-medium text-blue-600 hover:text-blue-700"
                    >
                      choose file
                    </label>
                  </p>
                  <p className="text-xs text-slate-500">PDF (ICP / Targeting Definition)</p>
                </div>
              )}
            </div>
          </div>

          {validationError && (
            <div
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
            >
              {validationError}
            </div>
          )}

          {uploadProgress && (
            <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-4">
              <div className="flex items-center justify-between text-xs font-medium text-slate-700">
                <span>{uploadProgress.label}</span>
                <span className="tabular-nums">{uploadProgress.percent}%</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
                <div
                  className="h-full bg-blue-600 transition-all duration-200"
                  style={{ width: `${uploadProgress.percent}%` }}
                />
              </div>
            </div>
          )}

          <div className="flex items-center justify-end gap-3 pt-2">
            <Link
              href="/"
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </Link>
            <button
              type="submit"
              disabled={!isValid || submitting}
              className="rounded-lg bg-blue-600 px-5 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2"
            >
              {submitting ? "Uploading..." : "Create Campaign"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
