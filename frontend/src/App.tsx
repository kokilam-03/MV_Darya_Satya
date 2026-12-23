import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Loader2 } from 'lucide-react';
import {
  fetchDashboardOverview,
  fetchDeliveries,
  fetchSalesDispatchOverview,
} from './api/client';
import type {
  DashboardFilters,
  DashboardOverview,
  DeliveryTransaction,
  PageId,
  SalesDispatchOverview,
  UserRole,
  ValidationIssue,
} from './types/dashboard';
import { Layout } from './components/Layout';
import { DrilldownDrawer, type DrilldownPayload } from './components/DrilldownDrawer';
import { GovernanceModal } from './components/GovernanceModal';
import { IssueFixModal } from './components/IssueFixModal';
import { ArrivalEntryModal } from './components/ArrivalEntryModal';
import { StockEntryDrawer } from './components/StockEntryDrawer';
import { DeliveryEntryModal } from './components/DeliveryEntryModal';
import { HomeSummary } from './pages/HomeSummary';
import { ArrivalsAndStock } from './pages/ArrivalsAndStock';
import { DeliveriesAndBuyers } from './pages/DeliveriesAndBuyers';
import { SalesDispatch } from './pages/SalesDispatch';
import { MasterData } from './pages/MasterData';

export function App() {
  const [activePage, setActivePage] = useState<PageId>('home');
  const [role] = useState<UserRole>('Administrator');
  // Default to approved Excel date blocks so Monthly Dispatches chart shows Jul-Nov cleanly
  const [filters, setFilters] = useState<DashboardFilters>({ date_mode: 'approved_merge' });

  const [overview, setOverview] = useState<DashboardOverview | null>(null);
  const [salesDispatch, setSalesDispatch] = useState<SalesDispatchOverview | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  // Sub-page deep link states
  const [arrivalsTab, setArrivalsTab] = useState<'arrivals' | 'stock'>('stock');
  const [salesTabState, setSalesTabState] = useState<{
    key: number;
    section: 'workspace' | 'company' | 'warehouse' | 'pending';
    pendingReason: string;
  }>({ key: 0, section: 'workspace', pendingReason: '' });

  // Transaction explorer state
  const [txRows, setTxRows] = useState<DeliveryTransaction[]>([]);
  const [txTotal, setTxTotal] = useState<number>(0);
  const [txPage, setTxPage] = useState<number>(1);
  const [txSearch, setTxSearch] = useState<string>('');
  const [txSortBy, setTxSortBy] = useState<string>('source_row');
  const [txSortDir, setTxSortDir] = useState<'asc' | 'desc'>('asc');
  const [includeNonCanonical] = useState<boolean>(false);

  // Drawers & Modals
  const [drilldown, setDrilldown] = useState<DrilldownPayload>(null);
  const [drawerFixIssue, setDrawerFixIssue] = useState<ValidationIssue | null>(null);
  const [quickAddKind, setQuickAddKind] = useState<'arrival' | 'stock' | 'delivery' | null>(null);
  const [openDispatchRequestsKey, setOpenDispatchRequestsKey] = useState(0);
  const [govModal, setGovModal] = useState<{ open: boolean; tab: 'thresholds' | 'compare' | 'audit' }>({
    open: false,
    tab: 'thresholds',
  });

  const loadOverview = useCallback(async (f: DashboardFilters) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchDashboardOverview(f);
      setOverview(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load dashboard data.');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadSalesSummary = useCallback(async (f: DashboardFilters) => {
    try {
      const sd = await fetchSalesDispatchOverview({
        file_id: f.file_id,
        date_from: f.date_from,
        date_to: f.date_to,
        warehouse: f.warehouse ? f.warehouse.replace('NEW SRS ', 'New SRS - ').replace('OLD SRS ', 'Old SRS - ') : undefined,
        search: f.search || f.party || f.truck,
        page: 1,
        page_size: 5,
      });
      setSalesDispatch(sd);
    } catch {
      // ignore if empty
    }
  }, []);

  const loadTransactions = useCallback(async () => {
    try {
      const res = await fetchDeliveries(
        { ...filters, search: txSearch || filters.search },
        {
          page: txPage,
          page_size: 50,
          sort_by: txSortBy,
          sort_dir: txSortDir,
          include_non_canonical: includeNonCanonical,
        }
      );
      setTxRows(res.rows);
      setTxTotal(res.total);
    } catch {
      // handled in overview
    }
  }, [filters, txPage, txSearch, txSortBy, txSortDir, includeNonCanonical]);

  useEffect(() => {
    loadOverview(filters);
    loadSalesSummary(filters);
  }, [filters, loadOverview, loadSalesSummary]);

  useEffect(() => {
    loadTransactions();
  }, [loadTransactions]);

  const refreshAllData = useCallback(() => {
    loadOverview(filters);
    loadSalesSummary(filters);
    loadTransactions();
  }, [filters, loadOverview, loadSalesSummary, loadTransactions]);

  const handleUpdateFilters = (next: DashboardFilters) => {
    setTxPage(1);
    setFilters(next);
  };

  if (loading && !overview) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-[#F6F8FB] text-[#0F2744] gap-3">
        <Loader2 className="w-8 h-8 animate-spin text-teal-600" />
        <div className="text-sm font-semibold">Loading MV DARYA SATYA Business Dashboard...</div>
      </div>
    );
  }

  if (error || !overview || overview.empty) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F6F8FB] p-6">
        <div className="max-w-md w-full bg-white border border-rose-200 rounded-2xl p-6 shadow-sm space-y-3">
          <div className="flex items-center gap-2 text-rose-700 font-bold text-sm">
            <AlertTriangle className="w-5 h-5" />
            <span>Dashboard Unavailable</span>
          </div>
          <p className="text-xs text-slate-600">
            {error || 'No approved workbook dataset found. Upload a valid .xlsx workbook to begin.'}
          </p>
          <button
            type="button"
            onClick={() => loadOverview(filters)}
            className="px-4 py-2 rounded-lg bg-[#0F2744] text-white text-xs font-semibold"
          >
            Retry Connection
          </button>
        </div>
      </div>
    );
  }

  const pendingApprovalCount = salesDispatch?.summary?.pending_count ?? 0;

  return (
    <Layout
      activePage={activePage}
      onSelectPage={(page) => {
        if (page === 'sales_approvals') {
          setSalesTabState((s) => ({ key: s.key + 1, section: 'workspace', pendingReason: '' }));
        }
        setActivePage(page);
      }}
      pendingApprovalCount={pendingApprovalCount}
    >
      {loading && (
        <div className="mb-3 px-3 py-1.5 rounded-lg bg-teal-50 border border-teal-200 text-teal-800 text-xs inline-flex items-center gap-2">
          <Loader2 className="w-3.5 h-3.5 animate-spin" /> Refreshing view...
        </div>
      )}

      {activePage === 'home' && (
        <HomeSummary
          data={overview}
          salesDispatch={salesDispatch}
          filters={filters}
          role={role}
          onUpdateFilters={handleUpdateFilters}
          onOpenArrivalsOrStock={(tab) => {
            setArrivalsTab(tab);
            setActivePage('arrivals_stock');
          }}
          onNavigate={setActivePage}
          onOpenSalesPending={(reason = '') => {
            setSalesTabState((s) => ({ key: s.key + 1, section: 'pending', pendingReason: reason }));
            setActivePage('sales_approvals');
          }}
          onOpenQuickAdd={(kind) => setQuickAddKind(kind)}
          onRefreshSalesDispatch={() => loadSalesSummary(filters)}
        />
      )}

      {activePage === 'arrivals_stock' && (
        <ArrivalsAndStock
          key={arrivalsTab}
          data={overview}
          role={role}
          initialTab={arrivalsTab}
          onDataChanged={refreshAllData}
          onViewWarehouseDeliveries={(warehouseId) => {
            handleUpdateFilters({ ...filters, warehouse: warehouseId });
            setActivePage('deliveries_buyers');
          }}
        />
      )}

      {activePage === 'deliveries_buyers' && (
        <DeliveriesAndBuyers
          key={openDispatchRequestsKey}
          data={overview}
          transactions={txRows}
          txTotal={txTotal}
          txPage={txPage}
          txSearch={txSearch}
          filters={filters}
          role={role}
          onUpdateFilters={handleUpdateFilters}
          onTxPageChange={setTxPage}
          onTxSearchChange={(q) => {
            setTxPage(1);
            setTxSearch(q);
          }}
          onTxSortChange={(key, dir) => {
            setTxSortBy(key);
            setTxSortDir(dir);
            setTxPage(1);
          }}
          onInspectDelivery={(row) => setDrilldown({ kind: 'delivery', row })}
          onDataChanged={refreshAllData}
          initialRequestTab={openDispatchRequestsKey > 0}
        />
      )}

      {activePage === 'sales_approvals' && (
        <SalesDispatch
          key={salesTabState.key}
          fileId={filters.file_id || overview.import_meta.file_id}
          role={role}
          initialSection={salesTabState.section}
          initialPendingReason={salesTabState.pendingReason}
          onDataChanged={refreshAllData}
        />
      )}

      {activePage === 'master_data' && <MasterData />}

      <DrilldownDrawer
        payload={drilldown}
        onClose={() => setDrilldown(null)}
        onFixIssue={(iss) => setDrawerFixIssue(iss)}
        onFilterBy={(patch) => {
          handleUpdateFilters({
            ...filters,
            warehouse: patch.warehouse ?? filters.warehouse,
            party: patch.party ?? filters.party,
            truck: patch.truck ?? filters.truck,
          });
        }}
      />

      <IssueFixModal
        open={Boolean(drawerFixIssue)}
        issue={drawerFixIssue}
        role={role}
        onClose={() => setDrawerFixIssue(null)}
        onResolved={refreshAllData}
      />

      <ArrivalEntryModal
        open={quickAddKind === 'arrival'}
        row={null}
        fileId={overview.import_meta.file_id}
        role={role}
        onClose={() => setQuickAddKind(null)}
        onSaved={refreshAllData}
      />

      <StockEntryDrawer
        open={quickAddKind === 'stock'}
        row={null}
        registers={overview.stock_summary.registers}
        parties={overview.filter_options.parties}
        productOptions={overview.stock_summary.product_options}
        fileId={overview.import_meta.file_id}
        role={role}
        onClose={() => setQuickAddKind(null)}
        onSaved={refreshAllData}
        onOpenDispatch={() => {
          setOpenDispatchRequestsKey((key) => key + 1);
          setActivePage('deliveries_buyers');
        }}
      />

      <DeliveryEntryModal
        open={quickAddKind === 'delivery'}
        row={null}
        parties={overview.filter_options.parties}
        trucks={overview.filter_options.trucks}
        fileId={overview.import_meta.file_id}
        role={role}
        onClose={() => setQuickAddKind(null)}
        onSaved={refreshAllData}
      />

      <GovernanceModal
        open={govModal.open}
        initialTab={govModal.tab}
        governance={overview.governance}
        versions={overview.versions}
        currentRole={role}
        onClose={() => setGovModal((prev) => ({ ...prev, open: false }))}
        onSaved={() => {
          loadOverview(filters);
          loadSalesSummary(filters);
          loadTransactions();
        }}
      />
    </Layout>
  );
}

export default App;
