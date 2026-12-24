import { useCallback, useEffect, useState } from 'react';
import { ArrowDownToLine, ArrowLeftRight, ClipboardList, Home, ReceiptText, Settings, Truck, X } from 'lucide-react';
import { MasterData } from '../pages/MasterData';
import { BillsPage } from './Bill';
import { HomePage } from './HomePage';
import { InvoiceSettings } from './InvoiceSettings';
import { DispatchPage } from './DispatchPage';
import { OrdersPage } from './OrdersPage';
import { TransferPage } from './TransferPage';
import { StockInPage } from './StockPages';
import { quietButton, type Act, type StockState } from './shared';

const PAGES = [
  { id: 'home', label: 'Home', title: 'Stock overview', icon: Home },
  { id: 'in', label: 'Stock in', title: 'Stock in', icon: ArrowDownToLine },
  { id: 'bills', label: 'Bills', title: 'Purchase bills', icon: ReceiptText },
  { id: 'transfer', label: 'Transfer', title: 'Warehouse transfer', icon: ArrowLeftRight },
  { id: 'orders', label: 'Orders', title: 'Customer orders', icon: ClipboardList },
  { id: 'dispatch', label: 'Dispatch', title: 'Dispatch team', icon: Truck },
  { id: 'setup', label: 'Settings', title: 'Settings', icon: Settings },
] as const;
type PageName = (typeof PAGES)[number]['id'];

const pageFromHash = (): PageName => PAGES.find((p) => `#${p.id}` === window.location.hash)?.id ?? 'home';

async function request(path: string, method = 'GET', body?: unknown) {
  const res = await fetch(`/api/stock-flow/${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const payload = await res.json().catch(() => ({}));
    throw new Error(typeof payload.detail === 'string' ? payload.detail : `Request failed (${res.status})`);
  }
  return res.json();
}

export default function StockApp() {
  const [page, setPage] = useState<PageName>(pageFromHash);
  const [data, setData] = useState<StockState | null>(null);
  const [offline, setOffline] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);

  const load = useCallback(
    () =>
      request('state').then(
        (next: StockState) => {
          setData(next);
          setOffline(false);
        },
        () => setOffline(true),
      ),
    [],
  );

  // Refresh often so the dispatch team sees new orders without reloading the page.
  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 10000);
    return () => window.clearInterval(timer);
  }, [load]);

  useEffect(() => {
    const onHash = () => {
      setPage(pageFromHash());
      setMessage(null);
      void load();
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [load]);

  const go = (next: PageName) => {
    window.location.hash = next;
  };

  const act: Act = async (path, body, method = 'POST', done) => {
    try {
      await request(path, method, body);
      await load();
      setMessage(done ? { text: done, error: false } : null);
      return true;
    } catch (e) {
      setMessage({ text: e instanceof Error ? e.message : 'Request failed.', error: true });
      await load();
      return false;
    }
  };

  const waiting = data?.orders.filter((o) => o.unassigned > 0).length ?? 0;
  const current = PAGES.find((p) => p.id === page)!;

  const nav = PAGES.map(({ id, label, icon: Icon }) => (
    <button
      key={id}
      type="button"
      aria-current={page === id ? 'page' : undefined}
      onClick={() => go(id)}
      className={`relative flex flex-1 flex-col items-center gap-1 rounded-xl px-1 py-2 text-[11px] font-semibold lg:flex-none lg:flex-row lg:gap-3 lg:px-4 lg:py-3 lg:text-sm ${
        page === id ? 'bg-emerald-700 text-white' : 'text-stone-600 hover:bg-stone-100'
      }`}
    >
      <Icon className="h-5 w-5" />
      {label}
      {id === 'dispatch' && waiting > 0 && (
        <span className="absolute right-1 top-0 rounded-full bg-amber-400 px-1.5 text-[11px] font-bold text-stone-900 lg:static lg:ml-auto lg:px-2">
          {waiting}
        </span>
      )}
    </button>
  ));

  return (
    <div className="min-h-screen bg-stone-50 text-stone-900 lg:flex">
      <aside className="hidden h-screen w-56 shrink-0 flex-col gap-1 border-r border-stone-200 bg-white p-3 lg:sticky lg:top-0 lg:flex">
        <div className="px-4 py-4">
          <div className="text-lg font-bold">Darya Stock</div>
          <div className="text-xs text-stone-500">Warehouse control</div>
        </div>
        {nav}
      </aside>

      <main className="mx-auto w-full max-w-[1300px] min-w-0 p-4 pb-28 lg:p-8">
        <h1 className="mb-5 text-2xl font-bold tracking-tight">{current.title}</h1>

        {offline && (
          <div className="mb-4 rounded-xl bg-rose-50 px-4 py-3 text-sm text-rose-800">
            Cannot reach the server. {data ? 'The figures below may be out of date.' : 'Start the backend, then wait a few seconds.'}
          </div>
        )}
        {message && (
          <div role="status" className={`mb-4 flex items-center justify-between gap-3 rounded-xl px-4 py-3 text-sm font-semibold ${message.error ? 'bg-rose-50 text-rose-800' : 'bg-emerald-50 text-emerald-900'}`}>
            {message.text}
            <button type="button" aria-label="Dismiss message" onClick={() => setMessage(null)}>
              <X className="h-4 w-4" />
            </button>
          </div>
        )}
        {waiting > 0 && page === 'home' && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950">
            {waiting} {waiting === 1 ? 'order needs' : 'orders need'} a truck.
            <button type="button" className={quietButton} onClick={() => go('dispatch')}>Open dispatch</button>
          </div>
        )}

        {page === 'setup' ? (
          <div className="space-y-5">
            {data && <InvoiceSettings data={data} act={act} />}
            <MasterData />
          </div>
        ) : !data ? (
          !offline && <p className="text-sm text-stone-500">Loading…</p>
        ) : page === 'home' ? (
          <HomePage data={data} act={act} go={go} />
        ) : page === 'in' ? (
          <StockInPage data={data} act={act} />
        ) : page === 'bills' ? (
          <BillsPage data={data} act={act} />
        ) : page === 'transfer' ? (
          <TransferPage data={data} act={act} />
        ) : page === 'orders' ? (
          <OrdersPage data={data} act={act} />
        ) : (
          <DispatchPage data={data} act={act} />
        )}
      </main>

      <nav aria-label="Primary" className="fixed inset-x-0 bottom-0 z-40 flex gap-1 border-t border-stone-200 bg-white p-2 lg:hidden">
        {nav}
      </nav>
    </div>
  );
}
