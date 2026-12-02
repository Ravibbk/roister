"use client";

import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Download, Search } from "lucide-react";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { FitBadge } from "@/components/StatusBadge";

interface LeadRow {
  id: string;
  rowNumber: number;
  rawEmail: string | null;
  normalizedEmail: string | null;
  rawFirstName: string | null;
  cleanedFirstName: string | null;
  rawLastName: string | null;
  rawTitle: string | null;
  rawCompanyName: string | null;
  cleanedCompanyName: string | null;
  rawCompanyWebsite: string | null;
  companyDomain: string | null;
  effectiveCountry: string | null;
  parsedHeadcount: number | null;
  isPersonalEmail: boolean | null;
  domainMatchTier: string | null;
  status: string;
  dropReason: string | null;
  dropSubReason: string | null;
  companyFit: string | null;
  companyFitReason: string | null;
  titleFit: string | null;
  titleFitReason: string | null;
  domainSettings: string | null;
}

function buildPageList(current: number, totalPages: number): Array<number | "ellipsis"> {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  const pages: Array<number | "ellipsis"> = [1];
  if (current > 3) pages.push("ellipsis");
  const start = Math.max(2, current - 1);
  const end = Math.min(totalPages - 1, current + 1);
  for (let p = start; p <= end; p++) pages.push(p);
  if (current < totalPages - 2) pages.push("ellipsis");
  pages.push(totalPages);
  return pages;
}

