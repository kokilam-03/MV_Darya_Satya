import React, { useMemo, useState } from 'react';
import {
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
} from 'recharts';
import {
  ArrowRight,
  ChevronDown,
  ChevronRight,
  Eye,
  Pencil,
  Truck,
  X,
} from 'lucide-react';
import type { ArrivalRow, DashboardOverview, WarehouseBreakdown } from '../types/dashboard';
import { EntrySourceBadge } from '../components/EntrySourceBadge';
import { fmtInt, fmtNum } from '../components/Formatters';

interface Props {
  data: DashboardOverview;
  onEditRow?: (row: ArrivalRow) => void;
  onViewWarehouseDeliveries?: (warehouseId: string) => void;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function formatIsoDay(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!m) return iso;
  const monthIdx = Number(m[2]) - 1;
  const mon = MONTHS[monthIdx] ?? m[2];
  return `${m[3]} ${mon} ${m[1]}`;
}

function formatDmyDay(dmy: string): string {
  const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(dmy.trim());
  if (!m) return dmy;
  const monthIdx = Number(m[2]) - 1;
  const mon = MONTHS[monthIdx] ?? m[2];
  return `${m[1]} ${mon} ${m[3]}`;
}

function formatPeriodLabel(row: ArrivalRow): string {
  if (row.period_start && row.period_end) {
    if (row.period_start === row.period_end) {
      return formatIsoDay(row.period_start);
    }
    const startParts = row.period_start.split('-');
    const endParts = row.period_end.split('-');
    if (startParts.length === 3 && endParts.length === 3 && startParts[0] === endParts[0] && startParts[1] === endParts[1]) {
      const mon = MONTHS[Number(startParts[1]) - 1] ?? startParts[1];
      return `${startParts[2]} – ${endParts[2]} ${mon} ${startParts[0]}`;
    }
    return `${formatIsoDay(row.period_start)} – ${formatIsoDay(row.period_end)}`;
  }
  const raw = (row.period_raw || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return formatIsoDay(raw);
  if (/^\d{2}-\d{2}-\d{4}$/.test(raw)) return formatDmyDay(raw);
  return raw || '—';
}

function parseBlSplitChips(note: string | null): Array<{ label: string; qty: number }> {
  if (!note) return [];
  const chips: Array<{ label: string; qty: number }> = [];
  const regex = /([A-Za-z][A-Za-z\s.&/-]*?)\s*-\s*([\d,.]+)\s*MT/gi;
  let match: RegExpExecArray | null = regex.exec(note);
  while (match !== null) {
    const rawName = match[1].trim();
    const qty = Number(match[2].replace(/,/g, ''));
    if (rawName && !Number.isNaN(qty)) {
      const lower = rawName.toLowerCase();
      const label = lower.includes('shadiram') ? 'Shadiram' : lower.includes('srs') ? 'SRS' : rawName;
      chips.push({ label, qty });
    }
    match = regex.exec(note);
  }
  return chips;
}

function formatWarehouseFriendly(wh: string): string {
  if (wh === 'NEW SRS 3') return 'New SRS - 3';
  if (wh === 'NEW SRS 1A') return 'New SRS - 1A';
  if (wh === 'OLD SRS 1A') return 'Old SRS - 1A';
  return wh;
}

function formatPct(num: number, denom: number | null): string {
  if (!denom || denom <= 0) return '';
  const pct = (num / denom) * 100;
  return `${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%`;
}

export const ArrivalReconciliation: React.FC<Props> = ({
  data,
  onEditRow,
  onViewWarehouseDeliveries,
}) => {
  const [showDetails, setShowDetails] = useState(false);
  const [detailRow, setDetailRow] = useState<ArrivalRow | null>(null);
  const arr = data.arrival_reconciliation;

  const blQty = arr.bl_qty_mt ?? 0;
  const blChips = useMemo(() => parseBlSplitChips(arr.bl_split_note), [arr.bl_split_note]);

  const breakdownByWarehouse = useMemo(() => {
    const map = new Map<string, WarehouseBreakdown>();
    for (const b of data.warehouse_performance?.breakdown ?? []) {
      map.set(b.warehouse_id, b);
    }
    return map;
  }, [data.warehouse_performance]);

  const godownVsBl = arr.arrival_vs_bl_mt ?? (arr.bl_qty_mt ? arr.total_godown_mt - arr.bl_qty_mt : null);

  const ownerColors = ['#0D9488', '#0F2744', '#0284C7', '#D97706'];
  const ownerSplitData =
    blChips.length > 0
      ? blChips.map((c, idx) => ({
          name: c.label,
          value: c.qty,
          pct: blQty > 0 ? Math.round((c.qty / blQty) * 1000) / 10 : 0,
          color: ownerColors[idx % ownerColors.length],
        }))
      : [{ name: 'Ship Total', value: blQty, pct: 100, color: '#0F2744' }];

  const totalsBagsTrucks = useMemo(() => {
    let bags = 0;
    let trucks = 0;
    for (const r of arr.rows) {
      const b = breakdownByWarehouse.get(r.warehouse_id);
      if (b) {
        bags += b.bags;
        trucks += b.delivery_count;
      }
    }
    return { bags, trucks };
  }, [arr.rows, breakdownByWarehouse]);

  const detailBreakdown = detailRow ? breakdownByWarehouse.get(detailRow.warehouse_id) : undefined;
  const detailRecVsDisp = detailRow ? detailRow.godown_qty - (detailRow.linked_delivery_qty ?? 0) : 0;
  const detailSharePct =
    detailRow && arr.total_godown_mt > 0 ? (detailRow.godown_qty / arr.total_godown_mt) * 100 : 0;

  return (
    <div className="space-y-4">
      {/* 3 Simple Summary Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs space-y-1.5">
          <div className="text-xs font-medium text-slate-500">Came Into Warehouses</div>
          <div className="text-2xl font-bold font-mono-num text-[#0F2744]">
            {fmtInt(arr.total_godown_mt)} MT
          </div>
          {godownVsBl !== null && (
            <div className={`text-xs font-semibold ${godownVsBl >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
              {godownVsBl >= 0 ? `+${fmtInt(godownVsBl)} MT extra vs Ship Bill` : `${fmtInt(godownVsBl)} MT vs Ship Bill`}
            </div>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs space-y-1.5">
          <div className="text-xs font-medium text-slate-500">Ship Bill Total</div>
          <div className="text-2xl font-bold font-mono-num text-[#0F2744]">
            {fmtInt(arr.bl_qty_mt)} MT
          </div>
          {blChips.length > 0 ? (
            <div className="text-xs text-slate-600">
              {blChips.map((c, idx) => (
                <span key={c.label}>
                  {idx > 0 ? ' • ' : ''}
                  {c.label}: <strong className="text-slate-800">{fmtInt(c.qty)} MT</strong>
                </span>
              ))}
            </div>
          ) : (
            <div className="text-xs text-slate-500">Total vessel manifest</div>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs space-y-1.5">
          <div className="text-xs font-medium text-slate-500">Surveyor Weight</div>
          <div className="text-2xl font-bold font-mono-num text-[#0F2744]">
            {fmtInt(arr.total_surveyor_mt)} MT
          </div>
          <div className="text-xs font-medium text-teal-700">Verified OK</div>
        </div>
      </div>

      {/* Simple 5-Column + Action Table */}
      <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
        <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-[#0F2744]">Warehouse Port Arrivals</h3>
            <p className="text-xs text-slate-500">
              Click any row for extra details (surveyor, bags &amp; trucks) or click Edit to update.
            </p>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="bg-[#0F2744] text-white">
              <tr>
                <th className="px-4 py-2.5">Warehouse</th>
                <th className="px-4 py-2.5">Dates</th>
                <th className="px-4 py-2.5 text-right">Came In (MT)</th>
                <th className="px-4 py-2.5 text-right">Sent Out (MT)</th>
                <th className="px-4 py-2.5 text-center">Status</th>
                <th className="px-4 py-2.5 text-center no-print">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {arr.rows.map((r) => {
                const recMinusDisp = r.godown_qty - (r.linked_delivery_qty ?? 0);
                const diffPct = r.godown_qty > 0 ? Math.abs(recMinusDisp / r.godown_qty) * 100 : 0;
                const allOk = Math.abs(recMinusDisp) < 5 || diffPct <= 0.5;

                return (
                  <tr
                    key={r.arrival_id}
                    onClick={() => setDetailRow(r)}
                    className="hover:bg-slate-50 cursor-pointer transition-colors"
                  >
                    <td className="px-4 py-3 font-bold text-[#0F2744] whitespace-nowrap">
                      {formatWarehouseFriendly(r.warehouse_id)}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <span className="text-slate-700">{formatPeriodLabel(r)}</span>
                      {r.entry_source && r.entry_source !== 'EXCEL_IMPORT' && (
                        <span className="ml-2">
                          <EntrySourceBadge entrySource={r.entry_source} approvalStatus={r.approval_status} />
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right font-mono-num font-bold text-slate-900 whitespace-nowrap">
                      {fmtInt(r.godown_qty)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono-num text-slate-700 whitespace-nowrap">
                      {r.linked_delivery_qty !== null && r.linked_delivery_qty !== undefined
                        ? fmtInt(r.linked_delivery_qty)
                        : '—'}
                    </td>
                    <td className="px-4 py-3 text-center whitespace-nowrap">
                      <span
                        className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
                          allOk
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'bg-amber-50 text-amber-800 border-amber-200'
                        }`}
                      >
                        {allOk ? 'OK' : 'Check'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-center no-print whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setDetailRow(r);
                          }}
                          className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-[#0F2744] px-1.5 py-0.5 rounded hover:bg-slate-100"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          View
                        </button>
                        {onEditRow && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onEditRow(r);
                            }}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 hover:text-teal-900 px-1.5 py-0.5 rounded hover:bg-teal-50"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                            Edit
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              <tr className="bg-slate-50 font-bold text-[#0F2744] border-t border-slate-200">
                <td className="px-4 py-3" colSpan={2}>
                  Total
                </td>
                <td className="px-4 py-3 text-right font-mono-num">{fmtInt(arr.total_godown_mt)} MT</td>
                <td className="px-4 py-3 text-right font-mono-num">{fmtInt(arr.total_linked_mt)} MT</td>
                <td className="px-4 py-3 text-center">
                  <span className="text-[11px] font-semibold text-emerald-700">
                    {godownVsBl !== null && godownVsBl >= 0 ? `+${fmtInt(godownVsBl)} MT vs Ship` : 'All Good'}
                  </span>
                </td>
                <td className="no-print" />
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      {/* Expandable Warehouse Bags & Ship Ownership Split */}
      <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden no-print">
        <button
          type="button"
          onClick={() => setShowDetails((v) => !v)}
          className="w-full px-4 py-3 flex items-center justify-between text-left hover:bg-slate-50 transition-colors"
        >
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700">
            {showDetails ? <ChevronDown className="w-4 h-4 text-slate-500" /> : <ChevronRight className="w-4 h-4 text-slate-500" />}
            <span>{showDetails ? 'Hide' : 'Show'} Warehouse Bags &amp; Ship Split</span>
          </span>
        </button>

        {showDetails && (
          <div className="p-4 border-t border-slate-100 grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
            {/* Left Card: Warehouse Bags & Trucks Table */}
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 flex flex-col justify-between gap-3">
              <div>
                <h4 className="text-xs font-bold text-[#0F2744]">Warehouse Bags &amp; Trucks</h4>
                <p className="text-[11px] text-slate-500">Exact bag counts, trucks dispatched, and tonnage</p>
              </div>
              <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                <table className="w-full text-xs">
                  <thead className="bg-[#0F2744] text-white">
                    <tr>
                      <th className="text-left px-3 py-2.5 font-semibold">Warehouse</th>
                      <th className="text-right px-3 py-2.5 font-semibold">Bags</th>
                      <th className="text-right px-3 py-2.5 font-semibold">Trucks</th>
                      <th className="text-right px-3 py-2.5 font-semibold">Exact Came In</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {arr.rows.map((r) => {
                      const whInfo = breakdownByWarehouse.get(r.warehouse_id);
                      return (
                        <tr key={r.arrival_id}>
                          <td className="px-3 py-2.5 font-semibold text-[#0F2744]">
                            {formatWarehouseFriendly(r.warehouse_id)}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono-num text-slate-700">
                            {whInfo ? fmtInt(whInfo.bags) : '—'}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono-num text-slate-700">
                            {whInfo ? fmtInt(whInfo.delivery_count) : '—'}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono-num font-semibold text-slate-900">
                            {fmtNum(r.godown_qty, 2)} MT
                          </td>
                        </tr>
                      );
                    })}
                    <tr className="bg-slate-50 font-bold text-[#0F2744] border-t border-slate-200">
                      <td className="px-3 py-2.5">Total</td>
                      <td className="px-3 py-2.5 text-right font-mono-num">{fmtInt(totalsBagsTrucks.bags)}</td>
                      <td className="px-3 py-2.5 text-right font-mono-num">{fmtInt(totalsBagsTrucks.trucks)}</td>
                      <td className="px-3 py-2.5 text-right font-mono-num">{fmtNum(arr.total_godown_mt, 2)} MT</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            {/* Right Card: Ship Ownership Split Donut */}
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 flex flex-col justify-between gap-3">
              <div>
                <h4 className="text-xs font-bold text-[#0F2744]">Ship Ownership Split (BL Target)</h4>
                <p className="text-[11px] text-slate-500">
                  How the {fmtInt(blQty)} MT vessel purchase is shared
                </p>
              </div>
              <div className="bg-white border border-slate-200 rounded-lg p-3 grid grid-cols-1 sm:grid-cols-2 items-center gap-3 flex-1">
                <div className="h-44">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={ownerSplitData}
                        dataKey="value"
                        nameKey="name"
                        cx="50%"
                        cy="50%"
                        innerRadius={44}
                        outerRadius={70}
                        paddingAngle={2}
                      >
                        {ownerSplitData.map((entry) => (
                          <Cell key={entry.name} fill={entry.color} />
                        ))}
                      </Pie>
                      <Tooltip
                        formatter={(val: unknown) => `${fmtInt(Number(val ?? 0))} MT`}
                        contentStyle={{ fontSize: '12px', borderRadius: '8px' }}
                      />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
                <div className="space-y-2.5 text-xs">
                  {ownerSplitData.map((o) => (
                    <div
                      key={o.name}
                      className="flex items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2.5"
                    >
                      <div className="flex items-center gap-2">
                        <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: o.color }} />
                        <span className="font-semibold text-slate-800">{o.name}</span>
                      </div>
                      <div className="text-right font-mono-num">
                        <div className="font-bold text-[#0F2744]">{fmtInt(o.value)} MT</div>
                        <div className="text-[11px] text-slate-500">{o.pct}%</div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Warehouse Arrival Details Modal */}
      {detailRow && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[1px] flex items-center justify-center p-4"
          onClick={() => setDetailRow(null)}
        >
          <div
            className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-lg w-full overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 bg-slate-50 border-b border-slate-200 flex items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h4 className="text-base font-bold text-[#0F2744]">
                    {formatWarehouseFriendly(detailRow.warehouse_id)} — Details
                  </h4>
                  <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-teal-50 text-teal-800 border border-teal-200">
                    {detailSharePct.toFixed(detailSharePct < 1 ? 2 : 1)}% share
                  </span>
                </div>
                <p className="text-xs text-slate-500">
                  MV Darya Satya • {formatPeriodLabel(detailRow)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetailRow(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60"
                aria-label="Close details"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-3 bg-slate-50 border border-slate-200 rounded-xl p-4">
                <div>
                  <div className="text-slate-500 mb-0.5">Came In (Godown)</div>
                  <div className="font-mono-num text-base font-bold text-[#0F2744]">
                    {fmtNum(detailRow.godown_qty, 2)} MT
                  </div>
                </div>
                <div>
                  <div className="text-slate-500 mb-0.5">Surveyor Weight</div>
                  <div className="font-mono-num text-base font-bold text-slate-800">
                    {fmtNum(detailRow.surveyor_qty, 2)} MT
                  </div>
                </div>
                <div>
                  <div className="text-slate-500 mb-0.5">Godown − Surveyor</div>
                  <div className="font-mono-num font-semibold text-teal-700">
                    {detailRow.godown_vs_surveyor >= 0 ? '+' : ''}
                    {fmtNum(detailRow.godown_vs_surveyor, 2)} MT (
                    {formatPct(detailRow.godown_vs_surveyor, detailRow.surveyor_qty)})
                  </div>
                </div>
                <div>
                  <div className="text-slate-500 mb-0.5">Sent Out (Trucks)</div>
                  <div className="font-mono-num font-semibold text-slate-900">
                    {detailRow.linked_delivery_qty !== null ? `${fmtNum(detailRow.linked_delivery_qty, 2)} MT` : '—'}
                  </div>
                </div>
                <div className="col-span-2 pt-2 border-t border-slate-200 flex items-center justify-between">
                  <span className="text-slate-600 font-medium">Came In − Sent Out Difference</span>
                  <span className="font-mono-num text-sm font-bold text-slate-800">
                    {detailRecVsDisp >= 0 ? '+' : ''}
                    {fmtNum(detailRecVsDisp, 2)} MT ({formatPct(detailRecVsDisp, detailRow.godown_qty)})
                  </span>
                </div>
              </div>

              {detailBreakdown && (
                <div className="bg-sky-50/60 border border-sky-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sky-900 font-semibold">
                    <Truck className="w-4 h-4 text-sky-700" />
                    <span>
                      {fmtInt(detailBreakdown.delivery_count)} Trucks • {fmtInt(detailBreakdown.bags)} Bags
                    </span>
                  </div>
                  <span className="text-sky-800 font-mono-num">
                    Avg {fmtNum(detailBreakdown.avg_load, 2)} MT / truck
                  </span>
                </div>
              )}

              <div className="bg-white border border-slate-200 rounded-lg px-3.5 py-2.5 text-slate-600 space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    <strong className="text-slate-800">Excel Proof:</strong> {detailRow.source_sheet} (Row{' '}
                    {detailRow.source_row || 'Manual'})
                  </span>
                  <EntrySourceBadge entrySource={detailRow.entry_source} approvalStatus={detailRow.approval_status} />
                </div>
                {detailRow.linked_formula && (
                  <div className="font-mono text-[11px] text-slate-500">
                    Linked formula: {detailRow.linked_formula}
                  </div>
                )}
                {detailRow.notes && <div className="text-[11px] text-slate-500">Notes: {detailRow.notes}</div>}
              </div>
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div>
                {onViewWarehouseDeliveries && (
                  <button
                    type="button"
                    onClick={() => {
                      const wh = detailRow.warehouse_id;
                      setDetailRow(null);
                      onViewWarehouseDeliveries(wh);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#0F2744] bg-white border border-slate-300 rounded-lg hover:bg-slate-100"
                  >
                    <span>See Deliveries ({formatWarehouseFriendly(detailRow.warehouse_id)})</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setDetailRow(null)}
                  className="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100"
                >
                  Close
                </button>
                {onEditRow && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = detailRow;
                      setDetailRow(null);
                      onEditRow(target);
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-teal-600 rounded-lg hover:bg-teal-700"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    Edit Weights
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
