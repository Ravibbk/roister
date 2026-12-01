import type { ReactNode } from "react";

const ACTIVE_STATUSES = new Set([
  "UPLOADED",
  "PREPROCESSING",
  "PROMPT_READY",
  "COMPANY_FIT",
  "TITLE_FIT",
  "POST_PROCESSING",
]);

export function isProcessingStatus(status: string): boolean {
  return ACTIVE_STATUSES.has(status);
}

export function StatusBadge({ status }: { status: string }): ReactNode {
  if (status === "COMPLETED") {
    return (
      <span className="inline-flex items-center rounded-md bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700 ring-1 ring-inset ring-emerald-600/20">
        Completed
      </span>
    );
  }
  if (isProcessingStatus(status)) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-md bg-blue-50 px-2.5 py-0.5 text-xs font-medium text-blue-700 ring-1 ring-inset ring-blue-600/20">
        <span className="h-1.5 w-1.5 rounded-full bg-blue-600 animate-pulse" />
        Processing
      </span>
    );
  }
  if (status === "PAUSED") {
    return (
      <span className="inline-flex items-center rounded-md bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-800 ring-1 ring-inset ring-amber-600/20">
        Paused
      </span>
    );
  }
  if (status === "FAILED") {
    return (
      <span className="inline-flex items-center rounded-md bg-red-50 px-2.5 py-0.5 text-xs font-medium text-red-700 ring-1 ring-inset ring-red-600/20">
        Failed
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-md bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700 ring-1 ring-inset ring-slate-500/20">
      Draft
    </span>
  );
}

export function FitBadge({ value }: { value: string | null | undefined }): ReactNode {
  if (value === "fit") {
    return (
      <span className="inline-flex items-center rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700">
        Fit
      </span>
    );
  }
  if (value === "no_fit") {
    return (
      <span className="inline-flex items-center rounded-full bg-red-50 px-2.5 py-0.5 text-xs font-medium text-red-700">
        No Fit
      </span>
    );
  }
  if (value === "error") {
    return (
      <span className="inline-flex items-center rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-800">
        Error
      </span>
    );
  }
  return <span className="text-sm text-slate-400">—</span>;
}
