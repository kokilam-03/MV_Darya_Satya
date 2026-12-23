import React from 'react';
import { FileSpreadsheet, Info, X } from 'lucide-react';
import type { DeliveryTransaction, InsightItem, ValidationIssue } from '../types/dashboard';
import { fmtInt, fmtNum } from './Formatters';

export type DrilldownPayload =
  | { kind: 'delivery'; row: DeliveryTransaction }
  | { kind: 'insight'; insight: InsightItem }
  | { kind: 'issue'; issue: ValidationIssue }
  | null;

interface DrilldownDrawerProps {
  payload: DrilldownPayload;
  onClose: () => void;
  onFilterBy?: (patch: { warehouse?: string; party?: string; truck?: string }) => void;
  onFixIssue?: (issue: ValidationIssue) => void;
}

export const DrilldownDrawer: React.FC<DrilldownDrawerProps> = ({ payload, onClose, onFilterBy, onFixIssue }) => {
  if (!payload) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/45 backdrop-blur-[1px]" onClick={onClose}>
      <div
        className="w-full max-w-lg bg-white h-full shadow-2xl border-l border-slate-200 flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 bg-[#0F2744] text-white flex items-center justify-between">
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="w-4 h-4 text-teal-300" />
            <h3 className="text-sm font-semibold">
              {payload.kind === 'delivery'
                ? 'Source-Row Lineage & Traceability'
                : payload.kind === 'insight'
                ? 'Insight Calculation Evidence'
                : 'Data-Quality Exception Details'}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close detail drawer"
            className="p-1 rounded hover:bg-slate-800 text-slate-300 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto flex-1 space-y-4 text-xs">
          {payload.kind === 'delivery' && (
            <>
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 grid grid-cols-2 gap-3">
                <div>
                  <div className="text-[10px] uppercase text-slate-400 font-semibold">Source Worksheet</div>
                  <div className="font-semibold text-[#0F2744] mt-0.5">{payload.row.source_sheet}</div>
                </div>
                <div>
                  <div className="text-[10px] uppercase text-slate-400 font-semibold">Excel Row / S.NO.</div>
                  <div className="font-mono-num font-semibold text-[#0F2744] mt-0.5">
                    Row {payload.row.source_row} (S.NO. {payload.row.serial_no ?? '—'})
                  </div>
                </div>
                <div>
                  <div className="text-[10px] uppercase text-slate-400 font-semibold">Warehouse Assignment</div>
                  <div className="font-semibold text-teal-700 mt-0.5">{payload.row.warehouse_id}</div>
                  {payload.row.inferred_wh_crossref && payload.row.warehouse_id === 'UNASSIGNED' && (
                    <div className="text-[10px] text-slate-500 mt-0.5">
                      Audit cross-ref: {payload.row.inferred_wh_crossref}
                    </div>
                  )}
                </div>
                <div>
                  <div className="text-[10px] uppercase text-slate-400 font-semibold">Validation Status</div>
                  <div className="font-semibold mt-0.5">{payload.row.validation_status}</div>
                </div>
              </div>

              <div className="border border-slate-200 rounded-lg overflow-hidden">
                <div className="bg-slate-100 px-3.5 py-2 font-semibold text-slate-700">
                  Raw vs Canonical Field Audit
                </div>
                <div className="divide-y divide-slate-100">
                  <div className="px-3.5 py-2 flex justify-between gap-2">
                    <span className="text-slate-500">Raw Cell Date</span>
                    <span className="font-mono-num">{payload.row.raw_date || 'NULL (blank in Excel cell)'}</span>
                  </div>
                  <div className="px-3.5 py-2 flex justify-between gap-2">
                    <span className="text-slate-500">Merged Block Parent Date</span>
                    <span className="font-mono-num">{payload.row.merged_cell_date || 'None'}</span>
                  </div>
                  <div className="px-3.5 py-2 flex justify-between gap-2">
                    <span className="text-slate-500">Date Status</span>
                    <span className="font-medium">{payload.row.date_status}</span>
                  </div>
                  <div className="px-3.5 py-2 flex justify-between gap-2">
                    <span className="text-slate-500">Truck (Raw -&gt; Trimmed)</span>
                    <span className="font-mono-num">
                      {JSON.stringify(payload.row.truck_no_raw)} -&gt; {payload.row.truck_canonical}
                    </span>
                  </div>
                  <div className="px-3.5 py-2 flex justify-between gap-2">
                    <span className="text-slate-500">Party (Canonical)</span>
                    <span className="font-medium text-right">{payload.row.party_canonical}</span>
                  </div>
                  <div className="px-3.5 py-2 flex justify-between gap-2">
                    <span className="text-slate-500">Bags / Net Weight</span>
                    <span className="font-mono-num font-semibold">
                      {fmtInt(payload.row.bag_count)} bags | {fmtNum(payload.row.net_weight, 3)} ({payload.row.net_weight_unit})
                    </span>
                  </div>
                </div>
              </div>

              <div>
                <div className="text-[11px] font-semibold text-slate-600 mb-1.5">Validation Flags</div>
                {payload.row.validation_flags.length === 0 ? (
                  <span className="inline-block px-2.5 py-1 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                    Clean — no flags raised
                  </span>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {payload.row.validation_flags.map((f) => (
                      <span
                        key={f}
                        className="px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 font-mono-num text-[11px]"
                      >
                        {f}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {onFilterBy && (
                <div className="pt-2 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      onFilterBy({ party: payload.row.party_canonical });
                      onClose();
                    }}
                    className="px-3 py-1.5 rounded-lg bg-teal-600 text-white font-medium hover:bg-teal-700"
                  >
                    Filter Dashboard by Party
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onFilterBy({ truck: payload.row.truck_canonical });
                      onClose();
                    }}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-medium"
                  >
                    Filter by Truck
                  </button>
                </div>
              )}
            </>
          )}

          {payload.kind === 'insight' && (
            <>
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-2">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-teal-700">
                  Rule: {payload.insight.rule}
                </div>
                <h4 className="text-sm font-bold text-[#0F2744]">{payload.insight.title}</h4>
                <p className="text-slate-700 leading-relaxed">{payload.insight.message}</p>
              </div>
              <div className="border border-slate-200 rounded-lg divide-y divide-slate-100">
                <div className="px-3.5 py-2.5 flex justify-between gap-2">
                  <span className="text-slate-500">Observed Metric</span>
                  <span className="font-mono-num font-bold text-[#0F2744]">{payload.insight.metric_value}</span>
                </div>
                <div className="px-3.5 py-2.5 flex justify-between gap-2">
                  <span className="text-slate-500">Rule Threshold</span>
                  <span className="font-mono-num">{payload.insight.threshold}</span>
                </div>
                <div className="px-3.5 py-2.5">
                  <div className="text-slate-500 mb-1">Calculation Basis</div>
                  <div className="font-mono-num bg-slate-50 p-2 rounded border border-slate-200 text-[11px]">
                    {payload.insight.calculation_basis}
                  </div>
                </div>
                <div className="px-3.5 py-2.5 flex justify-between gap-2">
                  <span className="text-slate-500">Source Reference</span>
                  <span className="font-medium text-teal-700">{payload.insight.source_ref}</span>
                </div>
              </div>
            </>
          )}

          {payload.kind === 'issue' && (
            <>
              <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase text-amber-900">{payload.issue.category}</span>
                  <span className="font-mono-num text-[11px] px-2 py-0.5 rounded bg-white border border-amber-300">
                    {payload.issue.rule_code}
                  </span>
                </div>
                <p className="text-slate-800 leading-relaxed">{payload.issue.message}</p>
              </div>
              <div className="border border-slate-200 rounded-lg divide-y divide-slate-100">
                <div className="px-3.5 py-2 flex justify-between">
                  <span className="text-slate-500">Source Worksheet</span>
                  <span className="font-semibold">{payload.issue.source_sheet}</span>
                </div>
                <div className="px-3.5 py-2 flex justify-between">
                  <span className="text-slate-500">Excel Row</span>
                  <span className="font-mono-num">{payload.issue.source_row}</span>
                </div>
                <div className="px-3.5 py-2 flex justify-between">
                  <span className="text-slate-500">Field</span>
                  <span className="font-medium">{payload.issue.field_name}</span>
                </div>
                <div className="px-3.5 py-2 flex justify-between gap-2">
                  <span className="text-slate-500">Raw Value</span>
                  <span className="font-mono-num text-right break-all">{payload.issue.raw_value || '—'}</span>
                </div>
                <div className="px-3.5 py-2 flex justify-between">
                  <span className="text-slate-500">Affected Volume</span>
                  <span className="font-mono-num">
                    {fmtNum(payload.issue.affected_qty, 3)} qty / {fmtInt(payload.issue.affected_bags)} bags
                  </span>
                </div>
              </div>
              {onFixIssue && payload.issue.resolution_status !== 'RESOLVED' && (
                <button
                  type="button"
                  onClick={() => {
                    onFixIssue(payload.issue);
                    onClose();
                  }}
                  className="px-3.5 py-2 rounded-lg bg-teal-600 text-white font-semibold hover:bg-teal-700"
                >
                  Fix This Issue Now
                </button>
              )}
            </>
          )}

          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-500 flex items-start gap-2">
            <Info className="w-4 h-4 text-teal-600 shrink-0 mt-0.5" />
            <span>
              Governance guarantee: raw source cells and workbook formulas remain read-only; no missing dates, warehouse assignments, or units are silently inferred.
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
