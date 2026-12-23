import React, { useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Building2, CheckCircle2, Plus, Ship, Truck } from 'lucide-react';
import { bulkApproveSalesDispatch } from '../api/client';
import type {
  DashboardFilters,
  DashboardOverview,
  PageId,
  SalesDispatchOverview,
  UserRole,
} from '../types/dashboard';
import { fmtINR, fmtInt, fmtNum } from '../components/Formatters';

interface HomeSummaryProps {
  data: DashboardOverview;
  salesDispatch: SalesDispatchOverview | null;
  filters: DashboardFilters;
  role: UserRole;
  onUpdateFilters: (next: DashboardFilters) => void;
  onOpenArrivalsOrStock: (tab: 'arrivals' | 'stock') => void;
  onNavigate: (page: PageId) => void;
  onOpenSalesPending: (reason?: string) => void;
  onOpenQuickAdd?: (kind: 'arrival' | 'stock' | 'delivery') => void;
  onRefreshSalesDispatch: () => Promise<void>;
}

const MONTH_LABELS: Record<string, string> = {
  '01': 'Jan',
  '02': 'Feb',
  '03': 'Mar',
  '04': 'Apr',
  '05': 'May',
  '06': 'Jun',
  '07': 'Jul',
  '08': 'Aug',
  '09': 'Sep',
  '10': 'Oct',
  '11': 'Nov',
  '12': 'Dec',
};

function formatMonthLabel(ym: string | undefined): string {
  if (!ym) return '';
  const parts = ym.split('-');
  if (parts.length === 2) {
    return MONTH_LABELS[parts[1]] || ym;
  }
  return ym;
}

