import { useState } from 'react';
import { ArrowDownToLine, ClipboardPlus } from 'lucide-react';
import type { Step } from './DispatchPage';
import { Empty, Pager, lookup, mt, paginate, primaryButton, quietButton, round, type PageProps, type TruckRow } from './shared';

type Go = (page: 'in' | 'orders' | 'dispatch', step?: Step) => void;
const panel = 'overflow-hidden rounded-lg border border-stone-200 bg-white';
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
  const tiles: Array<{ label: string; value: number; hint: string; step?: Step }> = [
    {
      label: 'Stock in hand',
      value: sum(data.stock),
      hint: `${count(data.warehouses.length, 'warehouse')} · ${count(new Set(data.stock.map((s) => s.product_id)).size, 'product')}`,
    },
    { label: 'Needs a truck', value: round(waiting.reduce((t, o) => t + o.unassigned, 0)), hint: count(waiting.length, 'order'), step: 'add' },
    { label: 'Waiting to load', value: sum(inStatus('PLANNED')), hint: count(inStatus('PLANNED').length, 'truck'), step: 'load' },
    { label: 'On the road', value: sum(inStatus('LOADED')), hint: count(inStatus('LOADED').length, 'truck'), step: 'road' },
  ];

  const stock = data.stock.filter((s) => !company || s.company_id === company);
  const at = (product: string, warehouse?: string) =>
    sum(stock.filter((s) => s.product_id === product && (!warehouse || s.warehouse_id === warehouse)));
  const products = [...new Set(stock.map((s) => s.product_id))].sort((a, b) => at(b) - at(a));
  const total = sum(stock);
  const largest = Math.max(1, ...products.map((p) => at(p)));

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
        dot: 'bg-amber-600',
      })),
    ...trucksFor('PLANNED', 'load', 'Load', 'bg-sky-600'),
    ...trucksFor('LOADED', 'road', 'Deliver', 'bg-violet-700'),
  ].filter((t) => `${t.order.customer_name} #${t.order.order_no} ${name.product(t.order.product_id)} ${t.note}`.toLowerCase().includes(query));
  const todo = found.filter((t) => !tab || t.step === tab);
  const info = paginate(todo, page);
  const tabs: Array<{ id: Step | ''; label: string }> = [
    { id: '', label: 'All' },
    { id: 'add', label: 'Add trucks' },
    { id: 'load', label: 'Load' },
    { id: 'road', label: 'Deliver' },
  ];
  const control = 'rounded-md border border-stone-300 bg-white px-3 py-1.5 text-sm';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-sm text-stone-500">{new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</div>
        <div className="flex gap-2">
          <button type="button" className={`${quietButton} inline-flex items-center gap-2`} onClick={() => go('in')}>
            <ArrowDownToLine className="h-4 w-4" /> Add stock
          </button>
          <button type="button" className={`${primaryButton} inline-flex items-center gap-2`} onClick={() => go('orders')}>
            <ClipboardPlus className="h-4 w-4" /> New order
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-stone-200 bg-stone-200 lg:grid-cols-4">
        {tiles.map((t) => (
          <button key={t.label} type="button" disabled={!t.step} onClick={() => go('dispatch', t.step)} className="bg-white px-5 py-4 text-left enabled:hover:bg-stone-50">
            <div className="text-[13px] text-stone-500">{t.label}</div>
            <div className="text-[28px] font-semibold leading-tight tabular-nums">
              {t.value.toLocaleString('en-IN')} <span className="text-sm font-normal text-stone-500">MT</span>
            </div>
            <div className="text-xs text-stone-500">{t.hint}</div>
          </button>
        ))}
      </div>

      <section className={panel}>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-200 px-5 py-3">
          <h2 className="text-[15px] font-semibold">Stock by product (MT)</h2>
          <select className="rounded-md border border-stone-300 bg-white px-3 py-1.5 text-sm" aria-label="Company" value={company} onChange={(e) => setCompany(e.target.value)}>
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
            <table className="w-full min-w-[640px] text-sm tabular-nums">
              <thead className="bg-stone-50 text-xs text-stone-500">
                <tr>
                  <th className="px-5 py-2.5 text-left font-semibold">Product</th>
                  {data.warehouses.map((w) => (
                    <th key={w.warehouse_id} className="px-3 py-2.5 text-right font-semibold">{w.name}</th>
                  ))}
                  <th className="px-3 py-2.5 text-right font-semibold">Total</th>
                  <th className="w-48 px-5 py-2.5 text-right font-semibold">Share</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {products.map((p) => (
                  <tr key={p} className="hover:bg-stone-50">
                    <th className="px-5 py-3 text-left font-semibold">{name.product(p)}</th>
                    {data.warehouses.map((w) => (
                      <td key={w.warehouse_id} className="px-3 py-3 text-right">{cell(at(p, w.warehouse_id))}</td>
                    ))}
                    <td className="bg-stone-50 px-3 py-3 text-right font-bold">{cell(at(p))}</td>
                    <td className="px-5 py-3">
                      <div className="flex items-center justify-end gap-3">
                        <div className="h-1.5 w-28 rounded-full bg-stone-100">
                          <div className="h-full rounded-full bg-emerald-700" style={{ width: `${(at(p) / largest) * 100}%` }} />
                        </div>
                        <span className="w-9 text-right text-xs text-stone-500">{Math.round((at(p) / total) * 100)}%</span>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="border-t border-stone-200 font-bold">
                <tr>
                  <th className="px-5 py-3 text-left">Total</th>
                  {data.warehouses.map((w) => (
                    <td key={w.warehouse_id} className="px-3 py-3 text-right">{cell(sum(stock.filter((s) => s.warehouse_id === w.warehouse_id)))}</td>
                  ))}
                  <td className="bg-stone-50 px-3 py-3 text-right">{mt(total)}</td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </section>

      <section className={panel}>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-200 px-5 py-3">
          <h2 className="text-[15px] font-semibold">To do</h2>
          <div className="flex flex-wrap gap-2">
            <input className={`${control} w-64`} type="search" aria-label="Search to do" placeholder="Search customer, truck, order…" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
            <select className={control} aria-label="Warehouse" value={warehouse} onChange={(e) => { setWarehouse(e.target.value); setPage(1); }}>
              <option value="">All warehouses</option>
              {data.warehouses.map((w) => (
                <option key={w.warehouse_id} value={w.warehouse_id}>{w.name}</option>
              ))}
            </select>
            <button type="button" className={quietButton} onClick={() => go('dispatch')}>Open dispatch</button>
          </div>
        </div>
        <div className="flex gap-1 overflow-x-auto border-b border-stone-200 px-3">
          {tabs.map((t) => (
            <button
              key={t.label}
              type="button"
              aria-pressed={tab === t.id}
              onClick={() => { setTab(t.id); setPage(1); }}
              className={`whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-semibold ${tab === t.id ? 'border-emerald-700 text-emerald-800' : 'border-transparent text-stone-500 hover:text-stone-800'}`}
            >
              {t.label}
              <span className="ml-2 rounded-full bg-stone-100 px-2 py-0.5 text-xs tabular-nums text-stone-600">
                {found.filter((f) => !t.id || f.step === t.id).length}
              </span>
            </button>
          ))}
        </div>
        {todo.length === 0 ? (
          <div className="p-5"><Empty>{query || warehouse || tab ? 'Nothing matches.' : 'Nothing to do.'}</Empty></div>
        ) : (
          <>
            <ul className="divide-y divide-stone-100">
              {info.shown.map((t) => (
                <li key={t.key} className="flex items-center gap-4 px-5 py-3">
                  <span className={`h-2 w-2 shrink-0 rounded-full ${t.dot}`} />
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold">{t.order.customer_name}</div>
                    <div className="truncate text-xs text-stone-500">
                      #{t.order.order_no} · {name.product(t.order.product_id)} · {t.note}
                    </div>
                  </div>
                  <span className="whitespace-nowrap text-sm font-bold tabular-nums">{mt(t.quantity)}</span>
                  <button type="button" className={`${quietButton} w-28`} onClick={() => go('dispatch', t.step)}>{t.action}</button>
                </li>
              ))}
            </ul>
            <div className="px-5 pb-3">
              <Pager info={info} onPage={setPage} />
            </div>
          </>
        )}
      </section>
    </div>
  );
}
