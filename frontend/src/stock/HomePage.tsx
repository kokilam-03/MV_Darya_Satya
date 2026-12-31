import { useState } from 'react';
import { ArrowDownToLine, ArrowUpRight, Plus } from 'lucide-react';
import type { Step } from './DispatchPage';
import { Empty, Pager, lookup, mt, paginate, primaryButton, quietButton, round, type PageProps, type TruckRow } from './shared';

type Go = (page: 'in' | 'orders' | 'dispatch', step?: Step) => void;
const panel = 'overflow-hidden rounded border border-stone-200 bg-white';
const sum = (rows: Array<{ quantity: number }>) => round(rows.reduce((total, r) => total + r.quantity, 0));
const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const cell = (n: number) => (n ? n.toLocaleString('en-IN') : <span className="text-stone-300">–</span>);

export function HomePage({ data, go }: PageProps & { go: Go }) {
  const name = lookup(data);
  const [company, setCompany] = useState('');
  const [tab, setTab] = useState<Step | ''>('');
  const [search, setSearch] = useState('');
  const [warehouse, setWarehouse] = useState('');
  const [page, setPage] = useState(1);

  const waiting = data.orders.filter((o) => o.unassigned > 0);
  const inStatus = (status: TruckRow['status']) => data.trucks.filter((t) => t.status === status);
  const deliveredToday = inStatus('DELIVERED').filter((t) => t.delivered_at && new Date(t.delivered_at).toDateString() === new Date().toDateString());
  const tiles: Array<{ label: string; value: number; hint: string; step?: Step; tone: string }> = [
    {
      label: 'Stock in hand',
      value: sum(data.stock),
      hint: `${count(data.warehouses.length, 'warehouse')} · ${count(new Set(data.stock.map((s) => s.product_id)).size, 'product')}`,
      tone: 'text-stone-700',
    },
    { label: 'Needs a truck', value: round(waiting.reduce((t, o) => t + o.unassigned, 0)), hint: count(waiting.length, 'order'), step: 'add', tone: 'text-amber-700' },
    { label: 'Waiting to load', value: sum(inStatus('PLANNED')), hint: count(inStatus('PLANNED').length, 'truck'), step: 'load', tone: 'text-sky-700' },
    { label: 'On the road', value: sum(inStatus('LOADED')), hint: count(inStatus('LOADED').length, 'truck'), step: 'road', tone: 'text-stone-700' },
    { label: 'Delivered today', value: sum(deliveredToday), hint: count(deliveredToday.length, 'truck'), step: 'done', tone: 'text-emerald-700' },
  ];

  const stock = data.stock.filter((s) => !company || s.company_id === company);
  const at = (product: string, warehouse?: string) =>
    sum(stock.filter((s) => s.product_id === product && (!warehouse || s.warehouse_id === warehouse)));
  const products = [...new Set(stock.map((s) => s.product_id))].sort((a, b) => at(b) - at(a));
  const total = sum(stock);
  const largest = Math.max(1, ...products.flatMap((p) => data.warehouses.map((w) => at(p, w.warehouse_id))));
  /** Subtle warm olive-stone tint where a warehouse holds more. */
  const shade = (quantity: number) => (quantity ? { background: `rgba(120, 113, 108, ${((quantity / largest) * 0.09).toFixed(3)})` } : undefined);

  /** The next step for each order with unfinished work; the first order comes first. */
  const orders = [...data.orders].sort((a, b) => a.order_no - b.order_no);
  const trucksFor = (status: TruckRow['status'], step: Step, action: string, dot: string) =>
    orders.flatMap((o) => {
      const trucks = inStatus(status).filter((t) => t.order_id === o.order_id && (!warehouse || t.warehouse_id === warehouse));
      if (!trucks.length) return [];
      const note = [...new Set(trucks.map((t) => name.warehouse(t.warehouse_id))), ...trucks.map((t) => t.truck_no)].join(' · ');
      return [{ key: `${step}-${o.order_id}`, order: o, quantity: sum(trucks), note, step, action, dot }];
    });
  const query = search.trim().toLowerCase();
  const found = [
    ...orders
      // An order with no warehouse chosen can be loaded anywhere, so every warehouse sees it.
      .filter((o) => o.unassigned > 0 && (!warehouse || !o.sources.length || o.sources.some((s) => s.warehouse_id === warehouse)))
      .map((o) => ({
        key: `add-${o.order_id}`,
        order: o,
        quantity: o.unassigned,
        note: o.sources.length ? o.sources.map((s) => name.warehouse(s.warehouse_id)).join(', ') : 'Any warehouse',
        step: 'add' as Step,
        action: 'Add trucks',
        dot: 'bg-amber-700',
      })),
    ...trucksFor('PLANNED', 'load', 'Load', 'bg-sky-600'),
    ...trucksFor('LOADED', 'road', 'Deliver', 'bg-emerald-600'),
  ].filter((t) => `${t.order.customer_name} #${t.order.order_no} ${name.product(t.order.product_id)} ${t.note}`.toLowerCase().includes(query));
  const todo = found.filter((t) => !tab || t.step === tab);
  const info = paginate(todo, page, 6);
  const tabs: Array<{ id: Step | ''; label: string }> = [
    { id: '', label: 'All' },
    { id: 'add', label: 'Add trucks' },
    { id: 'load', label: 'Load' },
    { id: 'road', label: 'Deliver' },
  ];
  const control = 'rounded border border-stone-300 bg-white px-2.5 py-1.5 text-xs font-medium text-stone-700 outline-none focus:border-stone-700';

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-stone-900">Overview</h1>
          <p className="text-xs text-stone-500">
            {new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" className={`${quietButton} inline-flex items-center gap-1.5`} onClick={() => go('in')}>
            <ArrowDownToLine className="h-3.5 w-3.5" /> Add stock
          </button>
          <button type="button" className={`${primaryButton} inline-flex items-center gap-1.5 !py-1.5`} onClick={() => go('orders')}>
            <Plus className="h-3.5 w-3.5" /> New order
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 divide-y divide-stone-200 overflow-hidden rounded border border-stone-200 bg-white sm:divide-x sm:divide-y-0 lg:grid-cols-5">
        {tiles.map((t) => (
          <button
            key={t.label}
            type="button"
            disabled={!t.step}
            onClick={() => go('dispatch', t.step)}
            className="group px-5 py-4 text-left transition-colors enabled:hover:bg-stone-50/80"
          >
            <div className="flex items-center justify-between gap-2">
              <span className={`text-[11px] font-semibold uppercase tracking-wider ${t.tone}`}>{t.label}</span>
              {t.step && <ArrowUpRight className="h-3.5 w-3.5 text-stone-300 transition-colors group-hover:text-stone-700" />}
            </div>
            <div className="mt-1.5 font-mono-num text-[26px] font-semibold leading-tight tracking-tight text-stone-900 tabular-nums">
              {t.value.toLocaleString('en-IN')} <span className="font-sans text-xs font-normal text-stone-500">MT</span>
            </div>
            <div className="mt-1 text-xs text-stone-500">{t.hint}</div>
          </button>
        ))}
      </div>

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.65fr)_minmax(400px,1fr)]">
      <section className={panel}>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-200 px-5 py-3.5">
          <div>
            <h2 className="text-[15px] font-semibold tracking-tight text-stone-900">Stock by warehouse (MT)</h2>
            <p className="text-xs text-stone-500">Physical balance across storage locations</p>
          </div>
          <select className={control} aria-label="Company" value={company} onChange={(e) => setCompany(e.target.value)}>
            <option value="">All companies</option>
            {data.companies.map((c) => (
              <option key={c.company_id} value={c.company_id}>{c.name}</option>
            ))}
          </select>
        </div>
        {products.length === 0 ? (
          <div className="p-5"><Empty>No stock.</Empty></div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] text-sm tabular-nums">
              <thead className="border-b border-stone-200 bg-stone-50 text-[11px] uppercase tracking-wider text-stone-500">
                <tr>
                  <th className="px-5 py-2.5 text-left font-semibold">Product</th>
                  {data.warehouses.map((w) => (
                    <th key={w.warehouse_id} className="px-3 py-2.5 text-right font-semibold">{w.name}</th>
                  ))}
                  <th className="px-5 py-2.5 text-right font-semibold">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-200/70">
                {products.map((p) => (
                  <tr key={p} className="transition-colors hover:bg-stone-50/70">
                    <th className="px-5 py-3 text-left font-medium text-stone-900">{name.product(p)}</th>
                    {data.warehouses.map((w) => (
                      <td key={w.warehouse_id} className="px-3 py-3 text-right font-mono-num text-[13px]" style={shade(at(p, w.warehouse_id))}>{cell(at(p, w.warehouse_id))}</td>
                    ))}
                    <td className="bg-stone-50 px-5 py-3 text-right font-mono-num text-[13px] font-semibold text-stone-900">{cell(at(p))}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="border-t border-stone-300 bg-stone-50 font-semibold text-stone-900">
                <tr>
                  <th className="px-5 py-3 text-left text-xs uppercase tracking-wider text-stone-600">Total</th>
                  {data.warehouses.map((w) => (
                    <td key={w.warehouse_id} className="px-3 py-3 text-right font-mono-num text-[13px]">{cell(sum(stock.filter((s) => s.warehouse_id === w.warehouse_id)))}</td>
                  ))}
                  <td className="bg-stone-100 px-5 py-3 text-right font-mono-num text-[13px] font-bold">{mt(total)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </section>

      <section className={panel}>
        <div className="space-y-3 border-b border-stone-200 px-5 py-3.5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-[15px] font-semibold tracking-tight text-stone-900">Needs your action</h2>
              <p className="text-xs text-stone-500">Dispatch &amp; truck queue</p>
            </div>
            <button type="button" className={quietButton} onClick={() => go('dispatch')}>Open dispatch</button>
          </div>
          <div className="flex items-center gap-2">
            <input
              className={`${control} min-w-0 flex-1`}
              type="search"
              aria-label="Search to do"
              placeholder="Search customer, truck, order…"
              value={search}
              onChange={(e) => { setSearch(e.target.value); setPage(1); }}
            />
            <select className={`${control} shrink-0`} aria-label="Warehouse" value={warehouse} onChange={(e) => { setWarehouse(e.target.value); setPage(1); }}>
              <option value="">All warehouses</option>
              {data.warehouses.map((w) => (
                <option key={w.warehouse_id} value={w.warehouse_id}>{w.name}</option>
              ))}
            </select>
          </div>
        </div>
        <div className="flex border-b border-stone-200 bg-stone-50 px-3">
          {tabs.map((t) => (
            <button
              key={t.label}
              type="button"
              aria-pressed={tab === t.id}
              onClick={() => { setTab(t.id); setPage(1); }}
              className={`whitespace-nowrap border-b-2 px-2.5 py-2.5 text-xs font-semibold transition-colors ${
                tab === t.id ? 'border-amber-700 text-stone-900' : 'border-transparent text-stone-500 hover:text-stone-800'
              }`}
            >
              {t.label}
              <span className="ml-1.5 rounded bg-stone-200/70 px-1.5 py-0.5 font-mono-num text-[11px] tabular-nums text-stone-700">
                {found.filter((f) => !t.id || f.step === t.id).length}
              </span>
            </button>
          ))}
        </div>
        {todo.length === 0 ? (
          <div className="p-5"><Empty>{query || warehouse || tab ? 'Nothing matches.' : 'Nothing to do.'}</Empty></div>
        ) : (
          <>
            <ul className="divide-y divide-stone-200/70">
              {info.shown.map((t) => (
                <li key={t.key} className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-stone-50/70">
                  <span className={`h-2 w-2 shrink-0 rounded-full ${t.dot}`} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-mono-num rounded border border-stone-200 bg-stone-50 px-1.5 py-0.5 text-[11px] font-semibold text-stone-700">
                        #{t.order.order_no}
                      </span>
                      <span className="truncate text-sm font-semibold text-stone-900">{t.order.customer_name}</span>
                    </div>
                    <div className="mt-0.5 truncate text-xs text-stone-500">
                      {name.product(t.order.product_id)} · {t.note}
                    </div>
                  </div>
                  <span className="whitespace-nowrap font-mono-num text-xs font-semibold text-stone-800 tabular-nums">{mt(t.quantity)}</span>
                  <button type="button" className={`${quietButton} w-24 shrink-0 !px-2 !py-1 text-xs`} onClick={() => go('dispatch', t.step)}>{t.action}</button>
                </li>
              ))}
            </ul>
            <div className="border-t border-stone-200/70 px-4 py-2.5">
              <Pager info={info} onPage={setPage} />
            </div>
          </>
        )}
      </section>
      </div>
    </div>
  );
}