export const HomeSummary: React.FC<HomeSummaryProps> = ({
  data,
  salesDispatch,
  filters,
  role,
  onUpdateFilters,
  onOpenArrivalsOrStock,
  onNavigate,
  onOpenSalesPending,
  onOpenQuickAdd,
  onRefreshSalesDispatch,
}) => {
  const [approving, setApproving] = useState(false);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [addMenuOpen, setAddMenuOpen] = useState(false);

  const canSeeFinancial = role !== 'Operations';
  const kpiMap = Object.fromEntries(data.kpis.map((k) => [k.key, k]));
  const totalDispatched = kpiMap.total_delivery_net_weight?.value ?? 0;
  const totalBags = kpiMap.total_bags?.value ?? 0;
  const deliveryCount = kpiMap.delivery_count?.value ?? 0;

  const arr = data.arrival_reconciliation;
  const registers = data.stock_summary.registers;
  const closingStockQty = registers.reduce(
    (s, r) => s + (r.recomputed_closing_qty ?? r.reported_closing_qty ?? 0),
    0
  );
  const closingStockVal = registers.reduce(
    (s, r) => s + (r.reported_closing_value_inr || 0) + (r.manual_net_value_inr || 0),
    0
  );
  const pendingDraftsCount = data.pending_drafts_count ?? 0;

  const sdSum = salesDispatch?.summary;
  const totalSalesVal = (sdSum?.approved_value || 0) + (sdSum?.suggested_value || 0);
  const matchedCount = (sdSum?.approved_count || 0) + (sdSum?.suggested_count || 0);
  const pendingCount = sdSum?.pending_count ?? 0;
  const suggestedCount = sdSum?.suggested_count ?? 0;
  const dateTypoCount = salesDispatch?.pending_allocations.by_reason?.INVALID_OR_MISSING_DATE ?? 0;
  const nonDatePendingCount = Math.max(0, pendingCount - dateTypoCount);

  const monthlyData = data.delivery_trends.monthly.map((m) => ({
    month: formatMonthLabel(m.month),
    net_weight: m.net_weight,
    delivery_count: m.delivery_count,
  }));

  const whList = data.warehouse_performance.breakdown;
  const whSumWt = whList.reduce((s, w) => s + w.net_weight, 0) || 1;
  const top5Customers = data.top_customers.slice(0, 5);

  const handleApproveAll = async () => {
    if (!salesDispatch || suggestedCount === 0) return;
    setApproving(true);
    setActionMessage(null);
    try {
      const res = await bulkApproveSalesDispatch(salesDispatch.file_id, role);
      setActionMessage(`Approved ${res.approved_count} verified deliveries and saved to database.`);
      await onRefreshSalesDispatch();
    } finally {
      setApproving(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Clean Page Title + Quick Add Entry Menu */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#0F2744]">Business Summary</h1>
          <div className="flex items-center gap-2 mt-0.5 text-xs text-emerald-700 font-medium">
            <span className="w-2 h-2 rounded-full bg-emerald-500 inline-block" />
            <span>MV DARYA SATYA &bull; Live Totals</span>
          </div>
        </div>

        {onOpenQuickAdd && role !== 'Management' && (
          <div className="relative no-print">
            <button
              type="button"
              onClick={() => setAddMenuOpen((v) => !v)}
              className="h-9 px-4 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-sm"
            >
              <Plus className="w-4 h-4" />
              <span>Add Entry</span>
            </button>
            {addMenuOpen && (
              <div
                className="absolute right-0 mt-1.5 w-60 bg-white rounded-xl shadow-xl border border-slate-200 py-1.5 z-40 text-xs"
                onMouseLeave={() => setAddMenuOpen(false)}
              >
                <button
                  type="button"
                  onClick={() => {
                    setAddMenuOpen(false);
                    onOpenQuickAdd('arrival');
                  }}
                  className="w-full text-left flex items-start gap-2.5 px-3.5 py-2.5 hover:bg-slate-50"
                >
                  <Ship className="w-4 h-4 text-teal-600 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-semibold text-[#0F2744]">Cargo Arrival</div>
                    <div className="text-[11px] text-slate-500">Ship or Godown received</div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAddMenuOpen(false);
                    onOpenQuickAdd('stock');
                  }}
                  className="w-full text-left flex items-start gap-2.5 px-3.5 py-2.5 hover:bg-slate-50"
                >
                  <Building2 className="w-4 h-4 text-teal-600 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-semibold text-[#0F2744]">Stock In / Out</div>
                    <div className="text-[11px] text-slate-500">SRS or Shadiram stock</div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAddMenuOpen(false);
                    onOpenQuickAdd('delivery');
                  }}
                  className="w-full text-left flex items-start gap-2.5 px-3.5 py-2.5 hover:bg-slate-50"
                >
                  <Truck className="w-4 h-4 text-teal-600 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-semibold text-[#0F2744]">Truck Delivery</div>
                    <div className="text-[11px] text-slate-500">Customer dispatch</div>
                  </div>
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Feedback Banner if Approve All clicked or Drafts Waiting */}
      {actionMessage && (
        <div className="px-4 py-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-medium flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>{actionMessage}</span>
        </div>
      )}
      {pendingDraftsCount > 0 && (
        <div className="px-4 py-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-950 text-xs font-medium flex flex-wrap items-center justify-between gap-2">
          <span>
            <strong>{pendingDraftsCount} Draft data-entry / edit</strong> submitted by Operations is waiting for review before updating Home totals.
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onOpenArrivalsOrStock('stock')}
              className="px-2.5 py-1 rounded-md bg-white border border-amber-300 text-amber-950 font-semibold hover:bg-amber-100"
            >
              Review Arrivals &amp; Stock
            </button>
            <button
              type="button"
              onClick={() => onNavigate('deliveries_buyers')}
              className="px-2.5 py-1 rounded-md bg-white border border-amber-300 text-amber-950 font-semibold hover:bg-amber-100"
            >
              Review Deliveries
            </button>
          </div>
        </div>
      )}

      {/* Row 1 — 4 Calm Spacious KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <button
          type="button"
          onClick={() => onOpenArrivalsOrStock('arrivals')}
          className="text-left bg-white border border-slate-200 rounded-xl p-5 shadow-xs hover:shadow-md hover:border-teal-300 transition-all"
        >
          <div className="text-xs font-medium text-slate-500">Cargo Received</div>
          <div className="text-2xl font-bold font-mono-num text-[#0F2744] mt-1.5">
            {fmtNum(arr.total_godown_mt, 0)} MT
          </div>
          <div className="text-xs text-slate-500 mt-1.5">
            BL Target: {fmtNum(arr.bl_qty_mt, 0)} MT ({arr.arrival_vs_bl_mt !== null && arr.arrival_vs_bl_mt >= 0 ? '+' : ''}
            {fmtNum(arr.arrival_vs_bl_mt, 0)} MT)
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('deliveries_buyers')}
          className="text-left bg-white border border-slate-200 rounded-xl p-5 shadow-xs hover:shadow-md hover:border-teal-300 transition-all"
        >
          <div className="text-xs font-medium text-slate-500">Total Dispatched</div>
          <div className="text-2xl font-bold font-mono-num text-[#0F2744] mt-1.5">
            {fmtNum(totalDispatched, 0)} MT
          </div>
          <div className="text-xs text-slate-500 mt-1.5">
            {fmtInt(deliveryCount)} Truck Loads &bull; {fmtInt(totalBags)} Bags
          </div>
        </button>

        <button
          type="button"
          onClick={() => onOpenArrivalsOrStock('stock')}
          className="text-left bg-white border border-slate-200 rounded-xl p-5 shadow-xs hover:shadow-md hover:border-teal-300 transition-all"
        >
          <div className="text-xs font-medium text-slate-500">Stock Left</div>
          <div className="text-2xl font-bold font-mono-num text-[#0F2744] mt-1.5">
            {fmtNum(closingStockQty, 0)} MT
          </div>
          <div className="text-xs text-slate-500 mt-1.5">
            SRS &amp; Shadiram &bull; {canSeeFinancial ? fmtINR(closingStockVal) : 'Value masked'}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('sales_approvals')}
          className="text-left bg-white border border-slate-200 rounded-xl p-5 shadow-xs hover:shadow-md hover:border-teal-300 transition-all"
        >
          <div className="text-xs font-medium text-slate-500">Total Sales</div>
          <div className="text-2xl font-bold font-mono-num text-[#0F2744] mt-1.5">
            {canSeeFinancial ? (sdSum ? fmtINR(totalSalesVal) : '—') : 'Masked'}
          </div>
          <div className="text-xs text-slate-500 mt-1.5">
            {sdSum ? `${fmtInt(matchedCount)} Matched • ${fmtInt(pendingCount)} Need Review` : 'Loading sales...'}
          </div>
        </button>
      </div>

      {/* Row 2 — 2 Simple Readable Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Monthly Dispatches (MT) */}
        <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-5 shadow-xs">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-bold text-[#0F2744]">Monthly Dispatches (MT)</h2>
            {data.date_coverage.undated_rows > 0 && (
              <span className="text-[11px] text-slate-400">
                {fmtInt(data.date_coverage.dated_rows)} dated loads ({fmtInt(data.date_coverage.undated_rows)} undated excluded)
              </span>
            )}
          </div>
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={monthlyData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis dataKey="month" tick={{ fontSize: 12, fill: '#475569' }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 11, fill: '#64748B' }} axisLine={false} tickLine={false} width={52} />
                <Tooltip
                  formatter={(v: unknown) => [`${fmtNum(Number(v), 2)} MT`, 'Dispatched']}
                  contentStyle={{ fontSize: '12px', borderRadius: '8px', borderColor: '#CBD5E1' }}
                />
                <Bar dataKey="net_weight" fill="#0D9488" radius={[6, 6, 0, 0]} maxBarSize={64} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Stock by Warehouse (Horizontal Progress Bars) */}
        <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-5 shadow-xs flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-sm font-bold text-[#0F2744]">Dispatches by Warehouse</h2>
              <button
                type="button"
                onClick={() => onNavigate('deliveries_buyers')}
                className="text-xs font-semibold text-teal-700 hover:underline no-print"
              >
                View details -&gt;
              </button>
            </div>
            <div className="space-y-4">
              {whList.map((w) => {
                const pct = (w.net_weight / whSumWt) * 100;
                const pctLabel = pct < 1 && pct > 0 ? '<1%' : `${Math.round(pct)}%`;
                const isSelected = filters.warehouse === w.warehouse_id;
                return (
                  <button
                    key={w.warehouse_id}
                    type="button"
                    onClick={() =>
                      onUpdateFilters({
                        ...filters,
                        warehouse: isSelected ? undefined : w.warehouse_id,
                      })
                    }
                    className={`w-full text-left p-2 -mx-2 rounded-lg transition-colors ${
                      isSelected ? 'bg-teal-50 ring-1 ring-teal-500' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between text-xs mb-1.5">
                      <span className="font-semibold text-slate-800">{w.warehouse_id}</span>
                      <span className="font-mono-num text-slate-700 font-semibold">
                        {fmtNum(w.net_weight, 0)} MT ({pctLabel})
                      </span>
                    </div>
                    <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-teal-600 transition-all"
                        style={{ width: `${Math.max(pct > 0 ? 1.5 : 0, pct)}%` }}
                      />
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
          <div className="mt-4 pt-3 border-t border-slate-100 text-[11px] text-slate-400">
            Click any warehouse bar above to filter dashboard figures.
          </div>
        </div>
      </div>

      {/* Row 3 — Bottom 2 Clean Cards: Top 5 Customers & Action Needed */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Top 5 Customers */}
        <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-5 shadow-xs">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-bold text-[#0F2744]">Top 5 Customers</h2>
            <button
              type="button"
              onClick={() => onNavigate('deliveries_buyers')}
              className="text-xs font-semibold text-teal-700 hover:underline no-print"
            >
              All ({data.top_customers.length}) -&gt;
            </button>
          </div>
          <div className="divide-y divide-slate-100 text-xs">
            {top5Customers.map((c) => {
              const isSelected = filters.party === c.party;
              return (
                <button
                  key={c.party}
                  type="button"
                  onClick={() =>
                    onUpdateFilters({
                      ...filters,
                      party: isSelected ? undefined : c.party,
                    })
                  }
                  className={`w-full py-2.5 px-2 -mx-2 rounded-lg flex items-center justify-between gap-3 text-left transition-colors ${
                    isSelected ? 'bg-teal-50 font-semibold' : 'hover:bg-slate-50'
                  }`}
                >
                  <span className="font-medium text-slate-800 truncate">{c.party}</span>
                  <span className="flex items-center gap-5 shrink-0 font-mono-num">
                    <span className="font-semibold text-[#0F2744]">{fmtNum(c.net_weight, 0)} MT</span>
                    <span className="text-slate-500 w-10 text-right">{Math.round(c.share_pct)}%</span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Action Needed (Simple Checklist) */}
        <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-5 shadow-xs">
          <h2 className="text-sm font-bold text-[#0F2744] mb-3">Action Needed (Simple Checklist)</h2>
          <div className="space-y-2.5 text-xs">
            <div className="flex items-center justify-between gap-3 p-3 rounded-xl border border-slate-200 bg-slate-50/70">
              <div className="flex items-center gap-2.5">
                <span className="w-2.5 h-2.5 rounded-full bg-amber-400 shrink-0" />
                <span className="font-medium text-slate-800">
                  {fmtInt(nonDatePendingCount)} Deliveries Need Company / Rate Review
                </span>
              </div>
              <button
                type="button"
                onClick={() => onOpenSalesPending()}
                className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 font-semibold text-slate-700 shrink-0"
              >
                Review Now
              </button>
            </div>

            <div className="flex items-center justify-between gap-3 p-3 rounded-xl border border-slate-200 bg-slate-50/70">
              <div className="flex items-center gap-2.5">
                <span className="w-2.5 h-2.5 rounded-full bg-rose-500 shrink-0" />
                <span className="font-medium text-slate-800">
                  {fmtInt(dateTypoCount)} Deliveries Have Date Typos in Excel
                </span>
              </div>
              <button
                type="button"
                onClick={() => onOpenSalesPending('INVALID_OR_MISSING_DATE')}
                className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 font-semibold text-slate-700 shrink-0"
              >
                Fix Dates
              </button>
            </div>

            <div className="flex items-center justify-between gap-3 p-3 rounded-xl border border-slate-200 bg-slate-50/70">
              <div className="flex items-center gap-2.5">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 shrink-0" />
                <span className="font-medium text-slate-800">
                  {suggestedCount > 0
                    ? `${fmtInt(suggestedCount)} Verified Deliveries Ready to Approve`
                    : `${fmtInt(sdSum?.approved_count ?? 0)} Deliveries Approved & Saved`}
                </span>
              </div>
              {suggestedCount > 0 ? (
                <button
                  type="button"
                  disabled={approving}
                  onClick={handleApproveAll}
                  className="px-3 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-700 text-white font-semibold shrink-0 disabled:opacity-50"
                >
                  {approving ? 'Approving...' : 'Approve All'}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => onNavigate('sales_approvals')}
                  className="px-3 py-1.5 rounded-lg border border-emerald-300 bg-emerald-50 text-emerald-800 font-semibold shrink-0"
                >
                  View Approved
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
