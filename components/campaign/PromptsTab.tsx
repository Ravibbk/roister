"use client";

import { Check, Copy, Edit3, RotateCcw } from "lucide-react";
import { useState } from "react";
import { isProcessingStatus } from "@/components/StatusBadge";
import type { CampaignDetail, PromptVersionData } from "./types";

function hasJsonContractClient(text: string): boolean {
  const lower = text.toLowerCase();
  return (
    lower.includes("json") &&
    lower.includes("fit") &&
    lower.includes("no_fit") &&
    lower.includes("reason")
  );
}

function PromptCard({
  title,
  kind,
  prompt,
  disabled,
  onSave,
}: {
  title: string;
  kind: "company_fit" | "title_fit";
  prompt: PromptVersionData | undefined;
  disabled: boolean;
  onSave: (kind: "company_fit" | "title_fit", body: string, restore?: boolean) => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(prompt?.body ?? "");
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);
  const [warning, setWarning] = useState<string | null>(null);

  const handleCopy = async () => {
    if (!prompt?.body) return;
    await navigator.clipboard.writeText(prompt.body);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const startEdit = () => {
    setDraft(prompt?.body ?? "");
    setWarning(null);
    setEditing(true);
  };

  const handleSave = async () => {
    if (!hasJsonContractClient(draft)) {
      setWarning(
        "Warning: The required JSON output contract (fit / no_fit / reason) appears to be missing. Saved anyway — consider restoring if parsing fails.",
      );
    } else {
      setWarning(null);
    }
    setSaving(true);
    try {
      await onSave(kind, draft, false);
      setEditing(false);
    } finally {
      setSaving(false);
    }
  };

  const handleRestore = async () => {
    setSaving(true);
    try {
      await onSave(kind, "", true);
      setEditing(false);
      setWarning(null);
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <h2 className="text-base font-semibold text-slate-900">{title}</h2>
          {prompt && (
            <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
              v{prompt.version}
              {prompt.isEdited ? " (edited)" : " (generated)"}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {prompt && (
            <span className="text-xs text-slate-500 tabular-nums">
              {(editing ? draft.length : prompt.body.length).toLocaleString()} chars
            </span>
          )}
          <button
            type="button"
            onClick={() => void handleCopy()}
            disabled={!prompt}
            aria-label={`Copy ${title}`}
            className="rounded-md border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100 disabled:opacity-40"
          >
            {copied ? <Check className="h-4 w-4 text-emerald-600" /> : <Copy className="h-4 w-4" />}
          </button>
          {prompt && !editing && (
            <button
              type="button"
              disabled={disabled}
              onClick={startEdit}
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
            >
              <Edit3 className="h-3.5 w-3.5" />
              Edit
            </button>
          )}
          {prompt?.isEdited && !editing && (
            <button
              type="button"
              disabled={disabled || saving}
              onClick={() => void handleRestore()}
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Restore generated
            </button>
          )}
        </div>
      </div>

      {warning && (
        <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          {warning}
        </div>
      )}

      {!prompt ? (
        <p className="text-sm text-slate-500 py-4">
          Prompts will appear here once the ICP document has been processed.
        </p>
      ) : editing ? (
        <div className="space-y-3">
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            rows={12}
            className="w-full rounded-lg border border-slate-300 p-3 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
          />
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={saving || draft.trim().length < 20}
              onClick={() => void handleSave()}
              className="rounded-lg bg-blue-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {saving ? "Saving..." : "Save New Version"}
            </button>
          </div>
        </div>
      ) : (
        <pre className="whitespace-pre-wrap rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs leading-relaxed text-slate-800 font-sans">
          {prompt.body}
        </pre>
      )}
    </section>
  );
}

export function PromptsTab({
  campaign,
  prompts,
  evaluatedPromptVersions,
  onRefresh,
}: {
  campaign: CampaignDetail;
  prompts: PromptVersionData[];
  evaluatedPromptVersions?: { companyFit: number | null; titleFit: number | null };
  onRefresh: () => Promise<void>;
}) {
  const [rerunning, setRerunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const busy = isProcessingStatus(campaign.status) || rerunning;
  const activeCompany = prompts.find((p) => p.kind === "company_fit" && p.isActive);
  const activeTitle = prompts.find((p) => p.kind === "title_fit" && p.isActive);

  const handleSave = async (kind: "company_fit" | "title_fit", body: string, restore?: boolean) => {
    setError(null);
    const res = await fetch(`/api/campaigns/${campaign.id}/prompts`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind,
        body: restore ? undefined : body,
        restoreGenerated: restore,
      }),
    });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) {
      setError(data.error || "Failed to save prompt.");
      throw new Error(data.error || "Failed to save prompt.");
    }
    await onRefresh();
  };

  const handleRerun = async () => {
    setRerunning(true);
    setError(null);
    try {
      const res = await fetch(`/api/campaigns/${campaign.id}/control`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "rerun_fit" }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || "Failed to trigger re-run");
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to re-run fit.");
    } finally {
      setRerunning(false);
    }
  };

  const evalCo = evaluatedPromptVersions?.companyFit ?? null;
  const evalTitle = evaluatedPromptVersions?.titleFit ?? null;
  const pendingRerun =
    (evalCo !== null &&
      campaign.activeCompanyPromptVersion !== null &&
      evalCo !== campaign.activeCompanyPromptVersion) ||
    (evalTitle !== null &&
      campaign.activeTitlePromptVersion !== null &&
      evalTitle !== campaign.activeTitlePromptVersion);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white px-5 py-4">
        <div className="text-xs text-slate-600 space-y-1">
          <p className="font-medium text-slate-900">
            Active Prompt Versions: Company Fit v{campaign.activeCompanyPromptVersion ?? "—"} •
            Title Fit v{campaign.activeTitlePromptVersion ?? "—"}
          </p>
          {(evalCo !== null || evalTitle !== null) && (
            <p className="text-slate-600">
              Current results produced by: Company Fit v{evalCo ?? "—"} • Title Fit v
              {evalTitle ?? "—"}
              {pendingRerun && (
                <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 font-medium text-amber-800">
                  Edited prompt pending re-run
                </span>
              )}
            </p>
          )}
          {campaign.icpSettings && (
            <p>
              Deterministic gates: {campaign.icpSettings.headcountMin}–
              {campaign.icpSettings.headcountMax} employees • Regions:{" "}
              {campaign.icpSettings.allowedRegions.join(", ")}
            </p>
          )}
        </div>
        <button
          type="button"
          disabled={busy || !activeCompany || !activeTitle}
          onClick={() => void handleRerun()}
          className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {rerunning ? "Starting Re-run..." : "Re-run fit with these prompts"}
        </button>
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      <PromptCard
        title="Company-Fit Prompt"
        kind="company_fit"
        prompt={activeCompany}
        disabled={busy}
        onSave={handleSave}
      />

      <PromptCard
        title="Title-Fit Prompt"
        kind="title_fit"
        prompt={activeTitle}
        disabled={busy}
        onSave={handleSave}
      />
    </div>
  );
}
