"use client";

import { Check, Info } from "lucide-react";
import { useRef } from "react";
import type { BatchProgressItem, CampaignDetail, CampaignStatsData } from "./types";

const STEPS = [
  { key: "import", label: "Import" },
  { key: "clean", label: "Clean" },
  { key: "company_fit", label: "Company Fit" },
  { key: "title_fit", label: "Title Fit" },
  { key: "finalize", label: "Finalize" },
] as const;

function stepIndexForCampaign(campaign: CampaignDetail): number {
  if (campaign.status === "COMPLETED") return 5;
  switch (campaign.currentStage) {
    case "import":
      return campaign.status === "DRAFT" ? 0 : 1;
    case "clean":
      return 1;
    case "company_fit":
      return 2;
    case "title_fit":
      return 3;
    case "finalize":
      return 4;
    case "completed":
      return 5;
    default:
      return 1;
  }
}

function computeWeightedPercent(campaign: CampaignDetail, stats: CampaignStatsData | null): number {
  if (campaign.status === "COMPLETED") return 100;
  if (campaign.status === "DRAFT") return 0;
  if (campaign.status === "UPLOADED" || campaign.status === "PREPROCESSING") return 15;
  if (campaign.status === "PROMPT_READY") return 22;

  if (campaign.status === "COMPANY_FIT") {
    const total = stats?.distinctCompaniesTotal ?? 0;
    const scored = stats?.distinctCompaniesScored ?? 0;
    const ratio = total > 0 ? Math.min(1, scored / total) : 0;
    return Math.round(22 + ratio * 38);
  }

  if (campaign.status === "TITLE_FIT") {
    const total = stats?.distinctTitlesTotal ?? 0;
    const scored = stats?.distinctTitlesScored ?? 0;
    const ratio = total > 0 ? Math.min(1, scored / total) : 0;
    return Math.round(60 + ratio * 32);
  }

  if (campaign.status === "POST_PROCESSING") return 95;

  // For PAUSED or FAILED, reflect progress up to the paused stage
  const stageIdx = stepIndexForCampaign(campaign);
  if (stageIdx <= 1) return 15;
  if (stageIdx === 2) {
    const total = stats?.distinctCompaniesTotal ?? 0;
    const scored = stats?.distinctCompaniesScored ?? 0;
    return Math.round(22 + (total > 0 ? scored / total : 0) * 38);
  }
  if (stageIdx === 3) {
    const total = stats?.distinctTitlesTotal ?? 0;
    const scored = stats?.distinctTitlesScored ?? 0;
    return Math.round(60 + (total > 0 ? scored / total : 0) * 32);
  }
  return 95;
}

