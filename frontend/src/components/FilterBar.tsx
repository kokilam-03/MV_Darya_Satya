import React, { useState } from 'react';
import { Download, FileSpreadsheet, Printer, RotateCcw, Search, Truck, X } from 'lucide-react';
import { getExportUrl } from '../api/client';
import type { DashboardFilters } from '../types/dashboard';

interface FilterBarProps {
  filters: DashboardFilters;
  options: {
    warehouses: string[];
    parties: string[];
    min_date: string | null;
    max_date: string | null;
  };
  onChange: (next: DashboardFilters) => void;
  onReset: () => void;
}

export const FilterBar: React.FC<FilterBarProps> = ({
  filters,
  options,
  onChange,
  onReset,
}) => {
  const [exportOpen, setExportOpen] = useState(false);

  const activeChips: Array<{ key: keyof DashboardFilters; label: string; value: string }> = [];
  if (filters.date_from) activeChips.push({ key: 'date_from', label: 'From', value: filters.date_from });
  if (filters.date_to) activeChips.push({ key: 'date_to', label: 'To', value: filters.date_to });
  if (filters.warehouse) activeChips.push({ key: 'warehouse', label: 'Warehouse', value: filters.warehouse });
  if (filters.party) activeChips.push({ key: 'party', label: 'Customer', value: filters.party });
  if (filters.truck) activeChips.push({ key: 'truck', label: 'Truck', value: filters.truck });
  if (filters.search) activeChips.push({ key: 'search', label: 'Search', value: filters.search });

  return (
    <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 shadow-xs mb-5 no-print">
      <div className="flex flex-wrap items-center gap-2.5">
        {/* Search */}
        <div className="relative flex-1 min-w-[200px] max-w-xs">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={filters.search || ''}
            onChange={(e) => onChange({ ...filters, search: e.target.value || undefined })}
            placeholder="Search customer or truck..."
            className="w-full h-9 pl-8 pr-3 text-xs border border-slate-300 rounded-lg bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-500"
          />
        </div>

        {/* Date Range */}
        <div className="flex items-center gap-1.5">
          <input
            type="date"
            aria-label="From date"
            value={filters.date_from || ''}
            min={options.min_date || undefined}
            max={options.max_date || undefined}
            onChange={(e) => onChange({ ...filters, date_from: e.target.value || undefined })}
            className="h-9 px-2.5 text-xs border border-slate-300 rounded-lg bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-500"
          />
          <span className="text-xs text-slate-400">to</span>
          <input
            type="date"
            aria-label="To date"
            value={filters.date_to || ''}
            min={options.min_date || undefined}
            max={options.max_date || undefined}
            onChange={(e) => onChange({ ...filters, date_to: e.target.value || undefined })}
            className="h-9 px-2.5 text-xs border border-slate-300 rounded-lg bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-500"
          />
        </div>

        {/* Warehouse */}
        <select
          aria-label="Warehouse filter"
          value={filters.warehouse || ''}
          onChange={(e) => onChange({ ...filters, warehouse: e.target.value || undefined })}
          className="h-9 px-2.5 text-xs border border-slate-300 rounded-lg bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-500"
        >
          <option value="">Warehouse: All</option>
          {options.warehouses.map((w) => (
            <option key={w} value={w}>
              {w}
            </option>
          ))}
        </select>

        {/* Customer */}
        <select
          aria-label="Customer filter"
          value={filters.party || ''}
          onChange={(e) => onChange({ ...filters, party: e.target.value || undefined })}
          className="h-9 px-2.5 text-xs border border-slate-300 rounded-lg bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-500 max-w-[180px]"
        >
          <option value="">Customer: All</option>
          {options.parties.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>

        {/* Reset (only shown when active) */}
        {activeChips.length > 0 && (
          <button
            type="button"
            onClick={onReset}
            className="h-9 px-3 inline-flex items-center gap-1 text-xs font-medium rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Clear
          </button>
        )}

        {/* Download Report Button */}
        <div className="relative ml-auto">
          <button
            type="button"
            onClick={() => setExportOpen((v) => !v)}
            className="h-9 px-3.5 rounded-lg bg-teal-600 text-white hover:bg-teal-700 text-xs font-semibold inline-flex items-center gap-1.5 shadow-2xs"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Download Report</span>
          </button>
          {exportOpen && (
            <div
              className="absolute right-0 mt-1.5 w-48 bg-white rounded-xl shadow-xl border border-slate-200 py-1 z-40 text-xs"
              onMouseLeave={() => setExportOpen(false)}
            >
              <a
                href={getExportUrl('xlsx', filters)}
                onClick={() => setExportOpen(false)}
                className="flex items-center gap-2 px-3.5 py-2 hover:bg-slate-50 text-slate-700"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
                Excel Workbook (.xlsx)
              </a>
              <a
                href={getExportUrl('csv', filters)}
                onClick={() => setExportOpen(false)}
                className="flex items-center gap-2 px-3.5 py-2 hover:bg-slate-50 text-slate-700"
              >
                <Truck className="w-3.5 h-3.5 text-teal-600" />
                CSV Table (.csv)
              </a>
              <button
                type="button"
                onClick={() => {
                  setExportOpen(false);
                  window.print();
                }}
                className="w-full text-left flex items-center gap-2 px-3.5 py-2 hover:bg-slate-50 text-slate-700 border-t border-slate-100"
              >
                <Printer className="w-3.5 h-3.5 text-[#0F2744]" />
                Print / Save PDF
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Active filter chips */}
      {activeChips.length > 0 && (
        <div className="mt-2 pt-2 border-t border-slate-100 flex flex-wrap items-center gap-2">
          <span className="text-[11px] text-slate-400 font-medium">Showing filtered view:</span>
          {activeChips.map((chip) => (
            <button
              key={chip.key}
              type="button"
              onClick={() => onChange({ ...filters, [chip.key]: undefined })}
              className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-teal-50 text-teal-800 border border-teal-200 hover:bg-teal-100"
            >
              <span className="text-teal-600">{chip.label}:</span>
              <span className="truncate max-w-[160px]">{chip.value}</span>
              <X className="w-3 h-3" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
