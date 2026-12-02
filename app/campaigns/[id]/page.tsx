"use client";

import { ArrowLeft, Pause, Play, RefreshCw, Square } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { FilesTab } from "@/components/campaign/FilesTab";
import { LeadsTab } from "@/components/campaign/LeadsTab";
import { OverviewTab } from "@/components/campaign/OverviewTab";
import { ProcessingView } from "@/components/campaign/ProcessingView";
import { PromptsTab } from "@/components/campaign/PromptsTab";
import type { CampaignDetailResponse } from "@/components/campaign/types";
import { isProcessingStatus, StatusBadge } from "@/components/StatusBadge";

type TabKey = "overview" | "prompts" | "files" | "leads";

export default function CampaignDetailPage() {
  const params = useParams<{ id: string }>();
  const campaignId = params.id;

  const [data, setData] = useState<CampaignDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<TabKey>("overview");
  const [actionBusy, setActionBusy] = useState(false);

  const lastWorkerKickRef = useRef<number>(0);

  const fetchCampaign = useCallback(async () => {
    try {
      const res = await fetch(`/api/campaigns/${campaignId}`, { cache: "no-store" });
      const json = (await res.json()) as CampaignDetailResponse & { error?: string };
      if (!res.ok) throw new Error(json.error || "Failed to load campaign");
      setData(json);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load campaign");
    } finally {
      setLoading(false);
    }
  }, [campaignId]);

  useEffect(() => {
    void fetchCampaign();
  }, [fetchCampaign]);

  const status = data?.campaign.status ?? "";
  const activeProcessing = isProcessingStatus(status);

  // Poll every 2 seconds while processing (pausing when browser tab is hidden)
  useEffect(() => {
    if (!activeProcessing) return;

    const kickWorkerIfNeeded = () => {
      const updatedMs = data?.campaign.updatedAt ? new Date(data.campaign.updatedAt).getTime() : 0;
      const now = Date.now();
      const stallThresholdMs = status === "UPLOADED" ? 1500 : 4000;
      if (now - updatedMs > stallThresholdMs && now - lastWorkerKickRef.current > 4000) {
        lastWorkerKickRef.current = now;
        void fetch(`/api/campaigns/${campaignId}/worker`, { method: "POST" });
      }
    };

    kickWorkerIfNeeded();

    const timer = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      void fetchCampaign();
      kickWorkerIfNeeded();
    }, 2000);

    return () => clearInterval(timer);
  }, [activeProcessing, status, campaignId, data?.campaign.updatedAt, fetchCampaign]);

  const sendControl = async (action: "pause" | "resume" | "stop" | "retry_failed") => {
    setActionBusy(true);
    try {
      const res = await fetch(`/api/campaigns/${campaignId}/control`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || "Action failed");
      await fetchCampaign();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Action failed");
    } finally {
      setActionBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-8 w-64 animate-pulse rounded bg-slate-200" />
        <div className="h-48 w-full animate-pulse rounded-xl bg-slate-200" />
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="space-y-4">
        <Link href="/" className="inline-flex items-center gap-1.5 text-sm text-slate-600">
          <ArrowLeft className="h-4 w-4" /> Back to Campaigns
        </Link>
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      </div>
    );
  }

  if (!data) return null;

  const { campaign, stats } = data;
  const hasModelErrors = (stats?.modelErrorCount ?? 0) > 0;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Link
            href="/"
            aria-label="Back to Campaigns"
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-200/60 hover:text-slate-900"
          >
            <ArrowLeft className="h-5 w-5" />
          </Link>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">{campaign.name}</h1>
          <StatusBadge status={campaign.status} />
        </div>

        <div className="flex items-center gap-2">
          {activeProcessing && (
            <>
              <button
                type="button"
                disabled={actionBusy || campaign.pauseRequested}
                onClick={() => void sendControl("pause")}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                <Pause className="h-4 w-4" />
                {campaign.pauseRequested ? "Pausing..." : "Pause"}
              </button>
              <button
                type="button"
                disabled={actionBusy || campaign.stopRequested}
                onClick={() => void sendControl("stop")}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-sm font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
              >
                <Square className="h-4 w-4" />
                {campaign.stopRequested ? "Stopping..." : "Stop"}
              </button>
            </>
          )}
          {campaign.status === "PAUSED" && (
            <button
              type="button"
              disabled={actionBusy}
              onClick={() => void sendControl("resume")}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
            >
              <Play className="h-4 w-4" />
              Resume
            </button>
          )}
          {(campaign.status === "FAILED" ||
            (campaign.status === "COMPLETED" && hasModelErrors)) && (
            <button
              type="button"
              disabled={actionBusy}
              onClick={() => void sendControl("retry_failed")}
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-amber-700 disabled:opacity-50"
            >
              <RefreshCw className="h-4 w-4" />
              Retry failed
            </button>
          )}
        </div>
      </div>

      {campaign.error && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
        >
          {campaign.error}
        </div>
      )}

      {/* Live Processing Stepper when running/paused/failed */}
      {(activeProcessing || campaign.status === "PAUSED" || campaign.status === "FAILED") && (
        <ProcessingView campaign={campaign} stats={stats} batchProgress={data.batchProgress} />
      )}

      {/* Navigation Tabs */}
      <div className="border-b border-slate-200">
        <nav aria-label="Campaign sections" className="-mb-px flex gap-6">
          {(
            [
              { key: "overview", label: "Overview" },
              { key: "prompts", label: "Prompts" },
              { key: "files", label: "Files" },
              { key: "leads", label: "Leads" },
            ] as const
          ).map((item) => {
            const active = tab === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setTab(item.key)}
                className={`border-b-2 py-2.5 text-sm font-medium transition-colors focus-visible:outline-none ${
                  active
                    ? "border-blue-600 text-blue-600"
                    : "border-transparent text-slate-600 hover:border-slate-300 hover:text-slate-900"
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>
      </div>

      {tab === "overview" && <OverviewTab campaign={campaign} stats={stats} />}
      {tab === "prompts" && (
        <PromptsTab
          campaign={campaign}
          prompts={data.prompts}
          evaluatedPromptVersions={data.evaluatedPromptVersions}
          onRefresh={fetchCampaign}
        />
      )}
      {tab === "files" && <FilesTab data={data} />}
      {tab === "leads" && <LeadsTab campaignId={campaign.id} />}
    </div>
  );
}
