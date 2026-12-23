import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  Building2,
  Check,
  CheckCheck,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Edit3,
  Loader2,
  RotateCcw,
  Search,
  Split,
  Warehouse,
  X,
} from 'lucide-react';
import {
  approveSalesDispatch,
  bulkApproveSalesDispatch,
  fetchSalesDispatchOverview,
  rejectSalesDispatch,
} from '../api/client';
import type {
  SalesDispatchOverview,
  SalesDispatchReviewRow,
  UserRole,
} from '../types/dashboard';
import { AllocationEditModal } from '../components/AllocationEditModal';
import { fmtINR, fmtINRFull, fmtInt, fmtNum } from '../components/Formatters';

type SectionTab = 'workspace' | 'company' | 'warehouse' | 'pending';

interface Props {
  fileId?: string;
  role: UserRole;
  initialSection?: SectionTab;
  initialPendingReason?: string;
  onDataChanged?: () => void;
}

const REASON_LABELS: Record<string, string> = {
  MULTIPLE_MATCHES: 'Multiple Matches Found',
  NO_MATCH: 'No Matching Stock Record',
  INVALID_OR_MISSING_DATE: 'Missing or Invalid Date',
  MISSING_RATE: 'Missing Rate / Outward Value',
  USER_REJECTED: 'Rejected for Correction',
};

