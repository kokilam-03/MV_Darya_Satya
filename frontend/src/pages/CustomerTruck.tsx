import React, { useState } from 'react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  CustomerRank,
  DashboardFilters,
  DashboardOverview,
  TruckRank,
} from '../types/dashboard';
import { DataTable, type ColumnDef } from '../components/DataTable';
import { fmtInt, fmtNum } from '../components/Formatters';

interface Props {
  data: DashboardOverview;
  filters: DashboardFilters;
  onUpdateFilters: (next: DashboardFilters) => void;
}

export const CustomerTruck: React.FC<Props> = ({ data, filters, onUpdateFilters }) => {
  const [includeBatchTrucks, setIncludeBatchTrucks] = useState(false);
  const filteredTrucks = includeBatchTrucks
    ? data.top_trucks
    : data.top_trucks.filter((t) => !t.is_batch_dispatch);

  const top12Customers = data.top_customers.slice(0, 12);
  const top12Trucks = filteredTrucks.slice(0, 12);
  const leadIndividualTruck = data.top_trucks.find((t) => !t.is_batch_dispatch) || data.top_trucks[0];

  const custCols: ColumnDef<CustomerRank>[] = [
    { key: 'rank', header: '#', align: 'right', width: '48px' },
    { key: 'party', header: 'Party / Customer Name' },
    { key: 'delivery_count', header: 'Deliveries', align: 'right', render: (r) => fmtInt(r.delivery_count) },
    { key: 'bags', header: 'Bags', align: 'right', render: (r) => fmtInt(r.bags) },
    { key: 'net_weight', header: `Net Wt (${data.import_meta.unit_display})`, align: 'right', render: (r) => fmtNum(r.net_weight, 2) },
    { key: 'avg_load', header: 'Avg Load', align: 'right', render: (r) => fmtNum(r.avg_load, 2) },
    { key: 'share_pct', header: 'Share %', align: 'right', render: (r) => `${fmtNum(r.share_pct, 1)}%` },
    { key: 'cumulative_pct', header: 'Cum %', align: 'right', render: (r) => `${fmtNum(r.cumulative_pct, 1)}%` },
  ];

  const truckCols: ColumnDef<TruckRank>[] = [
    { key: 'rank', header: '#', align: 'right', width: '48px' },
    { key: 'truck', header: 'Truck / Dispatch Label' },
    {
      key: 'is_batch_dispatch',
      header: 'Type',
      render: (r) => (
        <span
          className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border ${
            r.is_batch_dispatch
              ? 'bg-amber-50 text-amber-800 border-amber-200'
              : 'bg-teal-50 text-teal-800 border-teal-200'
          }`}
        >
          {r.is_batch_dispatch ? 'Batch / FCL' : 'Plate'}
        </span>
      ),
    },
    { key: 'trip_count', header: 'Trips', align: 'right', render: (r) => fmtInt(r.trip_count) },
    { key: 'bags', header: 'Bags', align: 'right', render: (r) => fmtInt(r.bags) },
    { key: 'net_weight', header: `Net Wt (${data.import_meta.unit_display})`, align: 'right', render: (r) => fmtNum(r.net_weight, 2) },
    { key: 'avg_load', header: 'Avg Load', align: 'right', render: (r) => fmtNum(r.avg_load, 2) },
    { key: 'unique_parties', header: 'Parties', align: 'right', render: (r) => fmtInt(r.unique_parties) },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-bold text-[#0F2744]">Top Customers &amp; Truck Usage</h2>
          <p className="text-xs text-slate-500">
            Click any customer or truck row to filter dashboard totals.
          </p>
        </div>
        <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-xs text-slate-700 cursor-pointer no-print">
          <input
            type="checkbox"
            checked={includeBatchTrucks}
            onChange={(e) => setIncludeBatchTrucks(e.target.checked)}
            className="rounded border-slate-300 text-teal-600"
          />
          <span>Include batch loads (e.g. 63 TRUCKS, 15 FCL) in Truck chart</span>
        </label>
      </div>

      {/* Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs">
          <div className="text-[10px] uppercase font-semibold text-slate-400">Active Customers</div>
          <div className="text-2xl font-bold font-mono-num text-[#0F2744] mt-1">{data.top_customers.length}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs">
          <div className="text-[10px] uppercase font-semibold text-slate-400">Top Customer Share</div>
          <div className="text-2xl font-bold font-mono-num text-teal-700 mt-1">
            {data.top_customers[0] ? `${fmtNum(data.top_customers[0].share_pct, 1)}%` : '0%'}
          </div>
          <div className="text-[11px] text-slate-500 truncate">{data.top_customers[0]?.party || '—'}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs">
          <div className="text-[10px] uppercase font-semibold text-slate-400">Top 5 Concentration</div>
          <div className="text-2xl font-bold font-mono-num text-[#0F2744] mt-1">
            {data.top_customers[4]
              ? `${fmtNum(data.top_customers[4].cumulative_pct, 1)}%`
              : data.top_customers.length
              ? `${fmtNum(data.top_customers[data.top_customers.length - 1].cumulative_pct, 1)}%`
              : '0%'}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs">
          <div className="text-[10px] uppercase font-semibold text-slate-400">Active Trucks &amp; Batches</div>
          <div className="text-2xl font-bold font-mono-num text-[#0F2744] mt-1">{data.top_trucks.length}</div>
          <div className="text-[11px] text-slate-500 truncate">
            Lead Plate: {leadIndividualTruck?.truck || '—'} ({leadIndividualTruck?.trip_count || 0} trips)
          </div>
        </div>
      </div>

      {/* Pareto & Truck Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs">
          <h3 className="text-sm font-bold text-[#0F2744] mb-1">Top 12 Customers</h3>
          <p className="text-[11px] text-slate-500 mb-3">Dispatched weight &amp; share %</p>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={top12Customers} margin={{ top: 8, right: 12, left: 0, bottom: 32 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis
                  dataKey="party"
                  tick={{ fontSize: 9 }}
                  angle={-25}
                  textAnchor="end"
                  interval={0}
                  tickFormatter={(v: string) => (v.length > 14 ? `${v.slice(0, 13)}…` : v)}
                />
                <YAxis yAxisId="left" tick={{ fontSize: 10 }} width={52} />
                <YAxis yAxisId="right" orientation="right" domain={[0, 100]} tick={{ fontSize: 10 }} width={38} />
                <Tooltip contentStyle={{ fontSize: '11px', borderRadius: '8px' }} />
                <Legend wrapperStyle={{ fontSize: '11px' }} />
                <Bar yAxisId="left" dataKey="net_weight" name={`Net Wt (${data.import_meta.unit_display})`} fill="#0D9488" radius={[3, 3, 0, 0]} />
                <Line yAxisId="right" type="monotone" dataKey="cumulative_pct" name="Cumulative %" stroke="#0F2744" strokeWidth={2} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs">
          <h3 className="text-sm font-bold text-[#0F2744] mb-1">
            Top 12 {includeBatchTrucks ? 'Trucks & FCL Batches' : 'Individual Trucks'} — Volume &amp; Trips
          </h3>
          <p className="text-[11px] text-slate-500 mb-3">Trimmed canonical plate numbers</p>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={top12Trucks} margin={{ top: 8, right: 12, left: 0, bottom: 32 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="truck" tick={{ fontSize: 9 }} angle={-25} textAnchor="end" interval={0} />
                <YAxis yAxisId="left" tick={{ fontSize: 10 }} width={48} />
                <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 10 }} width={36} />
                <Tooltip contentStyle={{ fontSize: '11px', borderRadius: '8px' }} />
                <Legend wrapperStyle={{ fontSize: '11px' }} />
                <Bar yAxisId="left" dataKey="net_weight" name={`Net Wt (${data.import_meta.unit_display})`} fill="#1E3A5F" radius={[3, 3, 0, 0]} />
                <Line yAxisId="right" type="monotone" dataKey="trip_count" name="Trips" stroke="#F59E0B" strokeWidth={2} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Rankings Tables */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <div className="space-y-2">
          <h3 className="text-sm font-bold text-[#0F2744]">Customer Ranking (Click row to filter)</h3>
          <DataTable
            rows={data.top_customers}
            columns={custCols}
            rowKey={(r) => r.party}
            onRowClick={(r) =>
              onUpdateFilters({ ...filters, party: filters.party === r.party ? undefined : r.party })
            }
            pageSize={15}
            searchPlaceholder="Search customer..."
          />
        </div>
        <div className="space-y-2">
          <h3 className="text-sm font-bold text-[#0F2744]">Truck &amp; Batch Dispatch Ranking (Click row to filter)</h3>
          <DataTable
            rows={data.top_trucks}
            columns={truckCols}
            rowKey={(r) => r.truck}
            onRowClick={(r) =>
              onUpdateFilters({ ...filters, truck: filters.truck === r.truck ? undefined : r.truck })
            }
            pageSize={15}
            searchPlaceholder="Search truck plate or FCL..."
          />
        </div>
      </div>
    </div>
  );
};
