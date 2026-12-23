import React, { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  LabelList,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { X } from 'lucide-react';
import type { DashboardFilters, DashboardOverview, DeliveryTransaction } from '../types/dashboard';
import { DataTable, type ColumnDef } from '../components/DataTable';
import { fmtInt, fmtNum } from '../components/Formatters';

interface Props {
  data: DashboardOverview;
  transactions: DeliveryTransaction[];
  txTotal: number;
  txPage: number;
  txSearch: string;
  filters: DashboardFilters;
  onUpdateFilters: (next: DashboardFilters) => void;
  onTxPageChange: (page: number) => void;
  onTxSearchChange: (q: string) => void;
  onTxSortChange: (key: string, dir: 'asc' | 'desc') => void;
  onInspectDelivery: (row: DeliveryTransaction) => void;
  onEditDelivery?: (row: DeliveryTransaction) => void;
}

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function getMonthBounds(ym: string): { from: string; to: string } | null {
  const m = /^(\d{4})-(\d{2})$/.exec(ym.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  if (month < 1 || month > 12) return null;
  const lastDay = new Date(year, month, 0).getDate();
  return {
    from: `${m[1]}-${m[2]}-01`,
    to: `${m[1]}-${m[2]}-${String(lastDay).padStart(2, '0')}`,
  };
}

function formatMonthLabel(ym: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(ym.trim());
  if (!m) return ym;
  const yearNum = Number(m[1]);
  const monthName = MONTHS_SHORT[Number(m[2]) - 1] ?? m[2];
  if (yearNum < 2020) return `${ym} (Typo Year)`;
  return `${monthName} ${m[1]}`;
}

function formatDayShort(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!m) return iso;
  const mon = MONTHS_SHORT[Number(m[2]) - 1] ?? m[2];
  if (Number(m[1]) < 2020) return iso;
  return `${m[3]} ${mon}`;
}

function isTypoYearKey(key: string): boolean {
  const m = /^(\d{4})-/.exec(key.trim());
  return m ? Number(m[1]) < 2020 : false;
}

export const DeliveryAnalysis: React.FC<Props> = ({
  data,
  transactions,
  txTotal,
  txPage,
  txSearch,
  filters,
  onUpdateFilters,
  onTxPageChange,
  onTxSearchChange,
  onTxSortChange,
  onInspectDelivery,
  onEditDelivery,
}) => {
  const [granularity, setGranularity] = useState<'monthly' | 'weekly' | 'daily'>('monthly');
  const [metric, setMetric] = useState<'net_weight' | 'delivery_count'>('net_weight');
  const [hideTypoYear, setHideTypoYear] = useState<boolean>(true);

  const kpiMap = Object.fromEntries(data.kpis.map((k) => [k.key, k]));
  const totalWt = kpiMap.total_delivery_net_weight?.value ?? 0;
  const totalLoads = kpiMap.delivery_count?.value ?? 0;
  const totalBags = kpiMap.total_bags?.value ?? 0;

  const monthChoices = useMemo(() => {
    const raw =
      data.filter_options.months && data.filter_options.months.length > 0
        ? data.filter_options.months
        : data.delivery_trends.monthly.map((m) => m.month || '').filter(Boolean);
    const valid = raw.filter((m) => !isTypoYearKey(m)).sort();
    const typo = raw.filter((m) => isTypoYearKey(m)).sort();
    return [...valid, ...typo];
  }, [data.filter_options.months, data.delivery_trends.monthly]);

  const selectedMonth = useMemo(() => {
    if (!filters.date_from || !filters.date_to) return '';
    const ym = filters.date_from.slice(0, 7);
    const bounds = getMonthBounds(ym);
    if (bounds && filters.date_from === bounds.from && filters.date_to === bounds.to) {
      return ym;
    }
    return '';
  }, [filters.date_from, filters.date_to]);

  const selectedDay = useMemo(() => {
    if (filters.date_from && filters.date_to && filters.date_from === filters.date_to) {
      return filters.date_from;
    }
    return '';
  }, [filters.date_from, filters.date_to]);

  const handleMonthSelect = (ym: string) => {
    if (!ym) {
      onUpdateFilters({ ...filters, date_from: undefined, date_to: undefined });
      return;
    }
    const bounds = getMonthBounds(ym);
    if (bounds) {
      onUpdateFilters({ ...filters, date_from: bounds.from, date_to: bounds.to });
    }
  };

  const handleDayDrill = (isoDate: string) => {
    if (!isoDate) return;
    if (selectedDay === isoDate) {
      const ym = isoDate.slice(0, 7);
      const bounds = getMonthBounds(ym);
      onUpdateFilters({
        ...filters,
        date_from: bounds ? bounds.from : undefined,
        date_to: bounds ? bounds.to : undefined,
      });
      return;
    }
    onUpdateFilters({ ...filters, date_from: isoDate, date_to: isoDate });
  };

  const xKey = granularity === 'daily' ? 'date' : granularity === 'weekly' ? 'week_start' : 'month';

  const rawSeries =
    granularity === 'daily'
      ? data.delivery_trends.daily
      : granularity === 'weekly'
      ? data.delivery_trends.weekly
      : data.delivery_trends.monthly;

  const hasTypoInSeries = useMemo(
    () => rawSeries.some((pt) => isTypoYearKey(String((pt as unknown as Record<string, unknown>)[xKey] ?? ''))),
    [rawSeries, xKey]
  );

  const chartSeries = useMemo(() => {
    const filtered = rawSeries.filter((pt) => {
      const k = String((pt as unknown as Record<string, unknown>)[xKey] ?? '');
      if (hideTypoYear && !isTypoYearKey(selectedMonth) && !isTypoYearKey(selectedDay)) {
        return !isTypoYearKey(k);
      }
      return true;
    });
    return filtered.map((pt) => {
      const rawKey = String((pt as unknown as Record<string, unknown>)[xKey] ?? '');
      const displayLabel =
        granularity === 'monthly' ? formatMonthLabel(rawKey) : formatDayShort(rawKey);
      return {
        ...pt,
        rawKey,
        displayLabel,
        displayValue: metric === 'net_weight' ? Math.round(pt.net_weight) : pt.delivery_count,
      };
    });
  }, [rawSeries, xKey, hideTypoYear, selectedMonth, selectedDay, granularity, metric]);

  const cols: ColumnDef<DeliveryTransaction>[] = [
    { key: 'effective_date', header: 'Date', render: (r) => r.effective_date || 'No Date' },
    { key: 'warehouse_id', header: 'Warehouse' },
    {
      key: 'party_canonical',
      header: 'Customer Name',
      render: (r) => (
        <span className="inline-flex items-center gap-1.5 font-medium text-slate-800">
          <span>{r.party_canonical}</span>
          {r.entry_source === 'MANUAL_DASHBOARD' && (
            <span className="w-1.5 h-1.5 rounded-full bg-teal-500 inline-block" title="Added in dashboard" />
          )}
          {r.entry_source === 'DASHBOARD_OVERRIDE' && (
            <span className="w-1.5 h-1.5 rounded-full bg-amber-500 inline-block" title="Edited in dashboard" />
          )}
          {r.approval_status === 'PENDING_APPROVAL' && (
            <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-semibold">Draft</span>
          )}
        </span>
      ),
    },
    { key: 'truck_canonical', header: 'Truck No.', render: (r) => <span className="font-mono-num">{r.truck_canonical}</span> },
    { key: 'bag_count', header: 'Bags', align: 'right', render: (r) => fmtInt(r.bag_count) },
    { key: 'net_weight', header: 'Weight (MT)', align: 'right', render: (r) => <span className="font-mono-num font-semibold">{fmtNum(r.net_weight, 2)}</span> },
    ...(onEditDelivery
      ? [
          {
            key: 'actions',
            header: 'Action',
            align: 'center' as const,
            sortable: false,
            render: (r: DeliveryTransaction) => (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onEditDelivery(r);
                }}
                className="text-xs font-semibold text-teal-700 hover:text-teal-900 hover:underline"
              >
                Edit
              </button>
            ),
          },
        ]
      : []),
  ];

  const metricLabel = metric === 'net_weight' ? 'Dispatched (MT)' : 'Truck Loads';

  return (
    <div className="space-y-4">
      {/* 3 Calm Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs">
          <div className="text-xs font-medium text-slate-500">
            Total Dispatched{selectedMonth ? ` (${formatMonthLabel(selectedMonth)})` : ''}
          </div>
          <div className="text-2xl font-bold font-mono-num text-[#0F2744] mt-1">{fmtNum(totalWt, 2)} MT</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs">
          <div className="text-xs font-medium text-slate-500">
            Total Truck Loads{selectedMonth ? ` (${formatMonthLabel(selectedMonth)})` : ''}
          </div>
          <div className="text-2xl font-bold font-mono-num text-[#0F2744] mt-1">{fmtInt(totalLoads)}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs">
          <div className="text-xs font-medium text-slate-500">
            Total Bags{selectedMonth ? ` (${formatMonthLabel(selectedMonth)})` : ''}
          </div>
          <div className="text-2xl font-bold font-mono-num text-[#0F2744] mt-1">{fmtInt(totalBags)}</div>
        </div>
      </div>

      {/* Dispatches Chart with Shared 1-Way Month Filter */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-[#0F2744]">
              Dispatches Over Time ({metric === 'net_weight' ? 'MT' : 'Trucks'})
              {selectedMonth ? ` — ${formatMonthLabel(selectedMonth)}` : ''}
            </h3>
            <p className="text-[11px] text-slate-500">
              {granularity === 'daily'
                ? 'Click any day point to filter the truck table below to that date.'
                : granularity === 'monthly'
                ? 'Click any month bar or pick a Month on the right to filter Weekly, Daily & Trucks.'
                : 'Weekly totals for the selected Month filter.'}
              {data.date_coverage.undated_rows > 0 && (
                <span>
                  {' '}
                  • Showing {fmtInt(data.date_coverage.dated_rows)} dated loads ({fmtInt(data.date_coverage.undated_rows)} undated)
                </span>
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 no-print">
            {/* 1-Way Month Filter */}
            <select
              aria-label="Filter by Month"
              value={selectedMonth}
              onChange={(e) => handleMonthSelect(e.target.value)}
              className="text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 focus:outline-none focus:ring-2 focus:ring-teal-500"
            >
              <option value="">All Months</option>
              {monthChoices.map((ym) => (
                <option key={ym} value={ym}>
                  {formatMonthLabel(ym)}
                </option>
              ))}
            </select>

            {selectedDay && (
              <button
                type="button"
                onClick={() => handleDayDrill(selectedDay)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-teal-50 text-teal-800 border border-teal-200 hover:bg-teal-100"
                title="Clear single day filter"
              >
                <span>Day: {formatDayShort(selectedDay)}</span>
                <X className="w-3.5 h-3.5" />
              </button>
            )}

            {/* Metric Toggle: MT | Trucks */}
            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setMetric('net_weight')}
                className={`px-2.5 py-1 rounded-md font-medium ${
                  metric === 'net_weight' ? 'bg-white text-[#0F2744] shadow-2xs' : 'text-slate-600'
                }`}
              >
                MT
              </button>
              <button
                type="button"
                onClick={() => setMetric('delivery_count')}
                className={`px-2.5 py-1 rounded-md font-medium ${
                  metric === 'delivery_count' ? 'bg-white text-[#0F2744] shadow-2xs' : 'text-slate-600'
                }`}
              >
                Trucks
              </button>
            </div>

            {/* Granularity Toggle: Monthly | Weekly | Daily */}
            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs">
              {(['monthly', 'weekly', 'daily'] as const).map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => setGranularity(g)}
                  className={`px-3 py-1 rounded-md font-medium capitalize ${
                    granularity === g ? 'bg-[#0F2744] text-white' : 'text-slate-600'
                  }`}
                >
                  {g}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="h-64">
          {chartSeries.length === 0 ? (
            <div className="h-full flex items-center justify-center text-xs text-slate-400">
              No dated deliveries found for this selection.
            </div>
          ) : granularity === 'daily' ? (
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart
                data={chartSeries}
                margin={{ top: 14, right: 16, left: 4, bottom: 4 }}
                onClick={(state: unknown) => {
                  const s = state as { activePayload?: Array<{ payload?: { rawKey?: string } }> } | null;
                  const clickedDate = s?.activePayload?.[0]?.payload?.rawKey;
                  if (clickedDate) handleDayDrill(clickedDate);
                }}
              >
                <defs>
                  <linearGradient id="dispatchDailyFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#0D9488" stopOpacity={0.28} />
                    <stop offset="95%" stopColor="#0D9488" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis dataKey="displayLabel" tick={{ fontSize: 11, fill: '#475569' }} minTickGap={16} />
                <YAxis tick={{ fontSize: 11, fill: '#475569' }} width={52} />
                <Tooltip
                  formatter={(v: unknown) => [
                    metric === 'net_weight' ? `${fmtNum(Number(v), 2)} MT` : `${fmtInt(Number(v))} trucks`,
                    metricLabel,
                  ]}
                  labelFormatter={(_, payload) => {
                    const p = payload?.[0]?.payload as { rawKey?: string; delivery_count?: number; bags?: number } | undefined;
                    if (!p) return '';
                    return `${formatDayShort(p.rawKey || '')} • ${fmtInt(p.delivery_count)} trucks • ${fmtInt(p.bags)} bags`;
                  }}
                  contentStyle={{ fontSize: '12px', borderRadius: '8px' }}
                />
                <Area
                  type="monotone"
                  dataKey={metric}
                  name={metricLabel}
                  stroke="#0D9488"
                  strokeWidth={2.5}
                  fill="url(#dispatchDailyFill)"
                  dot={{ r: chartSeries.length <= 35 ? 3.5 : 2, fill: '#0D9488', stroke: '#ffffff', strokeWidth: 1.5 }}
                  activeDot={{ r: 6, fill: '#0F2744', cursor: 'pointer' }}
                />
              </AreaChart>
            </ResponsiveContainer>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={chartSeries}
                margin={{ top: 20, right: 16, left: 4, bottom: 4 }}
                onClick={(state: unknown) => {
                  if (granularity !== 'monthly') return;
                  const s = state as { activePayload?: Array<{ payload?: { rawKey?: string } }> } | null;
                  const clickedMonth = s?.activePayload?.[0]?.payload?.rawKey;
                  if (clickedMonth) {
                    handleMonthSelect(selectedMonth === clickedMonth ? '' : clickedMonth);
                  }
                }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis dataKey="displayLabel" tick={{ fontSize: 11, fill: '#475569' }} />
                <YAxis tick={{ fontSize: 11, fill: '#475569' }} width={52} />
                <Tooltip
                  formatter={(v: unknown) => [
                    metric === 'net_weight' ? `${fmtNum(Number(v), 2)} MT` : `${fmtInt(Number(v))} trucks`,
                    metricLabel,
                  ]}
                  labelFormatter={(_, payload) => {
                    const p = payload?.[0]?.payload as { displayLabel?: string; delivery_count?: number; bags?: number } | undefined;
                    if (!p) return '';
                    return `${p.displayLabel} • ${fmtInt(p.delivery_count)} loads • ${fmtInt(p.bags)} bags`;
                  }}
                  contentStyle={{ fontSize: '12px', borderRadius: '8px' }}
                />
                <Bar
                  dataKey={metric}
                  name={metricLabel}
                  fill="#0D9488"
                  radius={[4, 4, 0, 0]}
                  maxBarSize={60}
                  cursor={granularity === 'monthly' ? 'pointer' : 'default'}
                >
                  {chartSeries.length <= 16 && (
                    <LabelList
                      dataKey="displayValue"
                      position="top"
                      formatter={(val: unknown) => fmtInt(Number(val ?? 0))}
                      style={{ fontSize: '10px', fill: '#0F2744', fontWeight: 600 }}
                    />
                  )}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>

        {(hasTypoInSeries || !hideTypoYear) && !isTypoYearKey(selectedMonth) && !isTypoYearKey(selectedDay) && (
          <div className="flex items-center justify-end text-[11px] text-slate-500">
            <button
              type="button"
              onClick={() => setHideTypoYear((v) => !v)}
              className="hover:text-[#0F2744] underline"
            >
              {hideTypoYear ? '1 typo-year date (0205-09) hidden • Show anyway' : 'Hide typo-year date (0205-09)'}
            </button>
          </div>
        )}
      </div>

      {/* Full Server-Paginated Truck Dispatches Table */}
      <DataTable
        rows={transactions}
        columns={cols}
        rowKey={(r) => r.delivery_id}
        onRowClick={onInspectDelivery}
        searchPlaceholder="Search customer, truck, or warehouse..."
        serverTotal={txTotal}
        serverPage={txPage}
        serverPageSize={50}
        onServerPageChange={onTxPageChange}
        serverSearchValue={txSearch}
        onServerSearchChange={onTxSearchChange}
        onServerSortChange={onTxSortChange}
        emptyMessage="No deliveries found for the selected month/filters."
      />
    </div>
  );
};