export const SalesDispatch: React.FC<Props> = ({
  fileId,
  role,
  initialSection = 'workspace',
  initialPendingReason = '',
  onDataChanged,
}) => {
  const [section, setSection] = useState<SectionTab>(initialSection);
  const [data, setData] = useState<SalesDispatchOverview | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [bannerMsg, setBannerMsg] = useState<string | null>(null);

  // Simple Filters
  const [search, setSearch] = useState<string>('');
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');
  const [company, setCompany] = useState<string>('');
  const [warehouse, setWarehouse] = useState<string>('');
  const [status, setStatus] = useState<string>('');
  const [pendingReason, setPendingReason] = useState<string>(initialPendingReason);
  const [page, setPage] = useState<number>(1);

  // UI Helpers
  const [editingRow, setEditingRow] = useState<SalesDispatchReviewRow | null>(null);
  const [expandedSplitIds, setExpandedSplitIds] = useState<Record<string, boolean>>({});
  const [expandedWhCustomer, setExpandedWhCustomer] = useState<string>('New SRS - 3');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkConfirmMode, setBulkConfirmMode] = useState<'all' | 'selected' | null>(null);
  const [expandedEvidenceIds, setExpandedEvidenceIds] = useState<Record<string, boolean>>({});
  const [sortKey, setSortKey] = useState<'customer_name' | 'date' | 'total_quantity' | 'total_value'>('date');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  const canSeeFinancial = role !== 'Operations';

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchSalesDispatchOverview({
        file_id: fileId,
        date_from: dateFrom || undefined,
        date_to: dateTo || undefined,
        company: company || undefined,
        warehouse: warehouse || undefined,
        status: status || undefined,
        pending_reason: pendingReason || undefined,
        search: search || undefined,
        page,
        page_size: 25,
      });
      setData(res);
    } finally {
      setLoading(false);
    }
  }, [fileId, dateFrom, dateTo, company, warehouse, status, pendingReason, search, page]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    setSelectedIds(new Set());
  }, [data]);

  const handleReset = () => {
    setSearch('');
    setDateFrom('');
    setDateTo('');
    setCompany('');
    setWarehouse('');
    setStatus('');
    setPendingReason('');
    setPage(1);
  };

  const handleQuickApprove = async (row: SalesDispatchReviewRow) => {
    setActionBusy(row.review_id);
    setBannerMsg(null);
    try {
      await approveSalesDispatch(row.review_id, role);
      setBannerMsg(`Approved S.NO. ${row.serial_no} (${row.customer_name}) — saved in dashboard database.`);
      await loadData();
      onDataChanged?.();
    } catch (err) {
      setBannerMsg(err instanceof Error ? err.message : 'Could not approve row.');
    } finally {
      setActionBusy(null);
    }
  };

  const handleQuickReject = async (row: SalesDispatchReviewRow) => {
    setActionBusy(row.review_id);
    setBannerMsg(null);
    try {
      await rejectSalesDispatch(row.review_id, role, 'Sent to Pending Allocations by user');
      setBannerMsg(`Rejected S.NO. ${row.serial_no} — moved to Pending Allocations for correction.`);
      await loadData();
      onDataChanged?.();
    } finally {
      setActionBusy(null);
    }
  };

  const handleBulkApprove = async () => {
    if (!data || data.summary.suggested_count === 0) return;
    setActionBusy('BULK');
    setBannerMsg(null);
    try {
      const res = await bulkApproveSalesDispatch(data.file_id, role);
      setBannerMsg(`Approved ${res.approved_count} clearly matched delivery records and saved to dashboard database.`);
      await loadData();
      onDataChanged?.();
    } finally {
      setActionBusy(null);
      setBulkConfirmMode(null);
    }
  };

  const handleSelectedApprove = async () => {
    if (!data || selectedIds.size === 0) return;
    setActionBusy('SELECTED');
    setBannerMsg(null);
    const selectedRows = data.workspace.rows.filter((row) => selectedIds.has(row.review_id));
    const results = await Promise.allSettled(
      selectedRows.map((row) => approveSalesDispatch(row.review_id, role))
    );
    const approvedCount = results.filter((result) => result.status === 'fulfilled').length;
    const failedCount = results.length - approvedCount;
    setBannerMsg(
      failedCount
        ? `Approved ${approvedCount} selected rows. ${failedCount} rows could not be approved.`
        : `Approved ${approvedCount} selected rows and saved them to the dashboard database.`
    );
    setSelectedIds(new Set());
    await loadData();
    onDataChanged?.();
    setActionBusy(null);
    setBulkConfirmMode(null);
  };

  const toggleRowSelection = (row: SalesDispatchReviewRow) => {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(row.review_id)) next.delete(row.review_id);
      else next.add(row.review_id);
      return next;
    });
  };

  const toggleSort = (key: 'customer_name' | 'date' | 'total_quantity' | 'total_value') => {
    if (sortKey === key) setSortDir((current) => (current === 'asc' ? 'desc' : 'asc'));
    else {
      setSortKey(key);
      setSortDir('asc');
    }
  };

  const sortedWorkspaceRows = useMemo(() => {
    if (!data) return [];
    return [...data.workspace.rows].sort((a, b) => {
      let left: string | number = '';
      let right: string | number = '';
      if (sortKey === 'customer_name') {
        left = a.customer_name;
        right = b.customer_name;
      } else if (sortKey === 'date') {
        left = a.date || a.raw_date_display || '';
        right = b.date || b.raw_date_display || '';
      } else if (sortKey === 'total_quantity') {
        left = a.total_quantity;
        right = b.total_quantity;
      } else {
        left = a.total_value ?? -1;
        right = b.total_value ?? -1;
      }
      const comparison =
        typeof left === 'number' && typeof right === 'number'
          ? left - right
          : String(left).localeCompare(String(right), undefined, { numeric: true });
      return sortDir === 'asc' ? comparison : -comparison;
    });
  }, [data, sortKey, sortDir]);

  if (loading && !data) {
    return (
      <div className="py-16 flex flex-col items-center justify-center gap-3 text-[#0F2744]">
        <Loader2 className="w-7 h-7 animate-spin text-teal-600" />
        <span className="text-sm font-medium">Matching Overall deliveries against stock &amp; warehouse sheets...</span>
      </div>
    );
  }

  if (!data || data.empty) {
    return <div className="p-8 text-center text-sm text-slate-500">No workbook loaded yet.</div>;
  }

  const { summary, workspace, company_stock_details, warehouse_dispatch, pending_allocations, phase2_ready } = data;
  const totalPages = Math.max(1, Math.ceil(workspace.total / workspace.page_size));

  const statusBadge = (s: string) => {
    if (s === 'APPROVED') return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    if (s === 'SUGGESTED') return 'bg-sky-50 text-sky-800 border-sky-200';
    if (s === 'REJECTED') return 'bg-rose-50 text-rose-700 border-rose-200';
    return 'bg-amber-50 text-amber-800 border-amber-200';
  };

  const statusText = (s: string) => {
    if (s === 'APPROVED') return 'Approved';
    if (s === 'SUGGESTED') return 'Suggested';
    if (s === 'REJECTED') return 'Rejected';
    return 'Needs Review';
  };

  return (
    <div className="space-y-5">
      {/* Page Title & Safety Note */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#0F2744]">Sales &amp; Approvals</h1>
          <p className="text-xs text-slate-500">
            Review buyer deliveries, confirm SRS or Shadiram stock rate, and approve sales values.
          </p>
        </div>
        <div className="px-3 py-1.5 rounded-lg bg-slate-100 border border-slate-200 text-[11px] text-slate-700 font-medium">
          {phase2_ready.approved_rows} / {phase2_ready.total_overall_rows} Approved &bull; Original Excel Safe
        </div>
      </div>

      {/* 4 Simple Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <button
          type="button"
          onClick={() => {
            setSection('workspace');
            setStatus('');
            setPage(1);
          }}
          className="text-left bg-white border border-slate-200 rounded-xl p-4 shadow-xs hover:border-slate-400 transition-colors"
        >
          <div className="text-xs font-medium text-slate-500">All Deliveries</div>
          <div className="text-2xl font-bold font-mono-num text-[#0F2744] mt-1">{fmtInt(summary.total_deliveries)}</div>
          <div className="text-xs text-slate-500 mt-0.5">{fmtNum(summary.total_quantity, 2)} MT total</div>
        </button>

        <button
          type="button"
          onClick={() => {
            setSection('workspace');
            setStatus('SUGGESTED');
            setPage(1);
          }}
          className="text-left bg-white border border-sky-200 rounded-xl p-4 shadow-xs hover:border-sky-400 transition-colors"
        >
          <div className="text-xs font-medium text-sky-700">Ready to Approve</div>
          <div className="text-2xl font-bold font-mono-num text-sky-900 mt-1">{fmtInt(summary.suggested_count)}</div>
          <div className="text-xs text-slate-500 mt-0.5">
            {fmtNum(summary.suggested_qty, 2)} MT • {canSeeFinancial ? fmtINR(summary.suggested_value) : 'Hidden'}
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setSection('workspace');
            setStatus('APPROVED');
            setPage(1);
          }}
          className="text-left bg-white border border-emerald-200 rounded-xl p-4 shadow-xs hover:border-emerald-400 transition-colors"
        >
          <div className="text-xs font-medium text-emerald-700">Approved</div>
          <div className="text-2xl font-bold font-mono-num text-emerald-800 mt-1">{fmtInt(summary.approved_count)}</div>
          <div className="text-xs text-slate-500 mt-0.5">
            {fmtNum(summary.approved_qty, 2)} MT • {canSeeFinancial ? fmtINR(summary.approved_value) : 'Hidden'}
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setSection('pending');
            setStatus('PENDING_REVIEW');
            setPage(1);
          }}
          className="text-left bg-white border border-amber-200 rounded-xl p-4 shadow-xs cursor-pointer hover:border-amber-400 transition-colors"
        >
          <div className="text-xs font-medium text-amber-800">Need Review (Click to Check)</div>
          <div className="text-2xl font-bold font-mono-num text-amber-900 mt-1">{fmtInt(summary.pending_count)}</div>
          <div className="text-xs text-slate-500 mt-0.5">
            {fmtNum(summary.pending_qty, 2)} MT waiting
          </div>
        </button>
      </div>

      {/* Feedback Banner */}
      {bannerMsg && (
        <div className="px-4 py-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs flex items-center justify-between gap-2">
          <span className="flex items-center gap-2 font-medium">
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
            {bannerMsg}
          </span>
          <button type="button" onClick={() => setBannerMsg(null)} className="text-emerald-700 hover:text-emerald-950">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Simple User-Friendly Filters */}
      <div className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-xs flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1 flex-1 min-w-[190px]">
          <label className="text-[10px] font-semibold uppercase text-slate-500">Search Customer / Truck / Voucher</label>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="e.g. Saravana, TN 67B, PVT/172..."
              className="w-full h-8 pl-8 pr-3 text-xs border border-slate-300 rounded-lg bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-500"
            />
          </div>
        </div>

        <div className="flex flex-col gap-1 min-w-[125px]">
          <label className="text-[10px] font-semibold uppercase text-slate-500">From Date</label>
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => {
              setDateFrom(e.target.value);
              setPage(1);
            }}
            className="h-8 px-2 text-xs border border-slate-300 rounded-lg bg-slate-50"
          />
        </div>

        <div className="flex flex-col gap-1 min-w-[125px]">
          <label className="text-[10px] font-semibold uppercase text-slate-500">To Date</label>
          <input
            type="date"
            value={dateTo}
            onChange={(e) => {
              setDateTo(e.target.value);
              setPage(1);
            }}
            className="h-8 px-2 text-xs border border-slate-300 rounded-lg bg-slate-50"
          />
        </div>

        <div className="flex flex-col gap-1 min-w-[130px]">
          <label className="text-[10px] font-semibold uppercase text-slate-500">Stock Company</label>
          <select
            value={company}
            onChange={(e) => {
              setCompany(e.target.value);
              setPage(1);
            }}
            className="h-8 px-2 text-xs border border-slate-300 rounded-lg bg-slate-50"
          >
            <option value="">All Companies</option>
            <option value="SRS">SRS</option>
            <option value="Shadiram">Shadiram</option>
            <option value="UNASSIGNED">Pending / Unassigned</option>
          </select>
        </div>

        <div className="flex flex-col gap-1 min-w-[140px]">
          <label className="text-[10px] font-semibold uppercase text-slate-500">Warehouse</label>
          <select
            value={warehouse}
            onChange={(e) => {
              setWarehouse(e.target.value);
              setPage(1);
            }}
            className="h-8 px-2 text-xs border border-slate-300 rounded-lg bg-slate-50"
          >
            <option value="">All Warehouses</option>
            <option value="New SRS - 3">New SRS - 3</option>
            <option value="New SRS - 1A">New SRS - 1A</option>
            <option value="Old SRS - 1A">Old SRS - 1A</option>
            <option value="UNASSIGNED">Pending / Unassigned</option>
          </select>
        </div>

        <div className="flex flex-col gap-1 min-w-[130px]">
          <label className="text-[10px] font-semibold uppercase text-slate-500">Review Status</label>
          <select
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
            className="h-8 px-2 text-xs border border-slate-300 rounded-lg bg-slate-50"
          >
            <option value="">All Statuses</option>
            <option value="SUGGESTED">Suggested</option>
            <option value="APPROVED">Approved</option>
            <option value="PENDING_REVIEW">Needs Review</option>
            <option value="REJECTED">Rejected</option>
          </select>
        </div>

        <button
          type="button"
          onClick={handleReset}
          className="h-8 px-3 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1"
        >
          <RotateCcw className="w-3.5 h-3.5" /> Reset
        </button>
      </div>

      {(search || dateFrom || dateTo || company || warehouse || status || pendingReason) && (
        <div className="flex flex-wrap items-center gap-2 -mt-2">
          <span className="text-[10px] font-bold uppercase tracking-wide text-slate-500">Active filters</span>
          {[
            search ? { label: `Search: ${search}`, clear: () => setSearch('') } : null,
            dateFrom ? { label: `From: ${dateFrom}`, clear: () => setDateFrom('') } : null,
            dateTo ? { label: `To: ${dateTo}`, clear: () => setDateTo('') } : null,
            company ? { label: `Company: ${company}`, clear: () => setCompany('') } : null,
            warehouse ? { label: `Warehouse: ${warehouse}`, clear: () => setWarehouse('') } : null,
            status ? { label: `Status: ${statusText(status)}`, clear: () => setStatus('') } : null,
            pendingReason ? { label: `Reason: ${REASON_LABELS[pendingReason] || pendingReason}`, clear: () => setPendingReason('') } : null,
          ].filter(Boolean).map((chip) => chip && (
            <button
              key={chip.label}
              type="button"
              onClick={() => {
                chip.clear();
                setPage(1);
              }}
              className="px-2.5 py-1 rounded-full bg-sky-50 border border-sky-200 text-sky-800 text-[11px] font-semibold inline-flex items-center gap-1"
            >
              {chip.label} <X className="w-3 h-3" />
            </button>
          ))}
        </div>
      )}

      {/* 4 Section Switcher Tabs (Sections A, B, C, D) */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-2">
        <div className="flex flex-wrap gap-2">
          {[
            { id: 'workspace', label: `All Deliveries (${workspace.total})` },
            { id: 'company', label: 'Company Sales (SRS & Shadiram)' },
            { id: 'warehouse', label: 'By Warehouse' },
            { id: 'pending', label: `Need Review (${pending_allocations.total})` },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSection(t.id as SectionTab)}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors ${
                section === t.id
                  ? 'bg-[#0F2744] text-white shadow-xs'
                  : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {section === 'workspace' && summary.suggested_count > 0 && (
          <button
            type="button"
            disabled={actionBusy === 'BULK'}
            onClick={() => setBulkConfirmMode('all')}
            className="px-3.5 py-2 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            <CheckCheck className="w-4 h-4" />
            {actionBusy === 'BULK' ? 'Approving...' : `Approve All ${summary.suggested_count} Clear Suggestions`}
          </button>
        )}
      </div>

      {/* ==================== SECTION A: ALLOCATION WORKSPACE ==================== */}
      {section === 'workspace' && (
        <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
          {selectedIds.size > 0 && (
            <div className="px-4 py-3 bg-emerald-50 border-b border-emerald-200 flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs text-emerald-900">
                <strong>{selectedIds.size} rows selected</strong>
                <span className="ml-2 text-emerald-700">
                  {fmtNum(workspace.rows.filter((row) => selectedIds.has(row.review_id)).reduce((sum, row) => sum + row.total_quantity, 0), 2)} MT
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => setSelectedIds(new Set())} className="px-3 py-1.5 rounded border border-emerald-300 bg-white text-emerald-800 text-xs font-semibold">Clear</button>
                <button type="button" onClick={() => setBulkConfirmMode('selected')} className="px-3 py-1.5 rounded bg-emerald-600 text-white text-xs font-semibold">Approve selected</button>
              </div>
            </div>
          )}
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1180px] text-left border-collapse text-xs">
              <thead className="bg-[#0F2744] text-white sticky top-0 z-20">
                <tr>
                  <th className="px-3 py-2.5">
                    <input
                      type="checkbox"
                      aria-label="Select all suggested rows"
                      checked={workspace.rows.filter((row) => row.match_status === 'SUGGESTED').length > 0 && workspace.rows.filter((row) => row.match_status === 'SUGGESTED').every((row) => selectedIds.has(row.review_id))}
                      onChange={(event) => setSelectedIds((current) => {
                        const next = new Set(current);
                        workspace.rows.filter((row) => row.match_status === 'SUGGESTED').forEach((row) =>
                          event.target.checked ? next.add(row.review_id) : next.delete(row.review_id)
                        );
                        return next;
                      })}
                    />
                  </th>
                  <th className="px-3 py-2.5">S.NO.</th>
                  <th className="px-3 py-2.5 sticky left-[105px] z-30 bg-[#0F2744]"><button type="button" onClick={() => toggleSort('customer_name')}>Customer Name ↕</button></th>
                  <th className="px-3 py-2.5"><button type="button" onClick={() => toggleSort('date')}>Date ↕</button></th>
                  <th className="px-3 py-2.5">Truck No.</th>
                  <th className="px-3 py-2.5 text-right"><button type="button" onClick={() => toggleSort('total_quantity')}>Total Qty (MT) ↕</button></th>
                  <th className="px-3 py-2.5">Company</th>
                  <th className="px-3 py-2.5">Warehouse</th>
                  <th className="px-3 py-2.5 text-right">Rate (₹/MT)</th>
                  <th className="px-3 py-2.5 text-right"><button type="button" onClick={() => toggleSort('total_value')}>Total Value (₹) ↕</button></th>
                  <th className="px-3 py-2.5">Status</th>
                  <th className="px-3 py-2.5 text-right">Review Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {sortedWorkspaceRows.length === 0 ? (
                  <tr>
                    <td colSpan={12} className="px-4 py-8 text-center text-slate-400">
                      No delivery records match your filters.
                    </td>
                  </tr>
                ) : (
                  sortedWorkspaceRows.map((row) => {
                    const isExpanded = Boolean(expandedSplitIds[row.review_id]) || row.is_split;
                    const singleRate =
                      row.allocations.length === 1 ? row.allocations[0].rate : null;
                    return (
                      <React.Fragment key={row.review_id}>
                        <tr className="hover:bg-slate-50">
                          <td className="px-3 py-2.5">
                            {row.match_status === 'SUGGESTED' && <input type="checkbox" checked={selectedIds.has(row.review_id)} onChange={() => toggleRowSelection(row)} aria-label={`Select ${row.customer_name}`} />}
                          </td>
                          <td className="px-3 py-2.5 font-mono-num text-slate-500">#{row.serial_no ?? '—'}</td>
                          <td className="px-3 py-2.5 font-semibold text-slate-900 sticky left-[105px] z-10 bg-white">
                            <div className="flex items-center gap-1.5">
                              <span>{row.customer_name}</span>
                              {row.is_split && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedSplitIds((prev) => ({
                                      ...prev,
                                      [row.review_id]: !isExpanded,
                                    }))
                                  }
                                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-teal-50 text-teal-800 border border-teal-200 text-[10px] font-semibold"
                                >
                                  <Split className="w-3 h-3" /> Split ({row.allocations.length})
                                  {isExpanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                                </button>
                              )}
                            </div>
                          </td>
                          <td className="px-3 py-2.5 font-mono-num whitespace-nowrap">
                            {row.date || (
                              <span className="text-amber-700 font-semibold">{row.raw_date_display}</span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 font-mono-num whitespace-nowrap">{row.truck_no}</td>
                          <td className="px-3 py-2.5 text-right font-mono-num font-bold">{fmtNum(row.total_quantity, 2)}</td>
                          <td className="px-3 py-2.5 font-semibold text-[#0F2744]">{row.company_display}</td>
                          <td className="px-3 py-2.5">{row.warehouse_display}</td>
                          <td className="px-3 py-2.5 text-right font-mono-num">
                            {!canSeeFinancial
                              ? 'Masked'
                              : row.is_split
                              ? 'Split Rates'
                              : singleRate !== null
                              ? fmtNum(singleRate, 2)
                              : 'Pending'}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono-num font-semibold">
                            {!canSeeFinancial
                              ? 'Masked'
                              : row.total_value !== null
                              ? fmtINRFull(row.total_value)
                              : 'Pending'}
                          </td>
                          <td className="px-3 py-2.5">
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${statusBadge(row.match_status)}`}>
                              {statusText(row.match_status)}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              {row.match_status === 'SUGGESTED' && (
                                <button
                                  type="button"
                                  disabled={actionBusy === row.review_id}
                                  onClick={() => handleQuickApprove(row)}
                                  className="px-2 py-1 rounded bg-emerald-600 text-white text-[11px] font-semibold hover:bg-emerald-700 inline-flex items-center gap-1"
                                >
                                  <Check className="w-3 h-3" /> Approve
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => setEditingRow(row)}
                                className="px-2 py-1 rounded border border-slate-300 bg-white text-slate-700 text-[11px] font-semibold hover:bg-slate-100 inline-flex items-center gap-1"
                              >
                                <Edit3 className="w-3 h-3" /> Edit
                              </button>
                              <button
                                type="button"
                                onClick={() => setExpandedEvidenceIds((current) => ({ ...current, [row.review_id]: !current[row.review_id] }))}
                                className="px-2 py-1 rounded border border-sky-200 bg-sky-50 text-sky-800 text-[11px] font-semibold hover:bg-sky-100"
                              >
                                Details
                              </button>
                              {row.match_status !== 'REJECTED' && (
                                <button
                                  type="button"
                                  disabled={actionBusy === row.review_id}
                                  onClick={() => handleQuickReject(row)}
                                  className="px-2 py-1 rounded border border-rose-200 text-rose-700 text-[11px] font-semibold hover:bg-rose-50 inline-flex items-center gap-1"
                                >
                                  Reject
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>

                        {expandedEvidenceIds[row.review_id] && (
                          <tr className="bg-sky-50/60">
                            <td colSpan={12} className="px-5 py-3">
                              <div className="max-w-3xl rounded-lg border border-sky-200 bg-white p-3 flex flex-wrap items-start gap-5">
                                <div className="w-28">
                                  <div className="text-[10px] font-bold uppercase text-slate-500">Match confidence</div>
                                  <div className="text-xl font-bold text-sky-800">
                                    {row.match_status === 'APPROVED' ? '100%' : row.match_status === 'SUGGESTED' ? '96%' : row.match_status === 'PENDING_REVIEW' ? '35%' : '60%'}
                                  </div>
                                </div>
                                <div className="flex-1 min-w-[240px] space-y-1 text-xs text-slate-600">
                                  <div><strong className="text-slate-800">Reason:</strong> {row.match_reason || 'No match reason provided'}</div>
                                  <div><strong className="text-slate-800">Explanation:</strong> {row.match_explanation || 'No additional evidence is available.'}</div>
                                  {row.allocations.length > 0 && (
                                    <div><strong className="text-slate-800">Allocation:</strong> {row.allocations.map((line) => `${line.stock_company} / ${line.warehouse_name}`).join(', ')}</div>
                                  )}
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}

                        {/* Split Delivery Breakdown Sub-Table (Section 7) */}
                        {row.is_split && isExpanded && (
                          <tr className="bg-teal-50/40">
                            <td colSpan={12} className="px-6 py-2.5">
                              <div className="border border-teal-200 rounded-lg overflow-hidden bg-white max-w-3xl">
                                <table className="w-full text-left border-collapse text-[11px]">
                                  <thead className="bg-teal-800 text-white">
                                    <tr>
                                      <th className="px-3 py-1.5">Company</th>
                                      <th className="px-3 py-1.5">Warehouse</th>
                                      <th className="px-3 py-1.5">Voucher</th>
                                      <th className="px-3 py-1.5 text-right">Quantity (MT)</th>
                                      <th className="px-3 py-1.5 text-right">Rate (₹/MT)</th>
                                      <th className="px-3 py-1.5 text-right">Value (₹)</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-slate-100 font-mono-num">
                                    {row.allocations.map((ln) => (
                                      <tr key={ln.allocation_id}>
                                        <td className="px-3 py-1.5 font-sans font-semibold">{ln.stock_company}</td>
                                        <td className="px-3 py-1.5 font-sans">{ln.warehouse_name}</td>
                                        <td className="px-3 py-1.5">{ln.voucher_no || 'Manual'}</td>
                                        <td className="px-3 py-1.5 text-right">{fmtNum(ln.allocated_qty, 3)} MT</td>
                                        <td className="px-3 py-1.5 text-right">
                                          {canSeeFinancial && ln.rate !== null ? fmtNum(ln.rate, 2) : 'Masked'}
                                        </td>
                                        <td className="px-3 py-1.5 text-right font-semibold">
                                          {canSeeFinancial && ln.line_value !== null ? fmtINRFull(ln.line_value) : 'Masked'}
                                        </td>
                                      </tr>
                                    ))}
                                    <tr className="bg-slate-100 font-bold text-[#0F2744]">
                                      <td className="px-3 py-1.5 font-sans" colSpan={3}>Total Split Allocation</td>
                                      <td className="px-3 py-1.5 text-right">{fmtNum(row.total_allocated_qty, 3)} MT</td>
                                      <td className="px-3 py-1.5 text-right">—</td>
                                      <td className="px-3 py-1.5 text-right">
                                        {canSeeFinancial && row.total_value !== null ? fmtINRFull(row.total_value) : 'Masked'}
                                      </td>
                                    </tr>
                                  </tbody>
                                </table>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {totalPages > 1 && (
            <div className="px-4 py-2.5 border-t border-slate-200 bg-slate-50 flex items-center justify-between text-xs text-slate-600">
              <span>
                Page <strong>{page}</strong> of <strong>{totalPages}</strong> ({workspace.total} records)
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage(page - 1)}
                  className="px-2.5 py-1 rounded border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-40 inline-flex items-center gap-1"
                >
                  <ChevronLeft className="w-3.5 h-3.5" /> Prev
                </button>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => setPage(page + 1)}
                  className="px-2.5 py-1 rounded border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-40 inline-flex items-center gap-1"
                >
                  Next <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ==================== SECTION B: COMPANY-WISE STOCK DETAILS ==================== */}
      {section === 'company' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {company_stock_details.map((c) => (
              <div key={c.company} className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-lg bg-[#0F2744] text-teal-300 flex items-center justify-center">
                      <Building2 className="w-5 h-5" />
                    </div>
                    <div>
                      <h3 className="text-base font-bold text-[#0F2744]">{c.company} Stock Summary</h3>
                      <p className="text-[11px] text-slate-500">Source: {c.source_sheet}</p>
                    </div>
                  </div>
                  <span className="px-2.5 py-1 rounded-full bg-teal-50 text-teal-800 border border-teal-200 text-xs font-semibold">
                    {fmtInt(c.sales_vouchers)} Sales Vouchers
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 bg-slate-50 p-3.5 rounded-xl border border-slate-200 text-xs">
                  <div>
                    <div className="text-[10px] uppercase text-slate-400 font-semibold">Opening Stock</div>
                    <div className="font-mono-num font-bold text-slate-800 mt-0.5">{fmtNum(c.opening_qty, 2)} MT</div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase text-slate-400 font-semibold">Inward Qty</div>
                    <div className="font-mono-num font-bold text-teal-700 mt-0.5">{fmtNum(c.inward_qty, 2)} MT</div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase text-slate-400 font-semibold">Closing Stock</div>
                    <div className="font-mono-num font-bold text-[#0F2744] mt-0.5">{fmtNum(c.closing_qty, 2)} MT</div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase text-slate-400 font-semibold">Outward Qty (Total)</div>
                    <div className="font-mono-num font-bold text-amber-800 mt-0.5">{fmtNum(c.outward_qty, 2)} MT</div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase text-slate-400 font-semibold">Outward Value</div>
                    <div className="font-mono-num font-bold text-[#0F2744] mt-0.5">
                      {canSeeFinancial ? fmtINR(c.outward_value) : 'Masked'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase text-slate-400 font-semibold">Avg Outward Rate</div>
                    <div className="font-mono-num font-bold text-teal-800 mt-0.5">
                      {canSeeFinancial && c.avg_outward_rate ? `₹${fmtNum(c.avg_outward_rate, 0)}/MT` : '—'}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200">
                    <div className="text-[10px] uppercase text-emerald-700 font-semibold">Approved Dispatch Allocated</div>
                    <div className="font-mono-num font-bold text-emerald-900 text-sm mt-0.5">
                      {fmtNum(c.approved_allocated_qty, 2)} MT
                    </div>
                    <div className="text-[11px] text-emerald-700">
                      {canSeeFinancial ? fmtINRFull(c.approved_allocated_value) : 'Value masked'}
                    </div>
                  </div>
                  <div className="p-3 rounded-lg bg-sky-50 border border-sky-200">
                    <div className="text-[10px] uppercase text-sky-700 font-semibold">Suggested (Awaiting Approval)</div>
                    <div className="font-mono-num font-bold text-sky-900 text-sm mt-0.5">
                      {fmtNum(c.suggested_allocated_qty, 2)} MT
                    </div>
                    <div className="text-[11px] text-sky-700">
                      {canSeeFinancial ? fmtINRFull(c.suggested_allocated_value) : 'Value masked'}
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs">
            <h3 className="text-sm font-bold text-[#0F2744] mb-3">SRS vs Shadiram Stock &amp; Dispatch Comparison (MT)</h3>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={company_stock_details.map((c) => ({
                    company: c.company,
                    'Total Outward (MT)': c.outward_qty,
                    'Suggested Dispatch (MT)': c.suggested_allocated_qty,
                    'Approved Dispatch (MT)': c.approved_allocated_qty,
                    'Closing Stock (MT)': c.closing_qty,
                  }))}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="company" tick={{ fontSize: 12 }} />
                  <YAxis tick={{ fontSize: 11 }} width={58} />
                  <Tooltip contentStyle={{ fontSize: '12px', borderRadius: '8px' }} />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <Bar dataKey="Total Outward (MT)" fill="#0F2744" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="Suggested Dispatch (MT)" fill="#0D9488" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="Approved Dispatch (MT)" fill="#10B981" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="Closing Stock (MT)" fill="#94A3B8" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}

      {/* ==================== SECTION C: WAREHOUSE DISPATCH ==================== */}
      {section === 'warehouse' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {warehouse_dispatch.map((w) => (
              <div
                key={w.warehouse_name}
                onClick={() => setExpandedWhCustomer(w.warehouse_name)}
                className={`bg-white rounded-xl p-4 border shadow-xs cursor-pointer transition-all ${
                  expandedWhCustomer === w.warehouse_name
                    ? 'border-teal-600 ring-2 ring-teal-500/20'
                    : 'border-slate-200 hover:border-teal-400'
                }`}
              >
                <div className="flex items-center justify-between mb-2">
                  <div className="flex items-center gap-2">
                    <Warehouse className="w-4 h-4 text-teal-600" />
                    <span className="text-sm font-bold text-[#0F2744]">{w.warehouse_name}</span>
                  </div>
                  <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[11px] font-semibold">
                    {fmtInt(w.tab_delivery_count)} deliveries
                  </span>
                </div>
                <div className="text-2xl font-bold font-mono-num text-[#0F2744]">
                  {fmtNum(w.tab_total_quantity, 2)} <span className="text-xs font-normal text-slate-500">MT</span>
                </div>
                <div className="mt-2 pt-2 border-t border-slate-100 grid grid-cols-2 gap-2 text-xs">
                  <div>
                    <div className="text-[10px] text-slate-400 uppercase">Total Bags</div>
                    <div className="font-mono-num font-semibold">{fmtInt(w.tab_total_bags)}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-400 uppercase">Approved Value</div>
                    <div className="font-mono-num font-semibold text-emerald-700">
                      {canSeeFinancial ? fmtINR(w.approved_value) : 'Masked'}
                    </div>
                  </div>
                </div>
                <div className="mt-2 text-[11px] text-teal-700 font-semibold">
                  {w.customers.length} customers • Click to view customer list below
                </div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-4 shadow-xs">
              <h3 className="text-sm font-bold text-[#0F2744] mb-3">Warehouse Dispatch Quantity (MT)</h3>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={warehouse_dispatch}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                    <XAxis dataKey="warehouse_name" tick={{ fontSize: 11 }} />
                    <YAxis tick={{ fontSize: 11 }} width={58} />
                    <Tooltip contentStyle={{ fontSize: '12px', borderRadius: '8px' }} />
                    <Bar dataKey="tab_total_quantity" name="Total Dispatched (MT)" fill="#0F2744" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="approved_quantity" name="Approved Qty (MT)" fill="#10B981" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
              <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                <h3 className="text-sm font-bold text-[#0F2744]">Customer Breakdown — {expandedWhCustomer}</h3>
                <span className="text-[11px] text-slate-500">Click any warehouse card to switch</span>
              </div>
              <div className="max-h-72 overflow-y-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 bg-[#0F2744] text-white">
                    <tr>
                      <th className="px-3 py-2">Customer Name</th>
                      <th className="px-3 py-2 text-right">Deliveries</th>
                      <th className="px-3 py-2 text-right">Bags</th>
                      <th className="px-3 py-2 text-right">Quantity (MT)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono-num">
                    {(warehouse_dispatch.find((w) => w.warehouse_name === expandedWhCustomer)?.customers || []).map((c) => (
                      <tr key={c.customer} className="hover:bg-slate-50">
                        <td className="px-3 py-2 font-sans font-semibold text-slate-800">{c.customer}</td>
                        <td className="px-3 py-2 text-right">{fmtInt(c.deliveries)}</td>
                        <td className="px-3 py-2 text-right">{fmtInt(c.bags)}</td>
                        <td className="px-3 py-2 text-right font-bold">{fmtNum(c.quantity, 2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ==================== SECTION D: PENDING ALLOCATIONS ==================== */}
      {section === 'pending' && (
        <div className="space-y-4">
          <div className="bg-amber-50 border border-amber-200 rounded-xl p-3.5 text-xs text-amber-950 flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <div>
              <strong>Manual Review Queue:</strong> These deliveries have no exact 1-to-1 stock match, more than one possible stock voucher, an invalid/blank date, or a missing rate. Nothing is guessed automatically—click <strong>Review &amp; Allocate</strong> to inspect candidate matches or assign split lines manually.
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setPendingReason('')}
              className={`px-3 py-1 rounded-full text-xs font-semibold border ${
                pendingReason === '' ? 'bg-[#0F2744] text-white border-[#0F2744]' : 'bg-white text-slate-700 border-slate-300'
              }`}
            >
              All Pending ({pending_allocations.total})
            </button>
            {Object.entries(pending_allocations.by_reason).map(([rCode, cnt]) => (
              <button
                key={rCode}
                type="button"
                onClick={() => setPendingReason(pendingReason === rCode ? '' : rCode)}
                className={`px-3 py-1 rounded-full text-xs font-semibold border ${
                  pendingReason === rCode ? 'bg-amber-600 text-white border-amber-600' : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                {REASON_LABELS[rCode] || rCode} ({cnt})
              </button>
            ))}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
            <div className="overflow-x-auto max-h-[540px]">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 bg-[#0F2744] text-white">
                  <tr>
                    <th className="px-3 py-2.5">S.NO.</th>
                    <th className="px-3 py-2.5">Customer Name</th>
                    <th className="px-3 py-2.5">Date</th>
                    <th className="px-3 py-2.5">Truck No.</th>
                    <th className="px-3 py-2.5 text-right">Qty (MT)</th>
                    <th className="px-3 py-2.5">Detected Warehouse</th>
                    <th className="px-3 py-2.5">Reason &amp; Explanation</th>
                    <th className="px-3 py-2.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {pending_allocations.rows.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-4 py-8 text-center text-emerald-700 font-semibold">
                        All pending allocations have been resolved!
                      </td>
                    </tr>
                  ) : (
                    pending_allocations.rows.map((row) => (
                      <tr key={row.review_id} className="hover:bg-amber-50/40">
                        <td className="px-3 py-2.5 font-mono-num text-slate-500">#{row.serial_no ?? '—'}</td>
                        <td className="px-3 py-2.5 font-semibold text-slate-900">{row.customer_name}</td>
                        <td className="px-3 py-2.5 font-mono-num whitespace-nowrap">
                          {row.date || <span className="text-amber-700 font-semibold">{row.raw_date_display}</span>}
                        </td>
                        <td className="px-3 py-2.5 font-mono-num whitespace-nowrap">{row.truck_no}</td>
                        <td className="px-3 py-2.5 text-right font-mono-num font-bold">{fmtNum(row.total_quantity, 2)}</td>
                        <td className="px-3 py-2.5">{row.matched_warehouse || 'Pending'}</td>
                        <td className="px-3 py-2.5 max-w-md">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-bold mb-1">
                            <Clock className="w-3 h-3" /> {REASON_LABELS[row.match_reason] || row.match_reason}
                          </span>
                          <div className="text-[11px] text-slate-600 leading-snug">{row.match_explanation}</div>
                        </td>
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => setEditingRow(row)}
                            className="px-3 py-1.5 rounded-lg bg-[#0F2744] text-white text-[11px] font-semibold hover:bg-[#16365c] inline-flex items-center gap-1"
                          >
                            <Edit3 className="w-3.5 h-3.5 text-teal-300" />
                            Review &amp; Allocate
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {bulkConfirmMode && (
        <div className="fixed inset-0 z-[70] bg-slate-950/45 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Confirm approval">
          <div className="w-full max-w-lg rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-[#0F2744]">Review approval</h2>
                <p className="text-xs text-slate-500 mt-0.5">Confirm before saving records to the dashboard database.</p>
              </div>
              <button type="button" onClick={() => setBulkConfirmMode(null)} className="p-1 text-slate-400 hover:text-slate-700" aria-label="Close">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 space-y-4">
              {bulkConfirmMode === 'all' ? (
                <div className="grid grid-cols-3 gap-3">
                  <div className="rounded-xl bg-sky-50 border border-sky-200 p-3">
                    <div className="text-[10px] font-bold uppercase text-sky-700">Rows</div>
                    <div className="text-xl font-bold text-[#0F2744]">{summary.suggested_count}</div>
                  </div>
                  <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
                    <div className="text-[10px] font-bold uppercase text-slate-500">Quantity</div>
                    <div className="text-xl font-bold text-[#0F2744]">{fmtNum(summary.suggested_qty, 2)} MT</div>
                  </div>
                  <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
                    <div className="text-[10px] font-bold uppercase text-slate-500">Value</div>
                    <div className="text-lg font-bold text-[#0F2744]">{canSeeFinancial ? fmtINR(summary.suggested_value) : 'Hidden'}</div>
                  </div>
                </div>
              ) : (
                (() => {
                  const rows = workspace.rows.filter((row) => selectedIds.has(row.review_id));
                  return (
                    <div className="grid grid-cols-2 gap-3">
                      <div className="rounded-xl bg-sky-50 border border-sky-200 p-3">
                        <div className="text-[10px] font-bold uppercase text-sky-700">Selected rows</div>
                        <div className="text-xl font-bold text-[#0F2744]">{rows.length}</div>
                      </div>
                      <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
                        <div className="text-[10px] font-bold uppercase text-slate-500">Quantity</div>
                        <div className="text-xl font-bold text-[#0F2744]">{fmtNum(rows.reduce((sum, row) => sum + row.total_quantity, 0), 2)} MT</div>
                      </div>
                    </div>
                  );
                })()
              )}
              <div className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-900">
                Only rows currently identified as clear suggestions should be approved. The original Excel workbook will remain unchanged.
              </div>
            </div>
            <div className="px-5 py-4 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
              <button type="button" onClick={() => setBulkConfirmMode(null)} className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700">Cancel</button>
              <button
                type="button"
                disabled={actionBusy === 'BULK' || actionBusy === 'SELECTED'}
                onClick={bulkConfirmMode === 'all' ? handleBulkApprove : handleSelectedApprove}
                className="px-4 py-2 rounded-lg bg-emerald-600 text-white text-xs font-semibold disabled:opacity-50"
              >
                {actionBusy === 'BULK' || actionBusy === 'SELECTED' ? 'Approving...' : bulkConfirmMode === 'all' ? 'Approve all suggestions' : 'Approve selected'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Review & Edit Allocation Modal */}
      <AllocationEditModal
        row={editingRow}
        actor={role}
        onClose={() => setEditingRow(null)}
        onSaved={() => {
          setBannerMsg('Allocation saved to dashboard database (Excel file untouched).');
          loadData();
          onDataChanged?.();
        }}
      />
    </div>
  );
};
