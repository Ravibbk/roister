"use client";

import { Download, FileText } from "lucide-react";
import type { CampaignDetailResponse } from "./types";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function FilesTab({ data }: { data: CampaignDetailResponse }) {
  const { campaign, files, icpDocument, stats, recentProcessingErrors } = data;
  const csvFile = files.find((f) => f.kind === "leads_csv");
  const pdfFile = files.find((f) => f.kind === "icp_pdf");

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-slate-200 bg-white divide-y divide-slate-200">
        <div className="px-5 py-4">
          <h2 className="text-sm font-semibold text-slate-900">Uploaded Files</h2>
        </div>

        {/* Leads CSV */}
        <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
          <div className="flex items-center gap-3">
            <FileText className="h-5 w-5 text-blue-600" />
            <div>
              <p className="text-sm font-medium text-slate-900">
                {csvFile?.filename ?? "Leads CSV (pending)"}
              </p>
              <p className="text-xs text-slate-500">
                {csvFile
                  ? `${formatBytes(csvFile.byteSize)} • ${(csvFile.rowCount ?? 0).toLocaleString()} rows • Uploaded ${new Date(csvFile.createdAt).toLocaleString()}`
                  : "No CSV uploaded yet"}
              </p>
            </div>
          </div>
          {csvFile && (
            <a
              href={`/api/campaigns/${campaign.id}/files/leads_csv`}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5" />
              Download CSV
            </a>
          )}
        </div>

        {/* ICP PDF */}
        <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
          <div className="flex items-center gap-3">
            <FileText className="h-5 w-5 text-blue-600" />
            <div>
              <p className="text-sm font-medium text-slate-900">
                {pdfFile?.filename ?? icpDocument?.filename ?? "ICP PDF"}
              </p>
              <p className="text-xs text-slate-500">
                {pdfFile
                  ? `${formatBytes(pdfFile.byteSize)} • Uploaded ${new Date(pdfFile.createdAt).toLocaleString()}`
                  : "—"}
              </p>
            </div>
          </div>
          {pdfFile && (
            <a
              href={`/api/campaigns/${campaign.id}/files/icp_pdf`}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5" />
              Download PDF
            </a>
          )}
        </div>

        {/* Import Errors */}
        <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
          <div>
            <p className="text-sm font-medium text-slate-900">Import Errors</p>
            <p className="text-xs text-slate-500">
              {(stats?.importErrorCount ?? 0).toLocaleString()} rows failed CSV parsing during
              import
            </p>
          </div>
          <a
            href={`/api/campaigns/${campaign.id}/files/import_errors`}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5" />
            Download Import Errors
          </a>
        </div>
      </section>

      {/* Extracted ICP Text (collapsed by default) */}
      {icpDocument && (
        <details className="rounded-xl border border-slate-200 bg-white">
          <summary className="cursor-pointer select-none px-5 py-4 text-sm font-semibold text-slate-900 hover:bg-slate-50">
            Extracted ICP Text ({icpDocument.extractedText.length.toLocaleString()} characters)
          </summary>
          <div className="border-t border-slate-200 px-5 py-4">
            <pre className="whitespace-pre-wrap text-xs leading-relaxed text-slate-700 font-sans">
              {icpDocument.extractedText}
            </pre>
          </div>
        </details>
      )}

      {recentProcessingErrors.length > 0 && (
        <section className="rounded-xl border border-red-200 bg-white overflow-hidden">
          <div className="border-b border-red-200 bg-red-50 px-5 py-3">
            <h2 className="text-sm font-semibold text-red-900">
              Recent Model Processing Errors ({recentProcessingErrors.length})
            </h2>
          </div>
          <ul className="divide-y divide-slate-100 text-xs">
            {recentProcessingErrors.map((err) => (
              <li key={err.id} className="px-5 py-3 flex items-start justify-between gap-4">
                <div>
                  <span className="font-medium text-slate-900">{err.stage}</span>
                  {err.itemKey && <span className="ml-2 text-slate-500">({err.itemKey})</span>}
                  <p className="mt-0.5 text-slate-600">{err.message}</p>
                </div>
                <span className="shrink-0 text-slate-400">
                  {new Date(err.createdAt).toLocaleTimeString()}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