export function LeadsTab({ campaignId }: { campaignId: string }) {
  const [companyFit, setCompanyFit] = useState("all");
  const [titleFit, setTitleFit] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [sortBy, setSortBy] = useState<"row_number" | "email" | "first_name" | "company">(
    "row_number",
  );
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [page, setPage] = useState(1);

  const [leads, setLeads] = useState<LeadRow[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const cursorByPageRef = useRef<Map<number, number>>(new Map());

  const resetPaging = useCallback(() => {
    cursorByPageRef.current.clear();
    setPage(1);
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(search);
      resetPaging();
    }, 250);
    return () => clearTimeout(t);
  }, [search, resetPaging]);

  const fetchLeads = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        page: String(page),
        pageSize: "50",
        companyFit,
        titleFit,
        statusFilter,
        search: debouncedSearch,
        sortBy,
        sortDir,
      });

      const prevCursor = page > 1 ? cursorByPageRef.current.get(page - 1) : undefined;
      if (sortBy === "row_number" && sortDir === "asc" && prevCursor !== undefined) {
        qs.set("cursor", String(prevCursor));
      }

      const res = await fetch(`/api/campaigns/${campaignId}/leads?${qs.toString()}`, {
        cache: "no-store",
      });
      const data = (await res.json()) as {
        leads?: LeadRow[];
        total?: number;
        totalPages?: number;
        nextCursor?: number | null;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || "Failed to load leads");
      setLeads(data.leads ?? []);
      setTotal(data.total ?? 0);
      setTotalPages(data.totalPages ?? 1);
      if (typeof data.nextCursor === "number") {
        cursorByPageRef.current.set(page, data.nextCursor);
      }
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load leads");
    } finally {
      setLoading(false);
    }
  }, [campaignId, page, companyFit, titleFit, statusFilter, debouncedSearch, sortBy, sortDir]);

  useEffect(() => {
    void fetchLeads();
  }, [fetchLeads]);

  const toggleSort = (col: "email" | "first_name" | "company") => {
    if (sortBy === col) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortBy(col);
      setSortDir("asc");
    }
    resetPaging();
  };

  const allPageSelected = leads.length > 0 && leads.every((l) => selectedIds.has(l.id));

  const toggleSelectAllPage = () => {
    const next = new Set(selectedIds);
    if (allPageSelected) {
      leads.forEach((l) => next.delete(l.id));
    } else {
      leads.forEach((l) => next.add(l.id));
    }
    setSelectedIds(next);
  };

  const handleExport = async () => {
    setExporting(true);
    try {
      const res = await fetch(`/api/campaigns/${campaignId}/export`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          companyFit,
          titleFit,
          statusFilter,
          search: debouncedSearch,
          selectedIds: selectedIds.size > 0 ? [...selectedIds] : undefined,
        }),
      });
      if (!res.ok) throw new Error("Export failed");
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `campaign-${campaignId}-leads.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : "CSV export failed");
    } finally {
      setExporting(false);
    }
  };

  const rangeStart = total === 0 ? 0 : (page - 1) * 50 + 1;
  const rangeEnd = Math.min(total, page * 50);

  return (
    <div className="rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden">
      {/* Filter bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 p-4">
        <div className="flex flex-wrap items-center gap-2.5">
          <select
            aria-label="Company Fit filter"
            value={companyFit}
            onChange={(e) => {
              setCompanyFit(e.target.value);
              resetPaging();
            }}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700 focus:border-blue-600 focus:outline-none"
          >
            <option value="all">Company Fit: All</option>
            <option value="fit">Company Fit: Fit</option>
            <option value="no_fit">Company Fit: No Fit</option>
          </select>

          <select
            aria-label="Title Fit filter"
            value={titleFit}
            onChange={(e) => {
              setTitleFit(e.target.value);
              resetPaging();
            }}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700 focus:border-blue-600 focus:outline-none"
          >
            <option value="all">Title Fit: All</option>
            <option value="fit">Title Fit: Fit</option>
            <option value="no_fit">Title Fit: No Fit</option>
            <option value="not_evaluated">Title Fit: Not evaluated</option>
          </select>

          <select
            aria-label="Status filter"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              resetPaging();
            }}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700 focus:border-blue-600 focus:outline-none"
          >
            <option value="all">Status: All</option>
            <option value="qualified">Status: Qualified</option>
            <option value="disqualified">Status: Disqualified</option>
            <option value="blank_email">Dropped: Blank email</option>
            <option value="malformed_email">Dropped: Malformed email</option>
            <option value="duplicate_email">Dropped: Duplicate email</option>
            <option value="personal_email">Dropped: Personal email</option>
            <option value="domain_mismatch">Dropped: Domain mismatch</option>
            <option value="error">Model error</option>
          </select>

          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-4 w-4 text-slate-400" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search email, name, company..."
              aria-label="Search leads"
              className="w-52 rounded-lg border border-slate-300 pl-8 pr-3 py-1.5 text-sm text-slate-800 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
            />
          </div>
        </div>

        <button
          type="button"
          disabled={exporting || total === 0}
          onClick={() => void handleExport()}
          title="Exports qualified leads by default, or the active filter / selected rows."
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-sm font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50"
        >
          <Download className="h-4 w-4" />
          {selectedIds.size > 0
            ? `Export Selected (${selectedIds.size})`
            : exporting
              ? "Exporting..."
              : "Export CSV"}
        </button>
      </div>

      {error && (
        <div className="border-b border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      {/* Results Table */}
      <div className="overflow-x-auto">
        <table className="min-w-full divide-y divide-slate-200">
          <thead className="bg-slate-50/70">
            <tr>
              <th scope="col" className="w-10 px-4 py-3">
                <input
                  type="checkbox"
                  aria-label="Select all leads on page"
                  checked={allPageSelected}
                  onChange={toggleSelectAllPage}
                  className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                />
              </th>
              <th scope="col" className="px-4 py-3 text-left text-xs font-medium text-slate-500">
                <button
                  type="button"
                  onClick={() => toggleSort("email")}
                  className="font-medium hover:text-slate-900"
                >
                  Email {sortBy === "email" ? (sortDir === "asc" ? "↑" : "↓") : ""}
                </button>
              </th>
              <th scope="col" className="px-4 py-3 text-left text-xs font-medium text-slate-500">
                <button
                  type="button"
                  onClick={() => toggleSort("first_name")}
                  className="font-medium hover:text-slate-900"
                >
                  First Name {sortBy === "first_name" ? (sortDir === "asc" ? "↑" : "↓") : ""}
                </button>
              </th>
              <th scope="col" className="px-4 py-3 text-left text-xs font-medium text-slate-500">
                <button
                  type="button"
                  onClick={() => toggleSort("company")}
                  className="font-medium hover:text-slate-900"
                >
                  Company {sortBy === "company" ? (sortDir === "asc" ? "↑" : "↓") : ""}
                </button>
              </th>
              <th scope="col" className="px-4 py-3 text-left text-xs font-medium text-slate-500">
                Company Fit
              </th>
              <th scope="col" className="px-4 py-3 text-left text-xs font-medium text-slate-500">
                Title Fit
              </th>
              <th scope="col" className="w-10 px-4 py-3">
                <span className="sr-only">Expand</span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 bg-white">
            {loading ? (
              <tr>
                <td colSpan={7} className="p-6 text-center text-sm text-slate-500">
                  Loading leads...
                </td>
              </tr>
            ) : leads.length === 0 ? (
              <tr>
                <td colSpan={7} className="p-10 text-center text-sm text-slate-500">
                  No leads match the selected filters.
                </td>
              </tr>
            ) : (
              leads.map((lead) => {
                const isExpanded = expandedId === lead.id;
                const displayEmail = lead.normalizedEmail || lead.rawEmail || "(blank)";
                const displayFirstName = lead.cleanedFirstName || lead.rawFirstName || "—";
                const displayCompany = lead.cleanedCompanyName || lead.rawCompanyName || "—";

                return (
                  <Fragment key={lead.id}>
                    <tr className="hover:bg-slate-50/70">
                      <td className="px-4 py-3">
                        <input
                          type="checkbox"
                          aria-label={`Select ${displayEmail}`}
                          checked={selectedIds.has(lead.id)}
                          onChange={() => {
                            const next = new Set(selectedIds);
                            if (next.has(lead.id)) next.delete(lead.id);
                            else next.add(lead.id);
                            setSelectedIds(next);
                          }}
                          className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                        />
                      </td>
                      <td className="px-4 py-3 text-sm text-slate-900">
                        <div className="font-medium">{displayEmail}</div>
                        {lead.dropReason && (
                          <div className="text-xs text-slate-500">
                            Dropped: {lead.dropReason.replace("_", " ")}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-sm text-slate-700">{displayFirstName}</td>
                      <td className="px-4 py-3 text-sm text-slate-700">{displayCompany}</td>
                      <td className="px-4 py-3 text-sm">
                        <FitBadge value={lead.companyFit} />
                      </td>
                      <td className="px-4 py-3 text-sm">
                        <FitBadge value={lead.titleFit} />
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          aria-label="Toggle row details"
                          onClick={() => setExpandedId(isExpanded ? null : lead.id)}
                          className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                        >
                          {isExpanded ? (
                            <ChevronUp className="h-4 w-4" />
                          ) : (
                            <ChevronDown className="h-4 w-4" />
                          )}
                        </button>
                      </td>
                    </tr>
                    {isExpanded && (
                      <tr className="bg-slate-50/80">
                        <td colSpan={7} className="px-6 py-4 text-xs text-slate-700">
                          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                            <div className="space-y-1">
                              <p>
                                <span className="font-medium text-slate-900">Status:</span>{" "}
                                {lead.status}
                                {lead.dropReason ? ` (${lead.dropReason})` : ""}
                                {lead.dropSubReason ? ` — ${lead.dropSubReason}` : ""}
                              </p>
                              <p>
                                <span className="font-medium text-slate-900">Title:</span>{" "}
                                {lead.rawTitle ?? "—"}
                              </p>
                              <p>
                                <span className="font-medium text-slate-900">
                                  Original First / Company:
                                </span>{" "}
                                {lead.rawFirstName ?? "—"} / {lead.rawCompanyName ?? "—"}
                              </p>
                            </div>
                            <div className="space-y-1">
                              <p>
                                <span className="font-medium text-slate-900">
                                  Company Fit Reason:
                                </span>{" "}
                                {lead.companyFitReason ?? "—"}
                              </p>
                              <p>
                                <span className="font-medium text-slate-900">
                                  Title Fit Reason:
                                </span>{" "}
                                {lead.titleFitReason ?? "—"}
                              </p>
                              <p>
                                <span className="font-medium text-slate-900">
                                  Email Verification:
                                </span>{" "}
                                {lead.domainSettings ?? "—"}
                              </p>
                            </div>
                            <div className="space-y-1">
                              <p>
                                <span className="font-medium text-slate-900">
                                  Domain Match Tier:
                                </span>{" "}
                                {lead.domainMatchTier ?? "—"}
                              </p>
                              <p>
                                <span className="font-medium text-slate-900">Personal Email:</span>{" "}
                                {lead.isPersonalEmail === null
                                  ? "—"
                                  : lead.isPersonalEmail
                                    ? "Yes"
                                    : "No"}
                              </p>
                              <p>
                                <span className="font-medium text-slate-900">
                                  Headcount / Country:
                                </span>{" "}
                                {lead.parsedHeadcount ?? "—"} / {lead.effectiveCountry ?? "—"}
                              </p>
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-4 py-3 text-sm text-slate-600">
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            aria-label="Previous page"
            className="rounded-md p-1.5 hover:bg-slate-100 disabled:opacity-40"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          {buildPageList(page, totalPages).map((item, idx) =>
            item === "ellipsis" ? (
              <span key={`e-${idx}`} className="px-2 text-slate-400">
                ...
              </span>
            ) : (
              <button
                key={item}
                type="button"
                onClick={() => setPage(item)}
                className={`min-w-8 rounded-md px-2 py-1 text-xs font-medium tabular-nums ${
                  item === page
                    ? "bg-blue-50 text-blue-700 ring-1 ring-blue-200"
                    : "text-slate-600 hover:bg-slate-100"
                }`}
              >
                {item}
              </button>
            ),
          )}
          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            aria-label="Next page"
            className="rounded-md p-1.5 hover:bg-slate-100 disabled:opacity-40"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>

        <p className="text-xs font-medium text-slate-600 tabular-nums">
          {rangeStart.toLocaleString()}–{rangeEnd.toLocaleString()} of {total.toLocaleString()}
        </p>
      </div>
    </div>
  );
}
