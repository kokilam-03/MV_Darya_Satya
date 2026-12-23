import React from 'react';
import { AlertTriangle, CheckCircle2, Info, SlidersHorizontal, XOctagon } from 'lucide-react';
import type { InsightItem } from '../types/dashboard';

interface InsightsPanelProps {
  insights: InsightItem[];
  onInspect: (insight: InsightItem) => void;
  onOpenThresholds?: () => void;
  canConfigureThresholds?: boolean;
}

export const InsightsPanel: React.FC<InsightsPanelProps> = ({
  insights,
  onInspect,
  onOpenThresholds,
  canConfigureThresholds = false,
}) => {
  return (
    <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden print-break-inside-avoid">
      <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2 bg-slate-50/70">
        <div>
          <h3 className="text-sm font-bold text-[#0F2744]">Explainable Rule-Based Business Insights</h3>
          <p className="text-[11px] text-slate-500">
            Deterministic rules backed by explicit thresholds, calculation formulas and source-row lineage (click any card to inspect evidence).
          </p>
        </div>
        {canConfigureThresholds && onOpenThresholds && (
          <button
            type="button"
            onClick={onOpenThresholds}
            className="no-print inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-teal-600" />
            Thresholds
          </button>
        )}
      </div>

      <div className="p-4 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
        {insights.map((ins) => {
          const badge =
            ins.severity === 'critical'
              ? 'bg-rose-50 border-rose-200 text-rose-800'
              : ins.severity === 'warning'
              ? 'bg-amber-50 border-amber-200 text-amber-900'
              : ins.severity === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-sky-50 border-sky-200 text-sky-900';

          const Icon =
            ins.severity === 'critical'
              ? XOctagon
              : ins.severity === 'warning'
              ? AlertTriangle
              : ins.severity === 'success'
              ? CheckCircle2
              : Info;

          return (
            <button
              key={ins.id}
              type="button"
              onClick={() => onInspect(ins)}
              className="text-left p-3.5 rounded-xl border border-slate-200 hover:border-teal-400 hover:shadow-sm transition-all flex flex-col justify-between gap-2 bg-white"
            >
              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border ${badge}`}>
                    <Icon className="w-3 h-3" />
                    {ins.rule}
                  </span>
                  <span className="font-mono-num text-[11px] font-semibold text-[#0F2744]">
                    {ins.metric_value}
                  </span>
                </div>
                <div className="text-xs font-bold text-slate-900 mb-1">{ins.title}</div>
                <p className="text-[11px] text-slate-600 leading-relaxed">{ins.message}</p>
              </div>
              <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-[10px] text-slate-400">
                <span className="truncate">{ins.source_ref}</span>
                <span className="text-teal-700 font-medium shrink-0">View Evidence -&gt;</span>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
};
