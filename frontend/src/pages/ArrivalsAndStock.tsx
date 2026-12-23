import React, { useCallback, useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { fetchPendingEntries } from '../api/client';
import type {
  ArrivalRow,
  DashboardOverview,
  PendingEntriesQueue,
  StockMovementRow,
  UserRole,
} from '../types/dashboard';
import { ArrivalReconciliation } from './ArrivalReconciliation';
import { StockLedger } from './StockLedger';
import { ArrivalEntryModal } from '../components/ArrivalEntryModal';
import { StockEntryDrawer } from '../components/StockEntryDrawer';
import { PendingDraftBanner } from '../components/EntrySourceBadge';

interface Props {
  data: DashboardOverview;
  role: UserRole;
  initialTab?: 'arrivals' | 'stock';
  onDataChanged: () => void;
  onViewWarehouseDeliveries?: (warehouseId: string) => void;
}

export const ArrivalsAndStock: React.FC<Props> = ({
  data,
  role,
  initialTab = 'stock',
  onDataChanged,
  onViewWarehouseDeliveries,
}) => {
  const [tab, setTab] = useState<'arrivals' | 'stock'>(initialTab);
  const [pendingQueue, setPendingQueue] = useState<PendingEntriesQueue | null>(null);
  const [stockRefreshToken, setStockRefreshToken] = useState(0);

  const [arrivalModal, setArrivalModal] = useState<{ open: boolean; row: ArrivalRow | null }>({
    open: false,
    row: null,
  });
  const [stockDrawer, setStockDrawer] = useState<{ open: boolean; row: StockMovementRow | null }>({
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

  const handleSaved = () => {
    setStockRefreshToken((n) => n + 1);
    loadPending();
    onDataChanged();
  };

  const canEnter = role !== 'Management';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#0F2744]">Arrivals &amp; Stock</h1>
          <p className="text-xs text-slate-500">
            View stock left for SRS &amp; Shadiram, check port arrivals, and add or edit entries.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 no-print">
          <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1 shadow-2xs">
            <button
              type="button"
              onClick={() => setTab('stock')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                tab === 'stock' ? 'bg-[#0F2744] text-white' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Stock Balance
            </button>
            <button
              type="button"
              onClick={() => setTab('arrivals')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                tab === 'arrivals' ? 'bg-[#0F2744] text-white' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Port Arrivals
            </button>
          </div>

          {canEnter && (
            <button
              type="button"
              onClick={() =>
                tab === 'stock'
                  ? setStockDrawer({ open: true, row: null })
                  : setArrivalModal({ open: true, row: null })
              }
              className="h-9 px-3.5 rounded-lg bg-teal-600 hover:bg-teal-700 text-xs font-semibold text-white inline-flex items-center gap-1.5 shadow-2xs"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Entry</span>
            </button>
          )}
        </div>
      </div>

      <PendingDraftBanner
        queue={pendingQueue}
        filterEntities={['arrival', 'stock']}
        role={role}
        onChanged={handleSaved}
      />

      {tab === 'stock' ? (
        <StockLedger
          data={data}
          role={role}
          refreshToken={stockRefreshToken}
          onEditRow={canEnter ? (row) => setStockDrawer({ open: true, row }) : undefined}
        />
      ) : (
        <ArrivalReconciliation
          data={data}
          onEditRow={canEnter ? (row) => setArrivalModal({ open: true, row }) : undefined}
          onViewWarehouseDeliveries={onViewWarehouseDeliveries}
        />
      )}

      <ArrivalEntryModal
        open={arrivalModal.open}
        row={arrivalModal.row}
        fileId={data.import_meta.file_id}
        role={role}
        onClose={() => setArrivalModal({ open: false, row: null })}
        onSaved={handleSaved}
      />

      <StockEntryDrawer
        open={stockDrawer.open}
        row={stockDrawer.row}
        registers={data.stock_summary.registers}
        parties={data.filter_options.parties}
        productOptions={data.stock_summary.product_options}
        fileId={data.import_meta.file_id}
        role={role}
        onClose={() => setStockDrawer({ open: false, row: null })}
        onSaved={handleSaved}
      />
    </div>
  );
};
