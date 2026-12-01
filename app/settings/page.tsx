"use client";

import { useEffect, useState } from "react";

interface SettingsData {
  dbStatus: "connected" | "disconnected";
  llmProvider: string;
  llmModel: string;
  llmConfigured: boolean;
  companyFitBatchSize: number;
  titleFitBatchSize: number;
  maxConcurrentBatches: number;
  maxCampaignRows: number;
  appUrl: string;
}

export default function SettingsPage() {
  const [settings, setSettings] = useState<SettingsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/settings", { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) throw new Error("Failed to load settings");
        return (await res.json()) as SettingsData;
      })
      .then(setSettings)
      .catch((err: unknown) =>
        setError(err instanceof Error ? err.message : "Failed to load settings"),
      )
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Settings</h1>
        <p className="mt-1 text-sm text-slate-500">
          Runtime configuration for database connectivity and LLM batch classification.
        </p>
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      {loading ? (
        <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-8 animate-pulse rounded bg-slate-100" />
          ))}
        </div>
      ) : (
        settings && (
          <div className="grid gap-6 md:grid-cols-2">
            <section className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
              <h2 className="text-base font-semibold text-slate-900">Connection Health</h2>
              <dl className="divide-y divide-slate-100 text-sm">
                <div className="flex items-center justify-between py-2.5">
                  <dt className="text-slate-600">PostgreSQL (Neon Pooled)</dt>
                  <dd>
                    {settings.dbStatus === "connected" ? (
                      <span className="inline-flex items-center gap-1.5 rounded-md bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700">
                        <span className="h-1.5 w-1.5 rounded-full bg-emerald-600" />
                        Connected
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 rounded-md bg-red-50 px-2.5 py-0.5 text-xs font-medium text-red-700">
                        <span className="h-1.5 w-1.5 rounded-full bg-red-600" />
                        Disconnected
                      </span>
                    )}
                  </dd>
                </div>
                <div className="flex items-center justify-between py-2.5">
                  <dt className="text-slate-600">LLM API Key</dt>
                  <dd>
                    {settings.llmConfigured ? (
                      <span className="inline-flex items-center rounded-md bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700">
                        Configured
                      </span>
                    ) : (
                      <span className="inline-flex items-center rounded-md bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-800">
                        Not Set
                      </span>
                    )}
                  </dd>
                </div>
                <div className="flex items-center justify-between py-2.5">
                  <dt className="text-slate-600">App Base URL</dt>
                  <dd className="font-mono text-xs text-slate-800">{settings.appUrl}</dd>
                </div>
              </dl>
            </section>

            <section className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
              <h2 className="text-base font-semibold text-slate-900">
                LLM & Pipeline Configuration
              </h2>
              <dl className="divide-y divide-slate-100 text-sm">
                <div className="flex items-center justify-between py-2.5">
                  <dt className="text-slate-600">LLM Provider</dt>
                  <dd className="font-medium text-slate-900">{settings.llmProvider}</dd>
                </div>
                <div className="flex items-center justify-between py-2.5">
                  <dt className="text-slate-600">Model</dt>
                  <dd className="font-mono text-xs text-slate-900">{settings.llmModel}</dd>
                </div>
                <div className="flex items-center justify-between py-2.5">
                  <dt className="text-slate-600">Company-Fit Batch Size</dt>
                  <dd className="font-medium tabular-nums text-slate-900">
                    {settings.companyFitBatchSize}
                  </dd>
                </div>
                <div className="flex items-center justify-between py-2.5">
                  <dt className="text-slate-600">Title-Fit Batch Size</dt>
                  <dd className="font-medium tabular-nums text-slate-900">
                    {settings.titleFitBatchSize}
                  </dd>
                </div>
                <div className="flex items-center justify-between py-2.5">
                  <dt className="text-slate-600">Max Concurrent Batches</dt>
                  <dd className="font-medium tabular-nums text-slate-900">
                    {settings.maxConcurrentBatches}
                  </dd>
                </div>
                <div className="flex items-center justify-between py-2.5">
                  <dt className="text-slate-600">Per-Campaign Row Guard</dt>
                  <dd className="font-medium tabular-nums text-slate-900">
                    {settings.maxCampaignRows.toLocaleString()}
                  </dd>
                </div>
              </dl>
            </section>
          </div>
        )
      )}
    </div>
  );
}
