import React from 'react';
import { Pencil } from 'lucide-react';
import type { DeliveryTransaction } from '../types/dashboard';
import { DataTable, type ColumnDef } from '../components/DataTable';
import { fmtInt, fmtNum } from '../components/Formatters';
import { EntrySourceBadge } from '../components/EntrySourceBadge';

interface Props {
  rows: DeliveryTransaction[];
  total: number;
  page: number;
  pageSize: number;
  search: string;
  includeNonCanonical: boolean;
  unitDisplay: string;
  onPageChange: (page: number) => void;
  onSearchChange: (q: string) => void;
  onSortChange: (key: string, dir: 'asc' | 'desc') => void;
  onToggleNonCanonical: (val: boolean) => void;
  onInspectDelivery: (row: DeliveryTransaction) => void;
  onEditDelivery?: (row: DeliveryTransaction) => void;
}

export const TransactionExplorer: React.FC<Props> = ({
  rows,
  total,
  page,
  pageSize,
  search,
  includeNonCanonical,
  unitDisplay,
  onPageChange,
  onSearchChange,
  onSortChange,
  onToggleNonCanonical,
  onInspectDelivery,
  onEditDelivery,
}) => {
  const cols: ColumnDef<DeliveryTransaction>[] = [
    { key: 'source_sheet', header: 'Source Sheet' },
    { key: 'source_row', header: 'Excel Row', align: 'right' },
    { key: 'serial_no', header: 'S.NO.', align: 'right' },
    {
      key: 'effective_date',
      header: 'Effective Date',
      render: (r) =>
        r.effective_date ? (
          <span className="font-mono-num">{r.effective_date}</span>
        ) : (
          <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-semibold">
            UNDATED
          </span>
        ),
    },
    { key: 'date_status', header: 'Date Status' },
    { key: 'warehouse_id', header: 'Warehouse' },
    {
      key: 'truck_canonical',
      header: 'Truck No.',
      render: (r) => <span className="font-mono-num">{r.truck_canonical}</span>,
    },
    { key: 'party_canonical', header: 'Party Name' },
    { key: 'bag_count', header: 'No. of Bags', align: 'right', render: (r) => fmtInt(r.bag_count) },
    {
      key: 'net_weight',
      header: `Net Weight (${unitDisplay})`,
      align: 'right',
      render: (r) => fmtNum(r.net_weight, 2),
    },
    {
      key: 'validation_status',
      header: 'Status',
      render: (r) => (
        <span
          className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border ${
            r.validation_status === 'ACCEPTED'
              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
              : 'bg-amber-50 text-amber-800 border-amber-200'
          }`}
        >
          {r.validation_status}
        </span>
      ),
    },
    {
      key: 'entry_source',
      header: 'Source',
      render: (r) => (
        <EntrySourceBadge
          entrySource={r.entry_source}
          approvalStatus={r.approval_status}
          pendingEdit={r.pending_edit}
        />
      ),
    },
    ...(onEditDelivery
      ? [
          {
            key: 'actions',
            header: 'Action',
            align: 'center' as const,
            render: (r: DeliveryTransaction) => (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onEditDelivery(r);
                }}
                className="px-2 py-1 rounded border border-slate-300 bg-white hover:bg-slate-100 text-[11px] font-semibold text-[#0F2744] inline-flex items-center gap-1"
              >
                <Pencil className="w-3 h-3 text-teal-600" />
                Edit
              </button>
            ),
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-[#0F2744]">All Truck Delivery Records</h2>
          <p className="text-xs text-slate-500">
            Search any truck or buyer row and click Edit to update details.
          </p>
        </div>
        <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-xs text-slate-700 cursor-pointer no-print">
          <input
            type="checkbox"
            checked={includeNonCanonical}
            onChange={(e) => onToggleNonCanonical(e.target.checked)}
            className="rounded border-slate-300 text-teal-600"
          />
          <span>Show all Excel sheets together</span>
        </label>
      </div>

      <DataTable
        rows={rows}
        columns={cols}
        rowKey={(r) => r.delivery_id}
        onRowClick={onInspectDelivery}
        rowHighlight={(r) => (r.validation_flags.length > 0 ? 'warning' : 'none')}
        serverTotal={total}
        serverPage={page}
        serverPageSize={pageSize}
        onServerPageChange={onPageChange}
        serverSearchValue={search}
        onServerSearchChange={onSearchChange}
        onServerSortChange={onSortChange}
        searchPlaceholder="Search party, truck, sheet, S.NO..."
        maxHeightClass="max-h-[600px]"
      />
    </div>
  );
};
