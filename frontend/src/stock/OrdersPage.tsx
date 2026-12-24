import { useState, type FormEvent } from 'react';
import { Badge } from './Badge';
import {
  Card,
  Choice,
  Empty,
  Field,
  Filter,
  Pager,
  freeStock,
  inputClass,
  lookup,
  mt,
  oldestDate,
  paginate,
  primaryButton,
  quietButton,
  round,
  today,
  useBusy,
  type PageProps,
} from './shared';

const noFilters = { from: '', to: '', company: '', product: '', warehouse: '' };

export function OrdersPage({ data, act }: PageProps) {
  const name = lookup(data);
  const [company, setCompany] = useState('');
  const [customer, setCustomer] = useState('');
  const [product, setProduct] = useState(data.products[0]?.product_id ?? '');
  const [quantity, setQuantity] = useState('');
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [filters, setFilters] = useState(noFilters);
  const [page, setPage] = useState(1);
  const [busy, run] = useBusy();

  const amount = Number(quantity);
  const stock = data.warehouses.map((w) => ({ ...w, free: freeStock(data, w.warehouse_id, product) }));
  const free = round(stock.reduce((sum, w) => sum + w.free, 0));
  const waiting = round(
    data.orders.filter((o) => o.product_id === product).reduce((sum, o) => sum + o.unassigned, 0),
  );
  const sources = stock
    .map((w) => ({ warehouse_id: w.warehouse_id, quantity: Number(picked[w.warehouse_id] ?? 0) }))
    .filter((x) => x.quantity > 0);
  const chosen = round(sources.reduce((sum, x) => sum + x.quantity, 0));
  const tooMuch = stock.some((w) => Number(picked[w.warehouse_id] ?? 0) > w.free) || (amount > 0 && chosen > amount);
  const short = amount > free ? round(amount - free) : 0;
  const ready = company && customer.trim() && product && amount > 0 && !tooMuch;

  /** Takes the quantity from the warehouses holding the oldest stock first. */
  const fillOldestFirst = () => {
    let left = amount;
    const next: Record<string, string> = {};
    [...stock]
      .filter((w) => w.free > 0)
      .sort((a, b) => oldestDate(data, a.warehouse_id, product).localeCompare(oldestDate(data, b.warehouse_id, product)))
      .forEach((w) => {
        const take = round(Math.min(w.free, left));
        if (take > 0) next[w.warehouse_id] = String(take);
        left = round(left - take);
      });
    setPicked(next);
  };

  /** Quantity each warehouse supplies to an order, from the trucks on it. */
  const supplied = (orderId: string) => {
    // The choice made on the order, or else where its trucks load.
    const onOrder = data.orders.find((o) => o.order_id === orderId)!.sources;
    if (onOrder.length) return onOrder.map((s): [string, number] => [s.warehouse_id, s.quantity]);
    const totals = new Map<string, number>();
    data.trucks
      .filter((t) => t.order_id === orderId)
      .forEach((t) => totals.set(t.warehouse_id, round((totals.get(t.warehouse_id) ?? 0) + t.quantity)));
    return [...totals];
  };

  const change = (patch: Partial<typeof noFilters>) => {
    setFilters({ ...filters, ...patch });
    setPage(1);
  };
  const rows = data.orders.filter(
    (o) =>
      (!filters.from || o.order_date >= filters.from) &&
      (!filters.to || o.order_date <= filters.to) &&
      (!filters.company || o.company_id === filters.company) &&
      (!filters.product || o.product_id === filters.product) &&
      (!filters.warehouse || supplied(o.order_id).some(([id]) => id === filters.warehouse)),
  );
  const info = paginate(rows, page);
  const warehouseOptions = data.warehouses.map((w) => ({ id: w.warehouse_id, label: w.name }));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    const unplaced = round(amount - chosen);
    if (short > 0) {
      if (!window.confirm(`We do not have enough ${name.product(product)} right now.\n\nOrdered: ${mt(amount)}\nAvailable: ${mt(free)}\nShort: ${mt(short)}\n\nOK = save the order and send the rest when stock arrives.\nCancel = change the order.`)) return;
    } else if (unplaced > 0) {
      if (!window.confirm(`${mt(unplaced)} has no warehouse chosen.\n\nOK = let the dispatch team choose it.\nCancel = choose the warehouse now.`)) return;
    }
    void run(async () => {
      const ok = await act(
        'orders',
        { company_id: company, customer_name: customer, product_id: product, quantity: amount, order_date: today(), sources },
        'POST',
        'Order saved and sent to the dispatch team.',
      );
      if (ok) {
        setCustomer('');
        setQuantity('');
        setPicked({});
      }
    });
  };

  return (
    <div className="space-y-5">
      <Card title="New customer order">
        <form className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4" onSubmit={submit}>
          <Choice label="Company" value={company} onChange={setCompany} options={data.companies.map((c) => ({ id: c.company_id, label: c.name }))} />
          <Field label="Customer">
            <input className={inputClass} list="customers" value={customer} onChange={(e) => setCustomer(e.target.value)} placeholder="Type or pick a name" />
            <datalist id="customers">
              {data.customers.map((c) => (
                <option key={c.name} value={c.name} />
              ))}
            </datalist>
          </Field>
          <Field label="Product">
            <select className={inputClass} value={product} onChange={(e) => { setProduct(e.target.value); setPicked({}); }}>
              {data.products.map((p) => (
                <option key={p.product_id} value={p.product_id}>{p.name}</option>
              ))}
            </select>
          </Field>
          <Field label="Quantity (MT)">
            <input className={inputClass} type="number" min="0.001" step="0.001" inputMode="decimal" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
          </Field>

          <fieldset className="sm:col-span-2 xl:col-span-4">
            <legend className="text-sm font-semibold text-stone-600">Take from which warehouse? (MT)</legend>
            <button type="button" className="text-sm font-semibold text-emerald-700 hover:underline disabled:text-stone-400" disabled={!(amount > 0) || free <= 0} onClick={fillOldestFirst}>
              Fill oldest stock first (FIFO)
            </button>
            <div className="mt-1.5 grid gap-3 sm:grid-cols-3">
              {stock.map((w) => {
                const oldest = oldestDate(data, w.warehouse_id, product);
                const value = Number(picked[w.warehouse_id] ?? 0);
                return (
                  <label key={w.warehouse_id} className={`block rounded-xl border p-3 ${value > w.free ? 'border-rose-300 bg-rose-50' : value > 0 ? 'border-emerald-700 bg-emerald-50' : 'border-stone-200'}`}>
                    <span className="flex items-baseline justify-between gap-2">
                      <span className="font-semibold">{w.name}</span>
                      <span className={`text-sm font-bold tabular-nums ${w.free > 0 ? 'text-emerald-800' : 'text-stone-400'}`}>{w.free > 0 ? mt(w.free) : 'No stock'}</span>
                    </span>
                    <span className="block text-xs text-stone-500">{w.free > 0 && oldest ? `Oldest stock: ${oldest}` : 'Nothing to take'}</span>
                    <input className={inputClass} type="number" min="0" max={w.free} step="0.001" inputMode="decimal" placeholder="0" disabled={w.free <= 0} value={picked[w.warehouse_id] ?? ''} onChange={(e) => setPicked({ ...picked, [w.warehouse_id]: e.target.value })} />
                  </label>
                );
              })}
            </div>
          </fieldset>

          {short > 0 && (
            <p role="alert" className="rounded-xl bg-rose-50 px-3.5 py-3 text-sm font-semibold text-rose-800 sm:col-span-2 xl:col-span-4">
              Not enough stock: only {mt(free)} {name.product(product)} is available. {mt(short)} is short.
            </p>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3 sm:col-span-2 xl:col-span-4">
            <span className={`text-sm ${tooMuch ? 'font-semibold text-rose-700' : 'text-stone-500'}`}>
              {tooMuch ? 'A warehouse quantity is too high.' : amount > 0 ? `Chosen ${mt(chosen)} of ${mt(amount)}` : 'Enter the quantity, then choose the warehouses.'}
              {waiting > 0 && ` · ${mt(waiting)} of earlier orders is still waiting for trucks`}
            </span>
            <button className={primaryButton} disabled={!ready || busy}>Send to dispatch</button>
          </div>
        </form>
      </Card>

      <Card title="All orders">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <Field label="From date">
            <input className={inputClass} type="date" value={filters.from} max={filters.to || undefined} onChange={(e) => change({ from: e.target.value })} />
          </Field>
          <Field label="To date">
            <input className={inputClass} type="date" value={filters.to} min={filters.from || undefined} onChange={(e) => change({ to: e.target.value })} />
          </Field>
          <Filter label="Company" value={filters.company} onChange={(v) => change({ company: v })} all="All companies" options={data.companies.map((c) => ({ id: c.company_id, label: c.name }))} />
          <Filter label="Product" value={filters.product} onChange={(v) => change({ product: v })} all="All products" options={data.products.map((p) => ({ id: p.product_id, label: p.name }))} />
          <Filter label="Warehouse" value={filters.warehouse} onChange={(v) => change({ warehouse: v })} all="All warehouses" options={warehouseOptions} />
        </div>
        <div className="mt-3 flex justify-end">
          <button type="button" className={quietButton} onClick={() => { setFilters(noFilters); setPage(1); }}>Reset filters</button>
        </div>

        {rows.length === 0 ? (
          <div className="mt-3"><Empty>No orders match.</Empty></div>
        ) : (
          <>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[860px] text-sm">
                <thead className="border-b border-stone-200 text-left text-xs uppercase tracking-wide text-stone-500">
                  <tr>
                    <th className="py-2 pr-3 font-semibold">Order</th>
                    <th className="py-2 pr-3 font-semibold">Customer</th>
                    <th className="py-2 pr-3 font-semibold">Company / Product</th>
                    <th className="py-2 pr-3 font-semibold">From warehouse</th>
                    <th className="py-2 pr-3 text-right font-semibold">Quantity</th>
                    <th className="py-2 pr-3 font-semibold">Status</th>
                    <th className="py-2" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {info.shown.map((o) => {
                    const sources = supplied(o.order_id);
                    return (
                      <tr key={o.order_id} className="hover:bg-stone-50">
                        <td className="whitespace-nowrap py-3 pr-3">
                          <div className="font-semibold">#{o.order_no}</div>
                          <div className="text-xs text-stone-500">{o.order_date}</div>
                        </td>
                        <td className="py-3 pr-3 font-semibold">{o.customer_name}</td>
                        <td className="py-3 pr-3">
                          <div>{name.company(o.company_id)}</div>
                          <div className="text-xs text-stone-500">{name.product(o.product_id)}</div>
                        </td>
                        <td className="py-3 pr-3">
                          {sources.length === 0 && <span className="text-stone-400">Not assigned yet</span>}
                          {sources.map(([id, qty]) => (
                            <div key={id}>{name.warehouse(id)} <span className="tabular-nums text-stone-500">{mt(qty)}</span></div>
                          ))}
                        </td>
                        <td className="py-3 pr-3 text-right tabular-nums">
                          <div className="font-bold">{mt(o.quantity)}</div>
                          <div className="text-xs text-stone-500">{mt(o.sent)} sent</div>
                        </td>
                        <td className="whitespace-nowrap py-3 pr-3"><Badge status={o.status} /></td>
                        <td className="py-3 text-right">
                          {o.status === 'NEW' && (
                            <button
                              type="button"
                              className={quietButton}
                              onClick={() => {
                                if (window.confirm(`Cancel order #${o.order_no}?`))
                                  void act(`orders/${o.order_id}/cancel`, undefined, 'POST', 'Order cancelled.');
                              }}
                            >
                              Cancel
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <Pager info={info} onPage={setPage} />
          </>
        )}
      </Card>
    </div>
  );
}
