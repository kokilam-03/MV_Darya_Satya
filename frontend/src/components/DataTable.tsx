import React, { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Search } from 'lucide-react';

export interface ColumnDef<T> {
  key: string;
  header: string;
  align?: 'left' | 'right' | 'center';
  sortable?: boolean;
  render?: (row: T) => React.ReactNode;
  sortValue?: (row: T) => string | number;
  width?: string;
}

interface DataTableProps<T> {
  rows: T[];
  columns: ColumnDef<T>[];
  rowKey: (row: T, idx: number) => string;
  onRowClick?: (row: T) => void;
  rowHighlight?: (row: T) => 'warning' | 'critical' | 'none';
  searchable?: boolean;
  searchPlaceholder?: string;
  serverTotal?: number;
  serverPage?: number;
  serverPageSize?: number;
  onServerPageChange?: (page: number) => void;
  onServerSearchChange?: (q: string) => void;
  serverSearchValue?: string;
  onServerSortChange?: (key: string, dir: 'asc' | 'desc') => void;
  pageSize?: number;
  emptyMessage?: string;
  maxHeightClass?: string;
}

export function DataTable<T extends object>({
  rows,
  columns,
  rowKey,
  onRowClick,
  rowHighlight,
  searchable = true,
  searchPlaceholder = 'Search rows...',
  serverTotal,
  serverPage,
  serverPageSize,
  onServerPageChange,
  onServerSearchChange,
  serverSearchValue,
  onServerSortChange,
  pageSize = 20,
  emptyMessage = 'No matching records found.',
  maxHeightClass = 'max-h-[480px]',
}: DataTableProps<T>) {
  const [localSearch, setLocalSearch] = useState('');
  const [localPage, setLocalPage] = useState(1);
  const [sortKey, setSortKey] = useState<string>('');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  const isServer = typeof serverTotal === 'number' && !!onServerPageChange;

  const filteredLocal = useMemo(() => {
    if (isServer) return rows;
    let list = [...rows];
    const q = localSearch.trim().toLowerCase();
    if (q) {
      list = list.filter((row) =>
        Object.values(row).some((v) => String(v ?? '').toLowerCase().includes(q))
      );
    }
    if (sortKey) {
      const col = columns.find((c) => c.key === sortKey);
      list.sort((a, b) => {
        const ra = a as Record<string, unknown>;
        const rb = b as Record<string, unknown>;
        const va = col?.sortValue ? col.sortValue(a) : (ra[sortKey] as string | number);
        const vb = col?.sortValue ? col.sortValue(b) : (rb[sortKey] as string | number);
        const na = typeof va === 'number' ? va : Number.NaN;
        const nb = typeof vb === 'number' ? vb : Number.NaN;
        let cmp = 0;
        if (!Number.isNaN(na) && !Number.isNaN(nb)) {
          cmp = na - nb;
        } else {
          cmp = String(va ?? '').localeCompare(String(vb ?? ''));
        }
        return sortDir === 'asc' ? cmp : -cmp;
      });
    }
    return list;
  }, [rows, isServer, localSearch, sortKey, sortDir, columns]);

  const effectivePage = isServer ? serverPage || 1 : localPage;
  const effectivePageSize = isServer ? serverPageSize || 50 : pageSize;
  const totalCount = isServer ? serverTotal! : filteredLocal.length;
  const totalPages = Math.max(1, Math.ceil(totalCount / effectivePageSize));

  const displayRows = isServer
    ? rows
    : filteredLocal.slice((effectivePage - 1) * effectivePageSize, effectivePage * effectivePageSize);

  const handleSort = (key: string) => {
    const nextDir: 'asc' | 'desc' = sortKey === key && sortDir === 'asc' ? 'desc' : 'asc';
    setSortKey(key);
    setSortDir(nextDir);
    if (isServer && onServerSortChange) {
      onServerSortChange(key, nextDir);
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
      {searchable && (
        <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2 no-print">
          <div className="relative w-full sm:w-72">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={isServer ? serverSearchValue ?? '' : localSearch}
              onChange={(e) => {
                if (isServer && onServerSearchChange) {
                  onServerSearchChange(e.target.value);
                } else {
                  setLocalSearch(e.target.value);
                  setLocalPage(1);
                }
              }}
              placeholder={searchPlaceholder}
              className="w-full h-8 pl-8 pr-3 text-xs border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-teal-500"
            />
          </div>
          <span className="text-xs text-slate-500 font-mono-num">
            {totalCount.toLocaleString()} record{totalCount === 1 ? '' : 's'}
          </span>
        </div>
      )}

      <div className={`overflow-auto ${maxHeightClass}`}>
        <table className="w-full text-left border-collapse text-xs">
          <thead className="sticky top-0 z-10 bg-[#0F2744] text-white">
            <tr>
              {columns.map((col) => (
                <th
                  key={col.key}
                  style={col.width ? { width: col.width } : undefined}
                  className={`px-3 py-2.5 font-semibold tracking-wide whitespace-nowrap border-b border-slate-700 ${
                    col.align === 'right' ? 'text-right' : col.align === 'center' ? 'text-center' : 'text-left'
                  } ${col.sortable !== false ? 'cursor-pointer hover:bg-[#16365c] select-none' : ''}`}
                  onClick={() => col.sortable !== false && handleSort(col.key)}
                >
                  <span className="inline-flex items-center gap-1">
                    {col.header}
                    {sortKey === col.key &&
                      (sortDir === 'asc' ? <ArrowUp className="w-3 h-3 text-teal-300" /> : <ArrowDown className="w-3 h-3 text-teal-300" />)}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {displayRows.length === 0 ? (
              <tr>
                <td colSpan={columns.length} className="px-4 py-8 text-center text-slate-400">
                  {emptyMessage}
                </td>
              </tr>
            ) : (
              displayRows.map((row, idx) => {
                const hl = rowHighlight ? rowHighlight(row) : 'none';
                const hlClass =
                  hl === 'critical'
                    ? 'bg-rose-50/70 hover:bg-rose-100/60'
                    : hl === 'warning'
                    ? 'bg-amber-50/60 hover:bg-amber-100/50'
                    : 'hover:bg-slate-50';
                return (
                  <tr
                    key={rowKey(row, idx)}
                    onClick={() => onRowClick && onRowClick(row)}
                    className={`${hlClass} ${onRowClick ? 'cursor-pointer' : ''} transition-colors`}
                  >
                    {columns.map((col) => (
                      <td
                        key={col.key}
                        className={`px-3 py-2 whitespace-nowrap ${
                          col.align === 'right'
                            ? 'text-right font-mono-num'
                            : col.align === 'center'
                            ? 'text-center'
                            : 'text-left'
                        }`}
                      >
                        {col.render
                          ? col.render(row)
                          : String((row as Record<string, unknown>)[col.key] ?? '—')}
                      </td>
                    ))}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {totalPages > 1 && (
        <div className="px-4 py-2.5 border-t border-slate-200 bg-slate-50/70 flex items-center justify-between text-xs text-slate-600 no-print">
          <span>
            Page <strong>{effectivePage}</strong> of <strong>{totalPages}</strong>
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={effectivePage <= 1}
              onClick={() => (isServer ? onServerPageChange!(effectivePage - 1) : setLocalPage(effectivePage - 1))}
              className="px-2.5 py-1 rounded border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-40 inline-flex items-center gap-1"
            >
              <ChevronLeft className="w-3.5 h-3.5" /> Prev
            </button>
            {Array.from({ length: totalPages }, (_, index) => index + 1)
              .filter((pageNumber) => (
                totalPages <= 7 ||
                pageNumber === 1 ||
                pageNumber === totalPages ||
                Math.abs(pageNumber - effectivePage) <= 1
              ))
              .map((pageNumber, index, visiblePages) => (
                <React.Fragment key={pageNumber}>
                  {index > 0 && pageNumber - visiblePages[index - 1] > 1 && (
                    <span className="px-1 text-slate-400">...</span>
                  )}
                  <button
                    type="button"
                    onClick={() => (isServer ? onServerPageChange!(pageNumber) : setLocalPage(pageNumber))}
                    aria-current={pageNumber === effectivePage ? 'page' : undefined}
                    className={`min-w-7 px-2 py-1 rounded border ${
                      pageNumber === effectivePage
                        ? 'border-[#0F2744] bg-[#0F2744] text-white'
                        : 'border-slate-300 bg-white hover:bg-slate-50'
                    }`}
                  >
                    {pageNumber}
                  </button>
                </React.Fragment>
              ))}
            <button
              type="button"
              disabled={effectivePage >= totalPages}
              onClick={() => (isServer ? onServerPageChange!(effectivePage + 1) : setLocalPage(effectivePage + 1))}
              className="px-2.5 py-1 rounded border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-40 inline-flex items-center gap-1"
            >
              Next <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