export function ProcessingView({
  campaign,
  stats,
  batchProgress,
}: {
  campaign: CampaignDetail;
  stats: CampaignStatsData | null;
  batchProgress: BatchProgressItem[];
}) {
  const maxPercentRef = useRef(0);
  const rawPct = computeWeightedPercent(campaign, stats);
  if (campaign.status === "DRAFT") {
    maxPercentRef.current = 0;
  } else {
    maxPercentRef.current = Math.max(maxPercentRef.current, rawPct);
  }
  const percent = maxPercentRef.current;

  const activeIdx = stepIndexForCampaign(campaign);
  const activeStageBatch = batchProgress.find((b) => b.stage === campaign.currentStage);

  const label =
    campaign.status === "PAUSED"
      ? "Processing paused"
      : campaign.status === "FAILED"
        ? "Processing interrupted"
        : "Processing leads...";

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-6 sm:p-8 shadow-xs space-y-8">
      {/* Five-step horizontal stepper */}
      <div className="relative flex items-start justify-between">
        {STEPS.map((step, idx) => {
          const isCompleted = idx < activeIdx;
          const isCurrent = idx === activeIdx && campaign.status !== "COMPLETED";
          return (
            <div key={step.key} className="relative flex-1 flex flex-col items-center">
              {idx < STEPS.length - 1 && (
                <div
                  className={`absolute top-4 left-1/2 w-full h-0.5 ${
                    idx < activeIdx ? "bg-blue-600" : "bg-slate-200"
                  }`}
                />
              )}
              <div
                className={`relative z-10 flex h-8 w-8 items-center justify-center rounded-full border-2 text-xs font-semibold transition-colors ${
                  isCompleted
                    ? "border-blue-600 bg-blue-600 text-white"
                    : isCurrent
                      ? "border-blue-600 bg-white text-blue-600 ring-4 ring-blue-50"
                      : "border-slate-300 bg-white text-slate-400"
                }`}
              >
                {isCompleted ? (
                  <Check className="h-4 w-4" />
                ) : isCurrent ? (
                  <span className="h-2.5 w-2.5 rounded-full bg-blue-600" />
                ) : null}
              </div>
              <span
                className={`mt-2 text-xs font-medium text-center ${
                  isCompleted || isCurrent ? "text-slate-900" : "text-slate-400"
                }`}
              >
                {step.label}
              </span>
            </div>
          );
        })}
      </div>

      {/* Progress bar */}
      <div className="space-y-2">
        <div className="flex items-center justify-between text-sm">
          <span className="font-medium text-slate-800">{label}</span>
          <span className="font-semibold tabular-nums text-slate-900">{percent}%</span>
        </div>
        <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
          <div
            className={`h-full transition-all duration-300 ${
              campaign.status === "FAILED"
                ? "bg-red-600"
                : campaign.status === "PAUSED"
                  ? "bg-amber-500"
                  : "bg-blue-600"
            }`}
            style={{ width: `${percent}%` }}
          />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 pt-1">
          <span>
            {activeStageBatch
              ? `Batch ${activeStageBatch.completed} of ${activeStageBatch.total} (${campaign.currentStage.replace("_", " ")})`
              : `Stage: ${campaign.currentStage.replace("_", " ")}`}
          </span>
          <span>
            {campaign.startedAt
              ? `Started ${new Date(campaign.startedAt).toLocaleTimeString()}`
              : ""}
            {campaign.updatedAt
              ? ` • Updated ${new Date(campaign.updatedAt).toLocaleTimeString()}`
              : ""}
          </span>
        </div>
      </div>

      {/* Four live counters */}
      <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 rounded-lg border border-slate-200 bg-slate-50/50">
        <div className="p-4">
          <p className="text-xs font-medium text-slate-500">Leads Imported</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums text-slate-900">
            {(stats?.totalImported ?? 0).toLocaleString()}
          </p>
        </div>
        <div className="p-4">
          <p className="text-xs font-medium text-slate-500">After Cleaning</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums text-slate-900">
            {(stats?.remainingAfterPreprocessing ?? 0).toLocaleString()}
          </p>
        </div>
        <div className="p-4">
          <div className="flex items-center gap-1">
            <p className="text-xs font-medium text-slate-500">Companies Scored</p>
            <span
              title="Distinct companies evaluated once (by normalized company key) and fanned out to all matching leads."
              className="text-slate-400 cursor-help"
            >
              <Info className="h-3.5 w-3.5" />
            </span>
          </div>
          <p className="mt-1 text-2xl font-semibold tabular-nums text-slate-900">
            {(stats?.distinctCompaniesScored ?? 0).toLocaleString()}
          </p>
        </div>
        <div className="p-4">
          <div className="flex items-center gap-1">
            <p className="text-xs font-medium text-slate-500">Titles Scored</p>
            <span
              title="Distinct normalized job titles evaluated once among company-fit leads."
              className="text-slate-400 cursor-help"
            >
              <Info className="h-3.5 w-3.5" />
            </span>
          </div>
          <p className="mt-1 text-2xl font-semibold tabular-nums text-slate-900">
            {(stats?.distinctTitlesScored ?? 0).toLocaleString()}
          </p>
        </div>
      </div>
    </div>
  );
}
