import React, { useState } from 'react';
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
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronRight } from 'lucide-react';
import type { DashboardFilters, DashboardOverview } from '../types/dashboard';
import { fmtInt, fmtNum } from '../components/Formatters';

interface Props {
  data: DashboardOverview;
  filters: DashboardFilters;
  onUpdateFilters: (next: DashboardFilters) => void;
}

export const WarehousePerformance: React.FC<Props> = ({ data, filters, onUpdateFilters }) => {
  const [showExcelCheck, setShowExcelCheck] = useState(false);
  const { breakdown, sheet_parity, footers } = data.warehouse_performance;

  const whTabs = sheet_parity.filter((s) => s.source_sheet !== 'Overall');
  const whTabsSumRows = whTabs.reduce((acc, s) => acc + s.row_count, 0);
  const whTabsSumBags = whTabs.reduce((acc, s) => acc + s.bags, 0);
  const whTabsSumWt = whTabs.reduce((acc, s) => acc + s.net_weight, 0);
  const overallRow = sheet_parity.find((s) => s.source_sheet === 'Overall');

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-base font-bold text-[#0F2744]">Compare the 3 Warehouses</h2>
        <p className="text-xs text-slate-500">Click any warehouse card to filter totals by that godown.</p>
      </div>

      {/* Warehouse Summary Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {breakdown.map((w) => {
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
              className={`text-left bg-white rounded-xl p-4 border shadow-xs transition-all ${
                isSelected ? 'border-teal-600 ring-2 ring-teal-500/30' : 'border-slate-200 hover:border-teal-400'
              }`}
            >
              <div className="flex items-center justify-between mb-2">
                <span className="text-sm font-bold text-[#0F2744]">{w.warehouse_id}</span>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-teal-50 text-teal-800 border border-teal-200">
                  {fmtInt(w.delivery_count)} loads
                </span>
              </div>
              <div className="text-2xl font-bold font-mono-num text-[#0F2744]">
                {fmtNum(w.net_weight, 2)} <span className="text-xs font-normal text-slate-500">{data.import_meta.unit_display}</span>
              </div>
              <div className="mt-2 pt-2 border-t border-slate-100 grid grid-cols-3 gap-2 text-[11px] text-slate-600">
                <div>
                  <div className="text-slate-400 text-[10px]">Bags</div>
                  <div className="font-mono-num font-semibold">{fmtInt(w.bags)}</div>
                </div>
                <div>
                  <div className="text-slate-400 text-[10px]">Avg Load</div>
                  <div className="font-mono-num font-semibold">{fmtNum(w.avg_load, 2)}</div>
                </div>
                <div>
                  <div className="text-slate-400 text-[10px]">Dated Rows</div>
                  <div className="font-mono-num font-semibold">{fmtInt(w.dated_count)}</div>
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {/* Optional Excel Cross-Check Details Toggle */}
      <div className="no-print">
        <button
          type="button"
          onClick={() => setShowExcelCheck((v) => !v)}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-[#0F2744]"
        >
          {showExcelCheck ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
          <span>{showExcelCheck ? 'Hide' : 'Show'} Excel Sheet Cross-Check &amp; Footer Audit</span>
        </button>
      </div>

      {showExcelCheck && (
        <div className="space-y-4">
          {/* Cross-Tab Parity Audit (Overall vs Warehouse Tabs) */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div>
            <h3 className="text-sm font-bold text-[#0F2744]">
              Overall vs Warehouse Tabs Reconciliation (Never Summed Together)
            </h3>
            <p className="text-[11px] text-slate-500">
              Verifies whether Overall matches the union of New SRS -3, New SRS -1A, and Old SRS -1A
            </p>
          </div>
          {overallRow && Math.abs(whTabsSumWt - overallRow.net_weight) > 0.01 ? (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-amber-50 border border-amber-200 text-xs font-semibold text-amber-900">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-700" />
              Variance: {fmtNum(whTabsSumWt - overallRow.net_weight, 2)} MT ({whTabsSumRows - overallRow.row_count} row in Old SRS -1A)
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-800">
              <CheckCircle2 className="w-3.5 h-3.5" /> Exact Match
            </span>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="bg-[#0F2744] text-white">
              <tr>
                <th className="px-3 py-2">Source Worksheet</th>
                <th className="px-3 py-2">Role</th>
                <th className="px-3 py-2 text-right">Valid Rows</th>
                <th className="px-3 py-2 text-right">Total Bags</th>
                <th className="px-3 py-2 text-right">Net Weight</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-mono-num">
              {whTabs.map((s) => (
                <tr key={s.source_sheet} className="hover:bg-slate-50">
                  <td className="px-3 py-2 font-sans font-semibold text-[#0F2744]">{s.source_sheet}</td>
                  <td className="px-3 py-2 font-sans text-slate-500">Warehouse Tab</td>
                  <td className="px-3 py-2 text-right">{fmtInt(s.row_count)}</td>
                  <td className="px-3 py-2 text-right">{fmtInt(s.bags)}</td>
                  <td className="px-3 py-2 text-right font-semibold">{fmtNum(s.net_weight, 2)}</td>
                </tr>
              ))}
              <tr className="bg-teal-50/70 font-bold text-[#0F2744]">
                <td className="px-3 py-2 font-sans" colSpan={2}>Warehouse Tabs Combined (Set A)</td>
                <td className="px-3 py-2 text-right">{fmtInt(whTabsSumRows)}</td>
                <td className="px-3 py-2 text-right">{fmtInt(whTabsSumBags)}</td>
                <td className="px-3 py-2 text-right">{fmtNum(whTabsSumWt, 2)}</td>
              </tr>
              {overallRow && (
                <tr className="bg-slate-50 font-semibold text-slate-800">
                  <td className="px-3 py-2 font-sans">Overall</td>
                  <td className="px-3 py-2 font-sans text-slate-500">Master Tab (Set B)</td>
                  <td className="px-3 py-2 text-right">{fmtInt(overallRow.row_count)}</td>
                  <td className="px-3 py-2 text-right">{fmtInt(overallRow.bags)}</td>
                  <td className="px-3 py-2 text-right">{fmtNum(overallRow.net_weight, 2)}</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Warehouse Chart + Sheet Footer & Unit Conflict Audit */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-4 shadow-xs">
          <h3 className="text-sm font-bold text-[#0F2744] mb-3">Warehouse Average Load &amp; Bag Share</h3>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={breakdown}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="warehouse_id" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} width={48} />
                <Tooltip contentStyle={{ fontSize: '12px', borderRadius: '8px' }} />
                <Legend wrapperStyle={{ fontSize: '11px' }} />
                <Bar dataKey="avg_load" name="Avg Load/Trip" fill="#0D9488" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
          <div className="px-4 py-3 bg-slate-50 border-b border-slate-200">
            <h3 className="text-sm font-bold text-[#0F2744]">Workbook Footer Notes, PP Bag Tare &amp; Unit Conflict Audit</h3>
          </div>
          <div className="max-h-72 overflow-y-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 bg-[#0F2744] text-white">
                <tr>
                  <th className="px-3 py-2">Sheet / Row</th>
                  <th className="px-3 py-2">Footer Label</th>
                  <th className="px-3 py-2">Raw Value</th>
                  <th className="px-3 py-2">Audit Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {footers
                  .filter((f) => f.source_sheet !== 'Sheet1')
                  .map((f) => (
                    <tr key={f.footer_id} className={f.is_unit_conflict ? 'bg-amber-50/70' : 'hover:bg-slate-50'}>
                      <td className="px-3 py-2 font-mono-num whitespace-nowrap">
                        {f.source_sheet}!R{f.source_row}
                      </td>
                      <td className="px-3 py-2 font-medium">{f.metric_label}</td>
                      <td className="px-3 py-2 font-mono-num">{f.raw_value}</td>
                      <td className="px-3 py-2">
                        {f.is_unit_conflict ? (
                          <span className="text-amber-900 font-semibold">{f.note}</span>
                        ) : (
                          <span className="text-slate-500">{f.note || 'Footer reference'}</span>
                        )}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
      </div>
      )}
    </div>
  );
};
