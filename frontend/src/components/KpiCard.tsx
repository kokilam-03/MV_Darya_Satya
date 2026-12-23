import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, XCircle } from 'lucide-react';
import type { KpiItem } from '../types/dashboard';
import { fmtInt, fmtNum, STATUS_COLORS } from './Formatters';

interface KpiCardProps {
  kpi: KpiItem;
  onClick?: () => void;
  compact?: boolean;
}

export const KpiCard: React.FC<KpiCardProps> = ({ kpi, onClick, compact = false }) => {
  const [showTip, setShowTip] = useState(false);
  const style = STATUS_COLORS[kpi.status] || STATUS_COLORS.neutral;

  const isIntegerUnit =
    kpi.unit === 'Bags' || kpi.unit === 'Records';
  const formattedVal =
    kpi.value === null
      ? '—'
      : isIntegerUnit
      ? fmtInt(kpi.value)
      : fmtNum(kpi.value, kpi.unit === '%' ? 1 : 2);

  const StatusIcon =
    kpi.status === 'success'
      ? CheckCircle2
      : kpi.status === 'warning'
      ? AlertTriangle
      : kpi.status === 'critical'
      ? XCircle
      : Info;

  return (
    <div
      className={`relative bg-white rounded-xl border ${style.border} shadow-xs hover:shadow-md transition-shadow ${
        compact ? 'p-3.5' : 'p-4'
      } ${onClick ? 'cursor-pointer' : ''} print-break-inside-avoid`}
      onClick={onClick}
    >
      <div className="flex items-start justify-between gap-2 mb-1.5">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 leading-tight">
          {kpi.label}
        </span>
        <button
          type="button"
          aria-label={`Calculation details for ${kpi.label}`}
          onClick={(e) => {
            e.stopPropagation();
            setShowTip((v) => !v);
          }}
          onMouseEnter={() => setShowTip(true)}
          onMouseLeave={() => setShowTip(false)}
          className="text-slate-400 hover:text-teal-700 focus:outline-none focus:ring-2 focus:ring-teal-500 rounded p-0.5 shrink-0"
        >
          <Info className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="flex items-baseline gap-2 flex-wrap">
        <span className={`font-mono-num font-bold tracking-tight text-[#0F2744] ${compact ? 'text-xl' : 'text-2xl'}`}>
          {formattedVal}
        </span>
        <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-medium border ${style.badge}`}>
          <StatusIcon className="w-3 h-3 shrink-0" />
          {kpi.unit}
        </span>
      </div>

      <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-slate-500">
        <span className="truncate" title={kpi.unit_detail}>
          {kpi.unit_detail}
        </span>
      </div>
      {kpi.context && (
        <div className="mt-0.5 text-[11px] text-slate-400 truncate" title={kpi.context}>
          {kpi.context}
        </div>
      )}

      {showTip && (
        <div
          role="tooltip"
          className="absolute z-30 left-2 right-2 top-10 bg-[#0F2744] text-white text-xs rounded-lg p-3 shadow-xl border border-slate-700"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="font-semibold text-teal-300 mb-1">Calculation &amp; Caveat</div>
          <p className="text-slate-100 leading-relaxed">{kpi.tooltip}</p>
          <div className="mt-1.5 pt-1.5 border-t border-slate-700 text-[10px] text-slate-300">
            Unit: {kpi.unit_detail}
          </div>
        </div>
      )}
    </div>
  );
};
