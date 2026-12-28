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
  const [picked, setPicked] = useState<Array<{ id: string; typed: string | null }>>([]);
  const [filters, setFilters] = useState(noFilters);
  const [page, setPage] = useState(1);
  const [busy, run] = useBusy();
  const [editingId, setEditingId] = useState('');
  const editing = data.orders.find((o) => o.order_id === editingId);

  const amount = Number(quantity);
  // While changing an order, what it already holds counts as free for it.
  const ownTrucks = (warehouseId: string) =>
    editing?.product_id === product
      ? data.trucks.filter((t) => t.order_id === editingId && t.warehouse_id === warehouseId && t.status === 'PLANNED').reduce((sum, t) => sum + t.quantity, 0)
      : 0;
  const stock = data.warehouses.map((w) => ({ ...w, free: round(freeStock(data, w.warehouse_id, product, editingId) + ownTrucks(w.warehouse_id)) }));
  const free = round(stock.reduce((sum, w) => sum + w.free, 0));
  const waiting = round(
    data.orders.filter((o) => o.product_id === product && o.order_id !== editingId).reduce((sum, o) => sum + o.unassigned, 0),
  );
  // Boxes the user has not typed in take what is still needed, in the order they were clicked.
  const freeIn = (id: string) => stock.find((w) => w.warehouse_id === id)?.free ?? 0;
  let left = round(amount - picked.reduce((sum, p) => sum + Number(p.typed ?? 0), 0));
  const allocation = picked.map((p) => {
    if (p.typed !== null) return { ...p, quantity: Number(p.typed) };
    const quantity = round(Math.max(0, Math.min(freeIn(p.id), left)));
    left = round(left - quantity);
    return { ...p, quantity };
  });
  const sources = allocation.filter((a) => a.quantity > 0).map((a) => ({ warehouse_id: a.id, quantity: a.quantity }));
  const chosen = round(sources.reduce((sum, x) => sum + x.quantity, 0));
  const tooMuch = allocation.some((a) => a.quantity > freeIn(a.id)) || (amount > 0 && chosen > amount);
  const short = amount > free ? round(amount - free) : 0;
  const ready = company && customer.trim() && product && amount > 0 && !tooMuch;

  const toggle = (id: string) =>
    setPicked(picked.some((p) => p.id === id) ? picked.filter((p) => p.id !== id) : [...picked, { id, typed: null }]);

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

  const clear = () => {
    setEditingId('');
    setCompany('');
    setCustomer('');
    setQuantity('');
    setPicked([]);
  };

  const startChange = (o: (typeof data.orders)[number]) => {
    setEditingId(o.order_id);
    setCompany(o.company_id);
    setCustomer(o.customer_name);
    setProduct(o.product_id);
    setQuantity(String(o.quantity));
    // A single warehouse giving everything follows the quantity if it is changed.
    const whole = o.sources.length === 1 && o.sources[0].quantity === o.quantity;
    setPicked(o.sources.map((s) => ({ id: s.warehouse_id, typed: whole ? null : String(s.quantity) })));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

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
      const body = { company_id: company, customer_name: customer, product_id: product, quantity: amount, order_date: editing?.order_date ?? today(), sources };
      const ok = editing
        ? await act(`orders/${editingId}`, body, 'PUT', `Order #${editing.order_no} changed.`)
        : await act('orders', body, 'POST', 'Order saved and sent to the dispatch team.');
      if (ok) clear();
    });
  };

  return (
    <div className="space-y-5">
      {editing && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <span>
            <b>Changing order #{editing.order_no}</b> ({editing.customer_name}).
            {editing.planned > 0 && ' If you change the product, quantity or warehouse, its trucks are removed and must be added again.'}
          </span>
          <button type="button" className={quietButton} onClick={clear}>Keep as it was</button>
        </div>
      )}
      <form className="grid items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(260px,1fr)]" onSubmit={submit}>
        <div className="space-y-4">
          <Card title="1. Customer">
            <div className="grid gap-4 sm:grid-cols-2">
              <Choice label="Company" value={company} onChange={setCompany} options={data.companies.map((c) => ({ id: c.company_id, label: c.name }))} />
              <Field label="Customer">
                <input className={inputClass} list="customers" value={customer} onChange={(e) => setCustomer(e.target.value)} placeholder="Type or pick a name" />
                <datalist id="customers">
                  {data.customers.map((c) => (
                    <option key={c.name} value={c.name} />
                  ))}
                </datalist>
              </Field>
            </div>
          </Card>

          <Card title="2. Product and quantity">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Product">
                <select className={inputClass} value={product} onChange={(e) => { setProduct(e.target.value); setPicked([]); }}>
                  {data.products.map((p) => (
                    <option key={p.product_id} value={p.product_id}>{p.name}</option>
                  ))}
                </select>
              </Field>
              <Field label="Quantity (MT)">
                <input className={inputClass} type="number" min="0.001" step="0.001" inputMode="decimal" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
              </Field>
            </div>
          </Card>

          <Card title="3. Take from warehouse">
            <p className="-mt-2 text-sm text-stone-500">{amount > 0 ? 'Click one or more. The quantity fills by itself.' : 'Enter the quantity first.'}</p>
            <div className="mt-3 grid gap-3 sm:grid-cols-2 2xl:grid-cols-4">
              {stock.map((w) => {
                const row = allocation.find((a) => a.id === w.warehouse_id);
                const usable = w.free > 0 && amount > 0;
                return (
                  <div key={w.warehouse_id} className={`rounded-md border-2 ${row ? (row.quantity > w.free ? 'border-rose-400 bg-rose-50' : 'border-blue-600 bg-blue-50') : 'border-stone-200'} ${usable || row ? '' : 'opacity-50'}`}>
                    <button type="button" aria-pressed={!!row} disabled={!usable && !row} onClick={() => toggle(w.warehouse_id)} className="flex w-full items-center gap-3 p-3 text-left">
                      <span className={`grid h-5 w-5 shrink-0 place-items-center rounded border-2 text-xs font-bold text-white ${row ? 'border-blue-700 bg-blue-700' : 'border-stone-300 bg-white'}`}>{row ? '✓' : ''}</span>
                      <span>
                        <span className="block font-semibold">{w.name}</span>
                        <span className="block text-sm text-stone-500">{w.free > 0 ? `${mt(w.free)} available` : 'No stock'}</span>
                      </span>
                    </button>
                    {row && (
                      <label className="block px-3 pb-3 text-xs font-semibold text-stone-600">
                        Take (MT)
                        <input className={inputClass} type="number" min="0" max={w.free} step="0.001" inputMode="decimal" value={row.typed ?? String(row.quantity)} onChange={(e) => setPicked(picked.map((p) => (p.id === w.warehouse_id ? { ...p, typed: e.target.value } : p)))} />
                        {row.typed === null && row.quantity === 0 && <span className="mt-1 block font-normal text-stone-500">Already covered. Type a quantity here to split.</span>}
                      </label>
                    )}
                  </div>
                );
              })}
            </div>
          </Card>
        </div>

        <Card title="Order summary" className="lg:sticky lg:top-20">
          <dl className="space-y-2 text-sm">
            {[
              ['Company', company ? name.company(company) : '–'],
              ['Customer', customer.trim() || '–'],
              ['Product', product ? name.product(product) : '–'],
              ['Quantity', amount > 0 ? mt(amount) : '–'],
              ...sources.map((x) => [name.warehouse(x.warehouse_id), mt(x.quantity)]),
            ].map(([label, value]) => (
              <div key={label} className="flex justify-between gap-3">
                <dt className="text-stone-500">{label}</dt>
                <dd className="text-right font-semibold">{value}</dd>
              </div>
            ))}
          </dl>
          {amount > 0 && (
            <div className={`mt-4 rounded-md px-3 py-2.5 text-sm font-semibold ${tooMuch || short > 0 ? 'bg-rose-50 text-rose-800' : chosen === amount ? 'bg-emerald-50 text-emerald-900' : 'bg-amber-50 text-amber-900'}`} role="status">
              {tooMuch
                ? 'A warehouse quantity is too high.'
                : short > 0
                  ? `Not enough stock: only ${mt(free)} is available. ${mt(short)} is short.`
                  : chosen === amount
                    ? '✓ Full quantity chosen'
                    : `${mt(round(amount - chosen))} more to choose`}
            </div>
          )}
          <button className={`${primaryButton} mt-4 w-full`} disabled={!ready || busy}>{editing ? 'Save changes' : 'Send to dispatch'}</button>
          {waiting > 0 && <p className="mt-2 text-xs text-stone-500">{mt(waiting)} of earlier orders is still waiting for trucks.</p>}
        </Card>
      </form>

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
                        <td className="whitespace-nowrap py-3 text-right">
                          {o.status !== 'CANCELLED' && o.sent === 0 && (
                            <div className="flex justify-end gap-2">
                              <button type="button" className={quietButton} onClick={() => startChange(o)}>Change</button>
                              <button
                                type="button"
                                className={quietButton}
                                onClick={() => {
                                  const trucks = o.planned > 0 ? '\nIts trucks will be removed too.' : '';
                                  if (!window.confirm(`Cancel order #${o.order_no} for ${o.customer_name}?${trucks}\nThis cannot be undone.`)) return;
                                  if (o.order_id === editingId) clear();
                                  void act(`orders/${o.order_id}/cancel`, undefined, 'POST', 'Order cancelled.');
                                }}
                              >
                                Cancel
                              </button>
                            </div>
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
