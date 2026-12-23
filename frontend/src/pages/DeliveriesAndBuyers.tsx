import React, { useCallback, useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { fetchPendingEntries } from '../api/client';
import type {
  DashboardFilters,
  DashboardOverview,
  DeliveryTransaction,
  PendingEntriesQueue,
  UserRole,
} from '../types/dashboard';
import { DeliveryAnalysis } from './DeliveryAnalysis';
import { WarehousePerformance } from './WarehousePerformance';
import { CustomerTruck } from './CustomerTruck';
import { DeliveryEntryModal } from '../components/DeliveryEntryModal';
import { PendingDraftBanner } from '../components/EntrySourceBadge';

const DispatchRequestCard: React.FC<{
  request: Record<string, any>;
  onChanged: () => void;
}> = ({ request, onChanged }) => {
  const [approvedQty, setApprovedQty] = useState(String(request.requested_qty || ''));
  const [truckNo, setTruckNo] = useState('');
  const [plannedQty, setPlannedQty] = useState('');
  const [dispatchDate, setDispatchDate] = useState(new Date().toISOString().slice(0, 10));
  const [dispatchTime, setDispatchTime] = useState('');
  const [exitTime, setExitTime] = useState('');
  const [error, setError] = useState('');
  const [editingDispatchId, setEditingDispatchId] = useState('');
  const [editTruckNo, setEditTruckNo] = useState('');
  const [editPlannedQty, setEditPlannedQty] = useState('');
  const [editDispatchDate, setEditDispatchDate] = useState('');
  const [editDispatchTime, setEditDispatchTime] = useState('');
  const [editExitTime, setEditExitTime] = useState('');

  const approve = async () => {
    setError('');
    const res = await fetch(`/api/dispatch-requests/${request.request_id}/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ approved_qty: approvedQty }),
    });
    if (!res.ok) {
      setError((await res.json()).detail || 'Approval failed.');
      return;
    }
    onChanged();
  };

  const addTruck = async () => {
    setError('');
    const res = await fetch(`/api/dispatch-requests/${request.request_id}/trucks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        truck_no: truckNo,
        planned_qty: plannedQty,
        dispatch_date: dispatchDate,
        dispatch_time: dispatchTime,
        exit_time: exitTime,
      }),
    });
    if (!res.ok) {
      setError((await res.json()).detail || 'Unable to add truck.');
      return;
    }
    setTruckNo('');
    setPlannedQty('');
    onChanged();
  };

  const plannedTotal = (request.trucks || []).reduce(
    (sum: number, truck: Record<string, any>) => sum + Number(truck.planned_qty || 0),
    0
  );
  const dispatchedTotal = (request.trucks || []).reduce(
    (sum: number, truck: Record<string, any>) => sum + Number(truck.loaded_qty || 0),
    0
  );

  const confirmLoading = async (dispatchId: string) => {
    setError('');
    const res = await fetch(`/api/dispatch-trucks/${dispatchId}/load`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    if (!res.ok) {
      setError((await res.json()).detail || 'Unable to confirm loading.');
      return;
    }
    onChanged();
  };

  const startEdit = (truck: Record<string, any>) => {
    setEditingDispatchId(String(truck.dispatch_id));
    setEditTruckNo(String(truck.truck_no || ''));
    setEditPlannedQty(String(truck.planned_qty || ''));
    setEditDispatchDate(String(truck.dispatch_date || dispatchDate));
    setEditDispatchTime(String(truck.dispatch_time || ''));
    setEditExitTime(String(truck.exit_time || ''));
  };

  const saveEdit = async (dispatchId: string) => {
    setError('');
    const res = await fetch(`/api/dispatch-trucks/${dispatchId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        truck_no: editTruckNo,
        planned_qty: editPlannedQty,
        dispatch_date: editDispatchDate,
        dispatch_time: editDispatchTime,
        exit_time: editExitTime,
      }),
    });
    if (!res.ok) {
      setError((await res.json()).detail || 'Unable to update truck.');
      return;
    }
    setEditingDispatchId('');
    onChanged();
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="text-sm font-bold text-slate-900">{request.request_no}</div>
          <div className="text-xs text-slate-500">
            {request.company_name} • {request.customer_name} • {request.product_name}
          </div>
        </div>
        <span className="rounded-full bg-amber-50 px-2.5 py-1 text-[11px] font-bold text-amber-700">
          {request.status}
        </span>
      </div>
      <div className="grid gap-2 text-xs md:grid-cols-4">
        <div>Requested: <b>{request.requested_qty} MT</b></div>
        <div>Approved: <b>{request.approved_qty || 0} MT</b></div>
        <div>Planned trucks: <b>{plannedTotal} MT</b></div>
        <div>Dispatched: <b>{dispatchedTotal} MT</b></div>
        <div className="md:col-span-4">Warehouse: <b>{request.warehouse_id || 'Not set'}</b></div>
      </div>
      {error && <div className="rounded bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</div>}
      {request.status === 'PENDING_APPROVAL' ? (
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs text-slate-600">Approved quantity (MT)
            <input type="number" value={approvedQty} onChange={(e) => setApprovedQty(e.target.value)} className="mt-1 block h-9 w-40 rounded border border-slate-300 px-2" />
          </label>
          <button type="button" onClick={approve} className="h-9 rounded bg-emerald-600 px-3 text-xs font-semibold text-white">Approve request</button>
        </div>
      ) : (
        <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-[1fr_160px_150px_150px_150px_auto]">
          <label className="text-xs text-slate-600">Truck number
            <input value={truckNo} onChange={(e) => setTruckNo(e.target.value)} placeholder="e.g. MH-01-1234" className="mt-1 h-9 w-full rounded border border-slate-300 px-3 text-xs" />
          </label>
          <label className="text-xs text-slate-600">Load (MT)
            <input type="number" value={plannedQty} onChange={(e) => setPlannedQty(e.target.value)} placeholder="Quantity to load" className="mt-1 h-9 w-full rounded border border-slate-300 px-3 text-xs" />
          </label>
          <input type="date" value={dispatchDate} onChange={(e) => setDispatchDate(e.target.value)} className="h-9 rounded border border-slate-300 px-2 text-xs" />
          <input type="time" value={dispatchTime} onChange={(e) => setDispatchTime(e.target.value)} className="h-9 rounded border border-slate-300 px-2 text-xs" />
          <input type="time" value={exitTime} onChange={(e) => setExitTime(e.target.value)} className="h-9 rounded border border-slate-300 px-2 text-xs" />
          <button type="button" onClick={addTruck} className="h-9 rounded bg-[#0F2744] px-3 text-xs font-semibold text-white">Add truck</button>
        </div>
      )}
      {(request.trucks || []).length > 0 && (
        <div className="border-t border-slate-100 pt-3 text-xs space-y-1">
          {(request.trucks || []).map((truck: Record<string, any>) => (
            <div key={String(truck.dispatch_id)} className="flex flex-wrap items-center justify-between gap-2">
              {editingDispatchId === String(truck.dispatch_id) ? (
                <div className="flex flex-wrap items-center gap-2">
                  <input value={editTruckNo} onChange={(e) => setEditTruckNo(e.target.value)} placeholder="Truck number" className="h-8 rounded border border-slate-300 px-2" />
                  <input type="number" value={editPlannedQty} onChange={(e) => setEditPlannedQty(e.target.value)} placeholder="Quantity MT" className="h-8 w-28 rounded border border-slate-300 px-2" />
                  <input type="date" value={editDispatchDate} onChange={(e) => setEditDispatchDate(e.target.value)} className="h-8 rounded border border-slate-300 px-2" />
                  <input type="time" value={editDispatchTime} onChange={(e) => setEditDispatchTime(e.target.value)} className="h-8 rounded border border-slate-300 px-2" />
                  <input type="time" value={editExitTime} onChange={(e) => setEditExitTime(e.target.value)} className="h-8 rounded border border-slate-300 px-2" />
                  <button type="button" onClick={() => saveEdit(String(truck.dispatch_id))} className="h-8 rounded bg-sky-600 px-2 text-[11px] font-semibold text-white">Save</button>
                  <button type="button" onClick={() => setEditingDispatchId('')} className="h-8 rounded border border-slate-300 px-2 text-[11px] font-semibold text-slate-600">Cancel</button>
                </div>
              ) : (
                <span>
                  {truck.dispatch_no} • {truck.truck_no}
                  {truck.dispatch_date ? ` • ${truck.dispatch_date}` : ''}
                  {truck.dispatch_time ? ` • ${truck.dispatch_time}` : ''}
                  {truck.exit_time ? ` • Exit ${truck.exit_time}` : ''}
                </span>
              )}
              <div className="flex items-center gap-2">
                <b>{truck.loaded_qty || 0}/{truck.planned_qty} MT • {truck.status}</b>
                {truck.status !== 'LOADED' && (
                  <button type="button" onClick={() => confirmLoading(String(truck.dispatch_id))} className="h-8 rounded bg-emerald-600 px-2 text-[11px] font-semibold text-white">
                    Confirm loading ({truck.planned_qty} MT)
                  </button>
                )}
                <button type="button" onClick={() => startEdit(truck)} className="h-8 rounded border border-slate-300 px-2 text-[11px] font-semibold text-slate-700">
                  Edit
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

interface Props {
  data: DashboardOverview;
  transactions: DeliveryTransaction[];
  txTotal: number;
  txPage: number;
  txSearch: string;
  filters: DashboardFilters;
  role: UserRole;
  onUpdateFilters: (next: DashboardFilters) => void;
  onTxPageChange: (page: number) => void;
  onTxSearchChange: (q: string) => void;
  onTxSortChange: (key: string, dir: 'asc' | 'desc') => void;
  onInspectDelivery: (row: DeliveryTransaction) => void;
  onDataChanged: () => void;
  initialRequestTab?: boolean;
}

export const DeliveriesAndBuyers: React.FC<Props> = ({
  data,
  transactions,
  txTotal,
  txPage,
  txSearch,
  filters,
  role,
  onUpdateFilters,
  onTxPageChange,
  onTxSearchChange,
  onTxSortChange,
  onInspectDelivery,
  onDataChanged,
  initialRequestTab = false,
}) => {
  const [tab, setTab] = useState<'trends' | 'warehouses' | 'customers' | 'requests'>(
    initialRequestTab ? 'requests' : 'trends'
  );
  const [dispatchRequests, setDispatchRequests] = useState<Array<Record<string, any>>>([]);
  const [dispatchError, setDispatchError] = useState('');
  const [pendingQueue, setPendingQueue] = useState<PendingEntriesQueue | null>(null);
  const [entryModal, setEntryModal] = useState<{ open: boolean; row: DeliveryTransaction | null }>({
    open: false,
    row: null,
  });

  const loadPending = useCallback(async () => {
    try {
      const q = await fetchPendingEntries(data.import_meta.file_id);
      setPendingQueue(q);
    } catch {
      // ignore
    }
  }, [data.import_meta.file_id]);

  useEffect(() => {
    loadPending();
  }, [loadPending]);

  const loadDispatchRequests = useCallback(() => {
    fetch('/api/dispatch-requests')
      .then((res) => res.ok ? res.json() : Promise.reject())
      .then((data) => setDispatchRequests(data.requests || []))
      .catch(() => setDispatchError('Unable to load dispatch requests.'));
  }, []);

  useEffect(() => {
    if (tab === 'requests') loadDispatchRequests();
  }, [tab, loadDispatchRequests]);

  const handleSaved = () => {
    loadPending();
    onDataChanged();
  };

  const canEnter = role !== 'Management';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#0F2744]">Deliveries &amp; Buyers</h1>
          <p className="text-xs text-slate-500">
            Track dispatch volume over time, compare the 3 warehouses, and review top customers and trucks.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 no-print">
          <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1 shadow-2xs">
            <button
              type="button"
              onClick={() => setTab('trends')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                tab === 'trends' ? 'bg-[#0F2744] text-white' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Dispatch Trends
            </button>
            <button
              type="button"
              onClick={() => setTab('warehouses')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                tab === 'warehouses' ? 'bg-[#0F2744] text-white' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              3 Warehouses
            </button>
            <button
              type="button"
              onClick={() => setTab('customers')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                tab === 'customers' ? 'bg-[#0F2744] text-white' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Customers &amp; Trucks
            </button>
            <button
              type="button"
              onClick={() => setTab('requests')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                tab === 'requests' ? 'bg-[#0F2744] text-white' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Stock Out Requests
            </button>
          </div>

          {canEnter && (
            <button
              type="button"
              onClick={() => setEntryModal({ open: true, row: null })}
              className="h-9 px-3.5 rounded-lg bg-teal-600 hover:bg-teal-700 text-xs font-semibold text-white inline-flex items-center gap-1.5 shadow-2xs"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Delivery</span>
            </button>
          )}
        </div>
      </div>

      <PendingDraftBanner
        queue={pendingQueue}
        filterEntities={['delivery']}
        role={role}
        onChanged={handleSaved}
      />

      {tab === 'trends' && (
        <DeliveryAnalysis
          data={data}
          transactions={transactions}
          txTotal={txTotal}
          txPage={txPage}
          txSearch={txSearch}
          filters={filters}
          onUpdateFilters={onUpdateFilters}
          onTxPageChange={onTxPageChange}
          onTxSearchChange={onTxSearchChange}
          onTxSortChange={onTxSortChange}
          onInspectDelivery={onInspectDelivery}
          onEditDelivery={canEnter ? (row) => setEntryModal({ open: true, row }) : undefined}
        />
      )}
      {tab === 'warehouses' && (
        <WarehousePerformance data={data} filters={filters} onUpdateFilters={onUpdateFilters} />
      )}
      {tab === 'customers' && (
        <CustomerTruck data={data} filters={filters} onUpdateFilters={onUpdateFilters} />
      )}
      {tab === 'requests' && (
        <div className="space-y-3">
          {dispatchError && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {dispatchError}
            </div>
          )}
          {dispatchRequests.map((request) => (
            <DispatchRequestCard key={String(request.request_id)} request={request} onChanged={loadDispatchRequests} />
          ))}
          {dispatchRequests.length === 0 && (
            <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-500">
              No Stock Out dispatch requests.
            </div>
          )}
        </div>
      )}

      <DeliveryEntryModal
        open={entryModal.open}
        row={entryModal.row}
        parties={data.filter_options.parties}
        trucks={data.filter_options.trucks}
        fileId={data.import_meta.file_id}
        role={role}
        onClose={() => setEntryModal({ open: false, row: null })}
        onSaved={handleSaved}
      />
    </div>
  );
};
