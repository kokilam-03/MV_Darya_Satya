import { useCallback, useEffect, useState } from 'react';
import { BarChart3, Boxes, ClipboardList, Home, Moon, Settings, Sun, Truck, X } from 'lucide-react';
import { MasterData } from '../pages/MasterData';
import { BillsPage } from './Bill';
import { CustomersPage } from './CustomersPage';
import { HomePage } from './HomePage';
import { DispatchPage, type Step } from './DispatchPage';
import { OrdersPage } from './OrdersPage';
import { Appearance } from './Appearance';
import { setTheme, useTheme } from '../theme';
import { ReportsPage } from './ReportsPage';
import { TransferPage } from './TransferPage';
import { StockInPage } from './StockPages';
import { type Act, type StockState } from './shared';

const PAGES = [
  { id: 'home', label: 'Home' },
  { id: 'orders', label: 'Orders' },
  { id: 'customers', label: 'Customers' },
  { id: 'dispatch', label: 'Dispatch' },
  { id: 'in', label: 'Stock in' },
  { id: 'bills', label: 'Bills' },
  { id: 'transfer', label: 'Transfer' },
  { id: 'reports', label: 'Reports' },
  { id: 'setup', label: 'Settings' },
] as const;
type PageName = (typeof PAGES)[number]['id'];

/** The menu. A menu with several pages shows them as tabs. */
const MENU: Array<{ title: string; icon: typeof Home; pages: PageName[] }> = [
  { title: 'Home', icon: Home, pages: ['home'] },
  { title: 'Orders', icon: ClipboardList, pages: ['orders', 'customers'] },
  { title: 'Dispatch', icon: Truck, pages: ['dispatch'] },
  { title: 'Stock', icon: Boxes, pages: ['in', 'bills', 'transfer'] },
  { title: 'Reports', icon: BarChart3, pages: ['reports'] },
  { title: 'Settings', icon: Settings, pages: ['setup'] },
];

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
  const theme = useTheme();
  const dark = theme.mode === 'dark';
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);

  // A success popup closes by itself; an error stays until it is closed.
  useEffect(() => {
    if (!message || message.error) return;
    const timer = window.setTimeout(() => setMessage(null), 3000);
    return () => window.clearTimeout(timer);
  }, [message]);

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

  // Which dispatch list to open first, when another page links to one.
  const [dispatchStep, setDispatchStep] = useState<Step>('all');
  const go = (next: PageName, step: Step = 'all') => {
    setDispatchStep(step);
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
  const current = MENU.find((m) => m.pages.includes(page))!;
  const label = (id: PageName) => PAGES.find((p) => p.id === id)!.label;

  const nav =
    MENU.map(({ title, icon: Icon, pages }) => {
      const active = current.title === title;
      return (
        <button
          key={title}
          type="button"
          aria-current={active ? 'page' : undefined}
          onClick={() => go(pages[0])}
          className={`relative flex flex-1 flex-col items-center gap-1 rounded-lg px-1 py-2 text-[11px] font-semibold lg:flex-none lg:flex-row lg:gap-3 lg:px-3 lg:py-2.5 lg:text-sm ${
            // Settings sits at the bottom of the side menu.
            title === 'Settings' ? 'lg:mt-auto' : ''
          } ${active ? 'bg-blue-50 text-blue-700' : 'text-stone-600 hover:bg-stone-100'}`}
        >
          <Icon className="h-[18px] w-[18px]" />
          {title}
          {title === 'Dispatch' && waiting > 0 && (
            <span className="absolute right-1 top-0 rounded-full bg-amber-400 px-1.5 text-[11px] font-bold text-stone-900 lg:static lg:ml-auto lg:px-2">
              {waiting}
            </span>
          )}
        </button>
      );
    });

  return (
    <div className="min-h-screen bg-stone-50 text-stone-900 lg:flex">
      <aside className="hidden h-screen w-56 shrink-0 flex-col gap-0.5 border-r border-stone-200 bg-white p-3 lg:sticky lg:top-0 lg:flex">
        <div className="flex items-center gap-2.5 px-2 py-3">
          <div className="grid h-8 w-8 place-items-center rounded-lg bg-blue-700 font-bold text-white">D</div>
          <div>
            <div className="font-bold leading-tight">Darya Stock</div>
            <div className="text-xs text-stone-500">Warehouse control</div>
          </div>
        </div>
        {nav}
        <button type="button" className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-semibold text-stone-600 hover:bg-stone-100" onClick={() => setTheme({ mode: dark ? 'light' : 'dark' })}>
          {dark ? <Sun className="h-[18px] w-[18px]" /> : <Moon className="h-[18px] w-[18px]" />}
          {dark ? 'Light theme' : 'Dark theme'}
        </button>
      </aside>

      <div className="min-w-0 flex-1">
      <main className="w-full p-4 pb-28 lg:px-8 lg:py-6">
        <h1 className="mb-4 text-xl font-semibold tracking-tight">{page === 'home' ? 'Overview' : current.title}</h1>

        {current.pages.length > 1 && (
          <div className="mb-4 flex gap-1 overflow-x-auto border-b border-stone-200">
            {current.pages.map((id) => (
              <button
                key={id}
                type="button"
                aria-current={page === id ? 'page' : undefined}
                onClick={() => go(id)}
                className={`whitespace-nowrap border-b-2 px-4 py-2 text-sm font-semibold ${page === id ? 'border-blue-700 text-blue-800' : 'border-transparent text-stone-500 hover:text-stone-800'}`}
              >
                {label(id)}
              </button>
            ))}
          </div>
        )}

        {offline && (
          <div className="mb-4 rounded-md bg-rose-50 px-4 py-3 text-sm text-rose-800">
            Cannot reach the server. {data ? 'The figures below may be out of date.' : 'Start the backend, then wait a few seconds.'}
          </div>
        )}
        {message && (
          <div role="status" className={`no-print fixed bottom-20 left-1/2 z-50 flex w-max max-w-[92vw] -translate-x-1/2 items-center gap-4 rounded-lg border px-4 py-3 text-sm font-semibold shadow-lg lg:bottom-6 ${message.error ? 'border-rose-200 bg-rose-50 text-rose-800' : 'border-emerald-200 bg-emerald-50 text-emerald-900'}`}>
            {message.text}
            <button type="button" aria-label="Dismiss message" onClick={() => setMessage(null)}>
              <X className="h-4 w-4" />
            </button>
          </div>
        )}
        {page === 'setup' ? (
          <div className="space-y-5">
            <Appearance />
            <MasterData formats={data?.companies ?? []} onSaved={load} />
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
        ) : page === 'customers' ? (
          <CustomersPage data={data} act={act} />
        ) : page === 'reports' ? (
          <ReportsPage data={data} act={act} />
        ) : page === 'orders' ? (
          <OrdersPage data={data} act={act} />
        ) : (
          <DispatchPage key={dispatchStep} data={data} act={act} first={dispatchStep} />
        )}
      </main>
      </div>

      <nav aria-label="Primary" className="fixed inset-x-0 bottom-0 z-40 flex gap-1 border-t border-stone-200 bg-white p-2 lg:hidden">
        {nav}
      </nav>
    </div>
  );
}
