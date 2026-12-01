"use client";

import type { CampaignDetail, CampaignStatsData } from "./types";

function formatDateTime(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function OverviewTab({
  campaign,
  stats,
}: {
  campaign: CampaignDetail;
  stats: CampaignStatsData | null;
}) {
  const totalImported = stats?.totalImported ?? 0;
  const afterCleaning = stats?.remainingAfterPreprocessing ?? 0;
  const companyFit = stats?.companyFitCount ?? 0;
  const titleFit = stats?.titleFitCount ?? 0;
  const droppedPersonal = stats?.droppedPersonalEmail ?? 0;
  const droppedDomain = stats?.droppedDomainMismatch ?? 0;
  const finalQualified = stats?.finalQualified ?? 0;

  const qualificationRate =
    totalImported > 0 ? ((finalQualified / totalImported) * 100).toFixed(1) : "0.0";

  const breakdownRows = [
    { label: "Blank emails (dropped)", value: stats?.droppedBlankEmail ?? 0 },
    { label: "Malformed emails (dropped)", value: stats?.droppedMalformedEmail ?? 0 },
    { label: "Duplicate emails (dropped)", value: stats?.droppedDuplicateEmail ?? 0 },
    { label: "Company no fit", value: stats?.companyNoFitCount ?? 0 },
    { label: "Title no fit", value: stats?.titleNoFitCount ?? 0 },
    { label: "Import errors", value: stats?.importErrorCount ?? 0 },
    { label: "Model errors", value: stats?.modelErrorCount ?? 0 },
  ];

  return (
    <div className="space-y-6">
      {/* Row 1: 4 stat cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Total Imported</p>
          <p className="mt-1.5 text-2xl font-semibold tabular-nums text-slate-900">
            {totalImported.toLocaleString()}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">After Cleaning</p>
          <p className="mt-1.5 text-2xl font-semibold tabular-nums text-slate-900">
            {afterCleaning.toLocaleString()}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Company Fit</p>
          <p className="mt-1.5 text-2xl font-semibold tabular-nums text-slate-900">
            {companyFit.toLocaleString()}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Title Fit</p>
          <p className="mt-1.5 text-2xl font-semibold tabular-nums text-slate-900">
            {titleFit.toLocaleString()}
          </p>
        </div>
      </div>

      {/* Row 2: 3 stat cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Dropped - Personal Email</p>
          <p className="mt-1.5 text-2xl font-semibold tabular-nums text-slate-900">
            {droppedPersonal.toLocaleString()}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Dropped - Domain Mismatch</p>
          <p className="mt-1.5 text-2xl font-semibold tabular-nums text-slate-900">
            {droppedDomain.toLocaleString()}
          </p>
        </div>
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-5">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-emerald-800">Final Qualified Leads</p>
            <span className="text-xs font-medium text-emerald-700">{qualificationRate}% rate</span>
          </div>
          <p className="mt-1.5 text-2xl font-semibold tabular-nums text-emerald-900">
            {finalQualified.toLocaleString()}
          </p>
        </div>
      </div>

      {/* Processing Breakdown */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="border-b border-slate-200 px-5 py-3.5">
          <h2 className="text-sm font-semibold text-slate-900">Processing Breakdown</h2>
        </div>
        <dl className="divide-y divide-slate-100">
          {breakdownRows.map((row) => (
            <div key={row.label} className="flex items-center justify-between px-5 py-3 text-sm">
              <dt className="text-slate-600">{row.label}</dt>
              <dd className="font-semibold tabular-nums text-slate-900">
                {row.value.toLocaleString()}
              </dd>
            </div>
          ))}
        </dl>
      </section>

      {/* Run metadata */}
      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="text-sm font-semibold text-slate-900 mb-3">Run Telemetry</h2>
        <dl className="grid grid-cols-2 md:grid-cols-4 gap-4 text-xs">
          <div>
            <dt className="text-slate-500">Created</dt>
            <dd className="mt-1 font-medium text-slate-900">
              {formatDateTime(campaign.createdAt)}
            </dd>
          </div>
          <div>
            <dt className="text-slate-500">Completed</dt>
            <dd className="mt-1 font-medium text-slate-900">
              {formatDateTime(campaign.finishedAt)}
            </dd>
          </div>
          <div>
            <dt className="text-slate-500">LLM Calls (Deduplicated)</dt>
            <dd className="mt-1 font-medium tabular-nums text-slate-900">
              {campaign.totalLlmCalls.toLocaleString()}
            </dd>
          </div>
          <div>
            <dt className="text-slate-500">Tokens (Prompt / Completion)</dt>
            <dd className="mt-1 font-medium tabular-nums text-slate-900">
              {campaign.totalPromptTokens.toLocaleString()} /{" "}
              {campaign.totalCompletionTokens.toLocaleString()}
            </dd>
          </div>
        </dl>
      </section>
    </div>
  );
}
