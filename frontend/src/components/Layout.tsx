import React, { useState } from 'react';
import {
  Bell,
  ClipboardCheck,
  Home,
  Menu,
  PackageCheck,
  Search,
  Settings,
  Truck,
  Warehouse,
  X,
} from 'lucide-react';
import type { PageId } from '../types/dashboard';

interface LayoutProps {
  activePage: PageId;
  onSelectPage: (page: PageId) => void;
  pendingApprovalCount: number;
  children: React.ReactNode;
}

const NAV_ITEMS: Array<{
  id: PageId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'home', label: 'Overview', icon: Home },
  { id: 'arrivals_stock', label: 'Arrivals & inventory', icon: Warehouse },
  { id: 'deliveries_buyers', label: 'Dispatches', icon: Truck },
  { id: 'sales_approvals', label: 'Sales & approvals', icon: ClipboardCheck },
  { id: 'master_data', label: 'Settings / Master data', icon: Settings },
];

const PAGE_TITLES: Partial<Record<PageId, string>> = {
  home: 'Overview',
  arrivals_stock: 'Arrivals & inventory',
  deliveries_buyers: 'Dispatches',
  sales_approvals: 'Sales & approvals',
  master_data: 'Settings / Master data',
};

export const Layout: React.FC<LayoutProps> = ({
  activePage,
  onSelectPage,
  pendingApprovalCount,
  children,
}) => {
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[#10243d] text-slate-200 select-none">
      <div className="px-5 py-5 border-b border-white/10">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#38bdf8] flex items-center justify-center text-[#10243d] shrink-0 shadow-lg shadow-sky-950/30">
            <PackageCheck className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-bold tracking-wide text-white truncate">Darya Stock</div>
            <div className="text-[11px] text-sky-200 font-medium truncate">Warehouse control</div>
          </div>
        </div>
      </div>

      <nav aria-label="Primary navigation" className="flex-1 px-3 py-5 space-y-1.5 overflow-y-auto">
        <div className="px-3 pb-2 text-[10px] font-bold uppercase tracking-[0.16em] text-slate-400">Workspace</div>
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activePage === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelectPage(item.id);
                setMobileNavOpen(false);
              }}
              className={`w-full flex items-center justify-between gap-2 px-3.5 py-3 rounded-lg text-[13px] font-semibold transition-colors ${
                isActive
                  ? 'bg-white text-[#10243d] shadow-sm'
                  : 'text-slate-300 hover:bg-white/8 hover:text-white'
              }`}
            >
              <span className="flex items-center gap-3 min-w-0">
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </span>
              {item.id === 'sales_approvals' && pendingApprovalCount > 0 && (
                <span className="px-2 py-0.5 rounded-full text-[11px] font-mono-num font-bold bg-amber-400 text-slate-950">
                  {pendingApprovalCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="m-3 rounded-xl border border-white/10 bg-white/5 p-3">
        <div className="text-[11px] font-semibold text-white">3 warehouses connected</div>
        <div className="mt-1 text-[10px] text-slate-400">System operating normally</div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[#F6F8FB]">
      <aside className="hidden lg:block w-[244px] shrink-0 sticky top-0 h-screen no-print">
        {sidebarContent}
      </aside>

      {/* Mobile Sidebar Overlay */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-60 h-full shadow-2xl">{sidebarContent}</div>
          <div className="flex-1 bg-slate-950/50" onClick={() => setMobileNavOpen(false)}>
            <button
              type="button"
              aria-label="Close navigation"
              onClick={() => setMobileNavOpen(false)}
              className="m-3 p-2 rounded-lg bg-white text-slate-800"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-[68px] px-4 lg:px-7 bg-white border-b border-slate-200 flex items-center justify-between sticky top-0 z-30 no-print">
          <div className="flex items-center gap-3">
            <button type="button" aria-label="Open menu" onClick={() => setMobileNavOpen(true)} className="lg:hidden p-2 rounded-lg border border-slate-200">
              <Menu className="w-4 h-4" />
            </button>
            <div>
              <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-slate-400">MV Darya Satya</div>
              <div className="text-sm font-bold text-slate-900">{PAGE_TITLES[activePage]}</div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <div className="hidden md:flex items-center gap-2 w-56 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-slate-400">
              <Search className="w-4 h-4" />
              <span className="text-xs">Search inventory</span>
              <kbd className="ml-auto text-[10px] rounded border border-slate-200 bg-white px-1">/</kbd>
            </div>
            <button type="button" aria-label="Notifications" className="p-2.5 rounded-lg border border-slate-200 text-slate-500">
              <Bell className="w-4 h-4" />
            </button>
            <div className="w-9 h-9 rounded-full bg-[#10243d] text-white text-xs font-bold flex items-center justify-center">AD</div>
          </div>
        </header>
        <main className="flex-1 p-4 lg:p-7 max-w-[1500px] w-full mx-auto">{children}</main>
      </div>
    </div>
  );
};
