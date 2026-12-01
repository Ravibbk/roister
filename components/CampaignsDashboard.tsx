"use client";

import { MoreHorizontal, Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { isProcessingStatus, StatusBadge } from "./StatusBadge";

interface CampaignListItem {
  id: string;
  name: string;
  status: string;
  currentStage: string;
  totalImported: number;
  finalQualified: number;
  createdAt: string;
  updatedAt: string;
}

function formatShortDate(iso: string): string {
  const date = new Date(iso);
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function CampaignsDashboard() {
  const router = useRouter();
  const [campaigns, setCampaigns] = useState<CampaignListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<CampaignListItem | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadCampaigns = useCallback(async () => {
    try {
      const res = await fetch("/api/campaigns", { cache: "no-store" });
      const data = (await res.json()) as { campaigns?: CampaignListItem[]; error?: string };
      if (!res.ok) throw new Error(data.error || "Failed to load campaigns");
      setCampaigns(data.campaigns ?? []);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load campaigns");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCampaigns();
  }, [loadCampaigns]);

  // Poll dashboard while any campaign is processing
  useEffect(() => {
    const hasActive = campaigns.some((c) => isProcessingStatus(c.status));
    if (!hasActive) return;

    const timer = setInterval(() => {
      if (document.visibilityState === "visible") {
        void loadCampaigns();
      }
    }, 3000);
    return () => clearInterval(timer);
  }, [campaigns, loadCampaigns]);

  const handleControl = async (id: string, action: "pause" | "resume" | "stop") => {
    setOpenMenuId(null);
    setBusyId(id);
    try {
      const res = await fetch(`/api/campaigns/${id}/control`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || "Action failed");
      }
      await loadCampaigns();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Action failed");
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (id: string) => {
    setBusyId(id);
    try {
      const res = await fetch(`/api/campaigns/${id}`, { method: "DELETE" });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || "Failed to delete campaign");
      }
      setConfirmDelete(null);
      await loadCampaigns();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete campaign");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Campaigns</h1>
        <Link
          href="/campaigns/new"
          className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white shadow-xs hover:bg-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2"
        >
          <Plus className="h-4 w-4" />
          Create Campaign
        </Link>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
        >
          {error}
        </div>
      )}

      <div className="rounded-xl border border-slate-200 bg-white shadow-xs overflow-visible">
        {loading ? (
          <div className="p-6 space-y-3">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-10 w-full animate-pulse rounded-md bg-slate-100" />
            ))}
          </div>
        ) : campaigns.length === 0 ? (
          <div className="px-6 py-14 text-center">
            <p className="text-sm font-medium text-slate-900">No campaigns yet</p>
            <p className="mt-1 text-sm text-slate-500">
              Upload a leads CSV and an ICP PDF to qualify your first campaign.
            </p>
            <Link
              href="/campaigns/new"
              className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700"
            >
              <Plus className="h-4 w-4" />
              Create Campaign
            </Link>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200">
              <thead className="bg-slate-50/70">
                <tr>
                  <th
                    scope="col"
                    className="px-5 py-3 text-left text-xs font-medium text-slate-500 uppercase tracking-wider"
                  >
                    Campaign Name
                  </th>
                  <th
                    scope="col"
                    className="px-5 py-3 text-left text-xs font-medium text-slate-500 uppercase tracking-wider"
                  >
                    Leads
                  </th>
                  <th
                    scope="col"
                    className="px-5 py-3 text-left text-xs font-medium text-slate-500 uppercase tracking-wider"
                  >
                    Status
                  </th>
                  <th
                    scope="col"
                    className="px-5 py-3 text-left text-xs font-medium text-slate-500 uppercase tracking-wider"
                  >
                    Created
                  </th>
                  <th scope="col" className="relative px-5 py-3 text-right">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 bg-white">
                {campaigns.map((c) => {
                  const active = isProcessingStatus(c.status);
                  const menuOpen = openMenuId === c.id;
                  return (
                    <tr
                      key={c.id}
                      onClick={() => router.push(`/campaigns/${c.id}`)}
                      className="cursor-pointer hover:bg-slate-50 transition-colors"
                    >
                      <td className="px-5 py-4 text-sm font-medium text-slate-900">{c.name}</td>
                      <td className="px-5 py-4 text-sm text-slate-600 tabular-nums">
                        {c.totalImported.toLocaleString()}
                      </td>
                      <td className="px-5 py-4 text-sm">
                        <StatusBadge status={c.status} />
                      </td>
                      <td className="px-5 py-4 text-sm text-slate-600">
                        {formatShortDate(c.createdAt)}
                      </td>
                      <td
                        className="relative px-5 py-4 text-right text-sm"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          disabled={busyId === c.id}
                          aria-label={`Actions for ${c.name}`}
                          onClick={() => setOpenMenuId(menuOpen ? null : c.id)}
                          className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                        >
                          <MoreHorizontal className="h-4 w-4" />
                        </button>
                        {menuOpen && (
                          <div
                            role="menu"
                            className="absolute right-5 top-11 z-20 w-40 rounded-lg border border-slate-200 bg-white py-1 shadow-lg text-left"
                          >
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                setOpenMenuId(null);
                                router.push(`/campaigns/${c.id}`);
                              }}
                              className="block w-full px-3 py-1.5 text-left text-sm text-slate-700 hover:bg-slate-100"
                            >
                              Open
                            </button>
                            {active && (
                              <>
                                <button
                                  type="button"
                                  role="menuitem"
                                  onClick={() => void handleControl(c.id, "pause")}
                                  className="block w-full px-3 py-1.5 text-left text-sm text-slate-700 hover:bg-slate-100"
                                >
                                  Pause
                                </button>
                                <button
                                  type="button"
                                  role="menuitem"
                                  onClick={() => void handleControl(c.id, "stop")}
                                  className="block w-full px-3 py-1.5 text-left text-sm text-slate-700 hover:bg-slate-100"
                                >
                                  Stop
                                </button>
                              </>
                            )}
                            {c.status === "PAUSED" && (
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => void handleControl(c.id, "resume")}
                                className="block w-full px-3 py-1.5 text-left text-sm text-slate-700 hover:bg-slate-100"
                              >
                                Resume
                              </button>
                            )}
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                setOpenMenuId(null);
                                setConfirmDelete(c);
                              }}
                              className="block w-full px-3 py-1.5 text-left text-sm text-red-600 hover:bg-red-50"
                            >
                              Delete
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {confirmDelete && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl">
            <h2 className="text-lg font-semibold text-slate-900">Delete campaign</h2>
            <p className="mt-2 text-sm text-slate-600">
              Delete <span className="font-medium text-slate-900">{confirmDelete.name}</span> and
              all {confirmDelete.totalImported.toLocaleString()} imported leads? This cannot be
              undone.
            </p>
            <div className="mt-5 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setConfirmDelete(null)}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyId === confirmDelete.id}
                onClick={() => void handleDelete(confirmDelete.id)}
                className="rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-50"
              >
                {busyId === confirmDelete.id ? "Deleting..." : "Delete"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
