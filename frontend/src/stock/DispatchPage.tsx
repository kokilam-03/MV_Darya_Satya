import { useEffect, useState, type FormEvent } from 'react';
import { Phone, Plus, Trash2, Undo2, X } from 'lucide-react';
import {
  Empty,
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
  type Order,
  type PageProps,
  type TruckRow,
} from './shared';

export type Step = 'all' | 'add' | 'load' | 'road' | 'done';
type TruckInput = { key: number; warehouse: string; truckNo: string; quantity: string; driver?: string; phone?: string };

/** The calendar day of a saved time, in this computer's time zone. */
const dayOf = (time: string | null) => (time ? new Date(time).toLocaleDateString('en-CA') : '');
const sum = (rows: Array<{ quantity: number }>) => round(rows.reduce((total, r) => total + r.quantity, 0));
const many = (n: number) => `${n} ${n === 1 ? 'truck' : 'trucks'}`;

/** Warehouses a new truck may load from for this order, oldest stock first (FIFO). */
function loadingPoints(data: PageProps['data'], order: Order) {
  const onTrucks = (id: string) =>
    data.trucks.filter((t) => t.order_id === order.order_id && t.warehouse_id === id).reduce((sum, t) => sum + t.quantity, 0);
  const chosen = new Map(order.sources.map((s) => [s.warehouse_id, s.quantity]));
  const unchosen =
    order.quantity -
    order.sources.reduce((sum, s) => sum + s.quantity, 0) -
    data.warehouses.reduce((sum, w) => sum + Math.max(0, onTrucks(w.warehouse_id) - (chosen.get(w.warehouse_id) ?? 0)), 0);

  return data.warehouses
    .map((w) => {
      const free = freeStock(data, w.warehouse_id, order.product_id, order.order_id);
      const held = Math.max(0, (chosen.get(w.warehouse_id) ?? 0) - onTrucks(w.warehouse_id));
      const allowed = chosen.size ? held + Math.max(0, unchosen) : order.unassigned;
      return { ...w, max: round(Math.max(0, Math.min(free, allowed, order.unassigned))), held, oldest: oldestDate(data, w.warehouse_id, order.product_id) };
    })
    .filter((w) => w.max > 0)
    .sort((a, b) => Number(b.held > 0) - Number(a.held > 0) || a.oldest.localeCompare(b.oldest));
}

/** Splits what is left to send into trucks of one size, using the warehouses in order. */
function splitIntoTrucks(points: ReturnType<typeof loadingPoints>, total: number, size: number) {
  const rows: TruckInput[] = [];
  let left = total;
  for (const point of points) {
    let inWarehouse = Math.min(point.max, left);
    while (inWarehouse > 0 && rows.length < 50) {
      const load = round(Math.min(size, inWarehouse));
      rows.push({ key: rows.length + 1, warehouse: point.warehouse_id, truckNo: '', quantity: String(load) });
      inWarehouse = round(inWarehouse - load);
      left = round(left - load);
    }
  }
  return rows;
}

function AddTrucks({ data, act, order }: PageProps & { order: Order }) {
  const points = loadingPoints(data, order);
  const [size, setSize] = useState('');
  // One empty truck to start with; nothing is filled in until the user types.
  const [rows, setRows] = useState<TruckInput[]>(() =>
    points.length ? [{ key: 1, warehouse: points[0].warehouse_id, truckNo: '', quantity: '' }] : [],
  );
  const [busy, run] = useBusy();

  const total = round(rows.reduce((sum, r) => sum + Number(r.quantity), 0));
  const overloaded = points.some(
    (p) => round(rows.filter((r) => r.warehouse === p.warehouse_id).reduce((sum, r) => sum + Number(r.quantity), 0)) > p.max,
  );
  const ready = rows.length > 0 && rows.every((r) => r.truckNo.trim() && Number(r.quantity) > 0) && total <= order.unassigned && !overloaded;
  const update = (key: number, patch: Partial<TruckInput>) => setRows(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    void run(async () => {
      await act(
        `orders/${order.order_id}/trucks`,
        { trucks: rows.map((r) => ({ warehouse_id: r.warehouse, truck_no: r.truckNo, quantity: Number(r.quantity), driver_name: r.driver ?? '', driver_phone: r.phone ?? '' })) },
        'POST',
        `${rows.length} ${rows.length === 1 ? 'truck' : 'trucks'} added. Next: load them.`,
      );
    });
  };

  return (
    <form className="space-y-3" onSubmit={submit}>
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-sm font-semibold text-stone-600">
          Same load on every truck (MT, optional)
          <input className={`${inputClass} !w-40 block`} type="number" min="0.001" step="0.001" value={size} onChange={(e) => setSize(e.target.value)} />
        </label>
        <button type="button" className={`${quietButton} py-3.5`} disabled={!(Number(size) > 0)} onClick={() => setRows(splitIntoTrucks(points, order.unassigned, Number(size)))}>
          Split into trucks
        </button>
      </div>

      {rows.map((row, index) => (
        <div key={row.key} className="grid gap-2 rounded-md border border-stone-200 bg-white p-3 sm:grid-cols-[52px_1fr_1.2fr_80px_auto] sm:items-center">
          <span className="text-sm font-bold text-stone-500">Truck {index + 1}</span>
          <input className={`${inputClass} !mt-0 uppercase`} aria-label={`Truck ${index + 1} number`} placeholder="Truck number" value={row.truckNo} onChange={(e) => update(row.key, { truckNo: e.target.value })} />
          <select className={`${inputClass} !mt-0`} aria-label={`Truck ${index + 1} warehouse`} value={row.warehouse} onChange={(e) => update(row.key, { warehouse: e.target.value })}>
            {points.map((p) => (
              <option key={p.warehouse_id} value={p.warehouse_id}>
                {p.name} (up to {mt(p.max)})
              </option>
            ))}
          </select>
          <input className={`${inputClass} !mt-0`} aria-label={`Truck ${index + 1} quantity in MT`} type="number" min="0.001" step="0.001" placeholder="MT" value={row.quantity} onChange={(e) => update(row.key, { quantity: e.target.value })} />
          <button type="button" aria-label={`Remove truck ${index + 1}`} className="justify-self-end rounded-lg p-2 text-stone-400 hover:bg-rose-50 hover:text-rose-700" onClick={() => setRows(rows.filter((r) => r.key !== row.key))}>
            <Trash2 className="h-4 w-4" />
          </button>
          <div className="grid gap-2 sm:col-span-3 sm:col-start-2 sm:grid-cols-2">
            <input className={`${inputClass} !mt-0`} aria-label={`Truck ${index + 1} driver name`} placeholder="Driver name" maxLength={60} value={row.driver ?? ''} onChange={(e) => update(row.key, { driver: e.target.value })} />
            <input className={`${inputClass} !mt-0`} aria-label={`Truck ${index + 1} driver phone`} placeholder="Driver phone" type="tel" maxLength={20} value={row.phone ?? ''} onChange={(e) => update(row.key, { phone: e.target.value })} />
          </div>
        </div>
      ))}

      <button
        type="button"
        className="inline-flex items-center gap-1 text-sm font-semibold text-blue-700 hover:underline"
        onClick={() => setRows([...rows, { key: Math.max(0, ...rows.map((r) => r.key)) + 1, warehouse: points[0].warehouse_id, truckNo: '', quantity: '' }])}
      >
        <Plus className="h-4 w-4" /> Add another truck
      </button>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-stone-200 pt-3">
        <span className={`text-sm font-semibold ${total > order.unassigned || overloaded ? 'text-rose-700' : 'text-stone-600'}`}>
          {mt(total)} of {mt(order.unassigned)} on these trucks
          {overloaded && ' · more than a warehouse has'}
        </span>
        <div className="flex gap-2">
          <button className={primaryButton} disabled={!ready || busy}>Save trucks</button>
        </div>
      </div>
    </form>
  );
}

/** Who to call about a truck, with a small form to add or correct it. */
function Driver({ act, truck }: { act: PageProps['act']; truck: TruckRow }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [busy, run] = useBusy();
  const locked = truck.status === 'DELIVERED' && !canUndo(truck);
  const known = truck.driver_name || truck.driver_phone;

  const edit = () => {
    setName(truck.driver_name);
    setPhone(truck.driver_phone);
    setOpen(true);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      if (await act(`trucks/${truck.truck_id}/driver`, { driver_name: name, driver_phone: phone }, 'PUT', 'Driver saved.')) setOpen(false);
    });
  };

  if (open) {
    return (
      <form className="mt-1.5 flex flex-wrap gap-1.5 font-normal" onSubmit={submit}>
        <input className={`${inputClass} !mt-0 !w-32 !py-1`} aria-label="Driver name" placeholder="Driver name" maxLength={60} autoFocus value={name} onChange={(e) => setName(e.target.value)} />
        <input className={`${inputClass} !mt-0 !w-36 !py-1`} aria-label="Driver phone" placeholder="Phone" type="tel" maxLength={20} value={phone} onChange={(e) => setPhone(e.target.value)} />
        <button className={quietButton} disabled={busy}>Save</button>
        <button type="button" className="px-1 text-xs font-semibold text-stone-500" onClick={() => setOpen(false)}>Close</button>
      </form>
    );
  }
  return (
    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs font-normal text-stone-500">
      {truck.driver_name && <span>{truck.driver_name}</span>}
      {truck.driver_phone && (
        <a className="inline-flex items-center gap-1 font-semibold text-blue-700 hover:underline" href={`tel:${truck.driver_phone.replace(/[^+0-9]/g, '')}`}>
          <Phone className="h-3 w-3" /> {truck.driver_phone}
        </a>
      )}
      {!locked && (
        <button type="button" className="font-semibold text-stone-400 underline hover:text-stone-700" onClick={edit}>
          {known ? 'Edit' : 'Add driver'}
        </button>
      )}
    </div>
  );
}

/** Delivered, on the road, waiting to load and not yet on a truck, as one bar. */
function Progress({ order, trucks }: { order: Order; trucks: TruckRow[] }) {
  const part = (status: TruckRow['status']) => `${(sum(trucks.filter((t) => t.status === status)) / order.quantity) * 100}%`;
  return (
    <div className="flex h-1.5 overflow-hidden rounded-full bg-stone-200">
      <span className="bg-emerald-600" style={{ width: part('DELIVERED') }} />
      <span className="bg-violet-600" style={{ width: part('LOADED') }} />
      <span className="bg-sky-500" style={{ width: part('PLANNED') }} />
    </div>
  );
}

const PILL: Record<TruckRow['status'] | 'NONE', [string, string]> = {
  NONE: ['Needs truck', 'bg-amber-100 text-amber-800'],
  PLANNED: ['To load', 'bg-sky-100 text-sky-800'],
  LOADED: ['On road', 'bg-violet-100 text-violet-800'],
  DELIVERED: ['Delivered', 'bg-emerald-100 text-emerald-800'],
};
const Pill = ({ status }: { status: keyof typeof PILL }) => (
  <span className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-bold ${PILL[status][1]}`}>{PILL[status][0]}</span>
);

/** Only what was done today can be undone; the server checks this too. */
const canUndo = (t: TruckRow) => dayOf(t.status === 'DELIVERED' ? t.delivered_at : t.loaded_at) === today();

/** Everything about one order, sliding in from the right. */
function Drawer({ data, act, order, onClose }: PageProps & { order: Order; onClose: () => void }) {
  const name = lookup(data);
  const [busy, run] = useBusy();
  const [adding, setAdding] = useState(false);
  const trucks = data.trucks.filter((t) => t.order_id === order.order_id);
  const inStatus = (status: TruckRow['status']) => trucks.filter((t) => t.status === status);
  const canPlan = order.unassigned > 0 && loadingPoints(data, order).length > 0;
  const showForm = canPlan && (adding || trucks.length === 0);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const move = (path: string, list: TruckRow[], word: string) =>
    void run(() => act(path, { truck_ids: list.map((t) => t.truck_id) }, 'POST', `${many(list.length)} ${word}`));
  const link = 'inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold text-stone-500 hover:bg-stone-100 hover:text-stone-900';
  const step = 'w-20 rounded-md border border-blue-700 px-2 py-1 text-xs font-bold text-blue-700 hover:bg-blue-700 hover:text-white disabled:opacity-50';

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-stone-900/30" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={`Order ${order.order_no}`} className="flex h-full w-full max-w-2xl flex-col bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <header className="flex items-start justify-between gap-3 border-b border-stone-200 px-6 py-4">
          <div>
            <h2 className="text-lg font-bold">{order.customer_name}</h2>
            <p className="text-sm text-stone-500">
              #{order.order_no} · {order.order_date} · {name.company(order.company_id)} · {mt(order.quantity)} {name.product(order.product_id)}
            </p>
            <p className="text-sm text-stone-500">
              Load from: {order.sources.length ? order.sources.map((s) => `${name.warehouse(s.warehouse_id)} ${mt(s.quantity)}`).join(', ') : 'any warehouse'}
            </p>
          </div>
          <button type="button" aria-label="Close" className="rounded-md p-1.5 text-stone-500 hover:bg-stone-100" onClick={onClose}>
            <X className="h-5 w-5" />
          </button>
        </header>

        <dl className="grid grid-cols-4 gap-px border-b border-stone-200 bg-stone-200">
          {[
            ['Needs truck', order.unassigned],
            ['To load', order.planned],
            ['On road', sum(inStatus('LOADED'))],
            ['Delivered', order.delivered],
          ].map(([label, value]) => (
            <div key={label} className="bg-stone-50 px-4 py-2.5">
              <dt className="text-xs text-stone-500">{label}</dt>
              <dd className={`text-base font-bold tabular-nums ${value ? '' : 'text-stone-300'}`}>{mt(value as number)}</dd>
            </div>
          ))}
        </dl>

        <div className="flex-1 space-y-4 overflow-y-auto px-6 py-4">
          {trucks.length > 0 && (
            <table className="w-full text-sm">
              <thead className="border-b border-stone-200 text-left text-xs text-stone-500">
                <tr>
                  <th className="py-2 pr-2 font-semibold">Truck</th>
                  <th className="py-2 pr-2 font-semibold">Warehouse</th>
                  <th className="py-2 pr-2 text-right font-semibold">MT</th>
                  <th className="py-2 pr-2 font-semibold">Status</th>
                  <th className="py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {trucks.map((t) => (
                  <tr key={t.truck_id}>
                    <td className="py-2.5 pr-2 font-bold">
                      {t.truck_no}
                      <Driver act={act} truck={t} />
                    </td>
                    <td className="py-2.5 pr-2 text-stone-600">{name.warehouse(t.warehouse_id)}</td>
                    <td className="py-2.5 pr-2 text-right tabular-nums">{t.quantity}</td>
                    <td className="py-2.5 pr-2">
                      <Pill status={t.status} />
                      {t.delivered_at && <div className="mt-0.5 text-[11px] text-stone-400">{new Date(t.delivered_at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</div>}
                    </td>
                    <td className="py-2.5">
                      <div className="flex items-center justify-end gap-1">
                        {t.status !== 'PLANNED' && canUndo(t) && (
                          <button type="button" className={link} disabled={busy} aria-label={`Undo ${t.truck_no}`} onClick={() => move('trucks/undo', [t], t.status === 'DELIVERED' ? 'moved back to On road.' : 'moved back to To load. Stock returned.')}>
                            <Undo2 className="h-3.5 w-3.5" /> Undo
                          </button>
                        )}
                        {t.status === 'PLANNED' && (
                          <>
                            <button type="button" className={link} disabled={busy} aria-label={`Remove ${t.truck_no}`} onClick={() => void run(() => act(`trucks/${t.truck_id}`, undefined, 'DELETE', 'Truck removed.'))}>
                              <Trash2 className="h-3.5 w-3.5" /> Remove
                            </button>
                            <button type="button" className={step} disabled={busy} onClick={() => move('trucks/load', [t], 'loaded. Stock reduced.')}>Load</button>
                          </>
                        )}
                        {t.status === 'LOADED' && (
                          <button type="button" className={step} disabled={busy} onClick={() => move('trucks/deliver', [t], 'delivered.')}>Deliver</button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {order.unassigned > 0 && !canPlan && <p className="rounded-md bg-rose-50 px-3 py-2.5 text-sm font-semibold text-rose-800">No stock for the remaining {mt(order.unassigned)}. Waiting for purchase.</p>}
          {canPlan && !showForm && (
            <button type="button" className={`${quietButton} inline-flex items-center gap-1.5`} onClick={() => setAdding(true)}>
              <Plus className="h-4 w-4" /> Add trucks for {mt(order.unassigned)}
            </button>
          )}
          {showForm && (
            <section>
              <h3 className="mb-2 text-sm font-bold">Add trucks · {mt(order.unassigned)}</h3>
              <AddTrucks key={`${order.order_id}-${order.unassigned}`} data={data} act={act} order={order} />
            </section>
          )}
        </div>

        {(inStatus('PLANNED').length > 1 || inStatus('LOADED').length > 1) && (
          <footer className="flex justify-end gap-2 border-t border-stone-200 px-6 py-3">
            {inStatus('PLANNED').length > 1 && (
              <button type="button" className={primaryButton} disabled={busy} onClick={() => move('trucks/load', inStatus('PLANNED'), 'loaded. Stock reduced.')}>Load all {inStatus('PLANNED').length}</button>
            )}
            {inStatus('LOADED').length > 1 && (
              <button type="button" className={primaryButton} disabled={busy} onClick={() => move('trucks/deliver', inStatus('LOADED'), 'delivered.')}>Deliver all {inStatus('LOADED').length}</button>
            )}
          </footer>
        )}
      </div>
    </div>
  );
}

export function DispatchPage({ data, act, first = 'all' }: PageProps & { first?: Step }) {
  const name = lookup(data);
  const [step, setStep] = useState<Step>(first);
  const [search, setSearch] = useState('');
  const [warehouse, setWarehouse] = useState('');
  const [selected, setSelected] = useState('');
  const [page, setPage] = useState(1);

  const trucksOf = (id: string) => data.trucks.filter((t) => t.order_id === id);
  const has = (o: Order, status: TruckRow['status']) => trucksOf(o.order_id).some((t) => t.status === status);
  const inStep: Record<Step, (o: Order) => boolean> = {
    all: (o) => o.status !== 'CANCELLED' && o.status !== 'DELIVERED',
    add: (o) => o.unassigned > 0,
    load: (o) => has(o, 'PLANNED'),
    road: (o) => has(o, 'LOADED'),
    done: (o) => has(o, 'DELIVERED'),
  };
  const query = search.trim().toLowerCase();
  const found = data.orders
    // An order with no warehouse chosen can be loaded anywhere, so every warehouse sees it.
    .filter((o) => !warehouse || o.sources.some((s) => s.warehouse_id === warehouse) || trucksOf(o.order_id).some((t) => t.warehouse_id === warehouse) || (o.unassigned > 0 && !o.sources.length))
    .filter((o) => `${o.customer_name} #${o.order_no} ${name.product(o.product_id)} ${trucksOf(o.order_id).map((t) => `${t.truck_no} ${t.driver_name} ${t.driver_phone}`).join(' ')}`.toLowerCase().includes(query));
  const list = found
    .filter(inStep[step])
    // The first order goes first; finished ones are listed newest first.
    .sort((a, b) => (step === 'done' ? b.order_no - a.order_no : a.order_no - b.order_no));
  const info = paginate(list, page);
  const chosen = data.orders.find((o) => o.order_id === selected);
  const todays = (at: 'loaded_at' | 'delivered_at') => sum(data.trucks.filter((t) => dayOf(t[at]) === today()));

  const tabs: Array<{ id: Step; label: string }> = [
    { id: 'all', label: 'Open' },
    { id: 'add', label: 'Needs truck' },
    { id: 'load', label: 'To load' },
    { id: 'road', label: 'On road' },
    { id: 'done', label: 'Delivered' },
  ];
  const control = 'rounded-md border border-stone-300 bg-white px-3 py-1.5 text-sm';

  return (
    <div className="space-y-3">
      <p className="text-sm text-stone-500">
        Today: <b className="text-stone-900">{mt(todays('loaded_at'))}</b> loaded · <b className="text-stone-900">{mt(todays('delivered_at'))}</b> delivered
      </p>

      <section className="rounded-lg border border-stone-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-200 px-4">
          <div className="flex overflow-x-auto">
            {tabs.map((t) => (
              <button key={t.id} type="button" aria-pressed={step === t.id} onClick={() => { setStep(t.id); setPage(1); }}
                className={`whitespace-nowrap border-b-2 px-3 py-3 text-sm font-semibold ${step === t.id ? 'border-blue-700 text-blue-700' : 'border-transparent text-stone-500 hover:text-stone-900'}`}>
                {t.label}
                <span className="ml-1.5 rounded-full bg-stone-100 px-1.5 py-0.5 text-xs tabular-nums text-stone-600">{found.filter(inStep[t.id]).length}</span>
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-2 py-2">
            <input className={`${control} w-64`} type="search" aria-label="Search dispatch" placeholder="Search customer, truck, driver…" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
            <select className={control} aria-label="Warehouse" value={warehouse} onChange={(e) => { setWarehouse(e.target.value); setPage(1); }}>
              <option value="">All warehouses</option>
              {data.warehouses.map((w) => (
                <option key={w.warehouse_id} value={w.warehouse_id}>{w.name}</option>
              ))}
            </select>
          </div>
        </div>

        {list.length === 0 ? (
          <div className="p-4"><Empty>{query || warehouse ? 'Nothing matches.' : 'No orders here.'}</Empty></div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[820px] text-sm">
                <thead className="bg-stone-50 text-left text-xs text-stone-500">
                  <tr>
                    <th className="w-16 px-4 py-2.5 font-semibold">Order</th>
                    <th className="px-3 py-2.5 font-semibold">Customer</th>
                    <th className="px-3 py-2.5 font-semibold">Product</th>
                    <th className="px-3 py-2.5 text-right font-semibold">Quantity</th>
                    <th className="w-52 px-3 py-2.5 font-semibold">Delivered</th>
                    <th className="px-3 py-2.5 font-semibold">Status</th>
                    <th className="px-4 py-2.5" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {info.shown.map((o) => (
                    <tr key={o.order_id} className="cursor-pointer hover:bg-blue-50/50" onClick={() => setSelected(o.order_id)}>
                      <td className="px-4 py-3 text-stone-500">#{o.order_no}</td>
                      <td className="px-3 py-3">
                        <div className="font-semibold">{o.customer_name}</div>
                        <div className="text-xs text-stone-500">{name.company(o.company_id)} · {o.order_date}</div>
                      </td>
                      <td className="px-3 py-3">{name.product(o.product_id)}</td>
                      <td className="whitespace-nowrap px-3 py-3 text-right font-semibold tabular-nums">{mt(o.quantity)}</td>
                      <td className="px-3 py-3">
                        <Progress order={o} trucks={trucksOf(o.order_id)} />
                        <div className="mt-1 text-xs tabular-nums text-stone-500">{mt(o.delivered)} of {mt(o.quantity)}</div>
                      </td>
                      <td className="px-3 py-3">
                        <div className="flex flex-wrap gap-1">
                          {o.unassigned > 0 && <Pill status="NONE" />}
                          {has(o, 'PLANNED') && <Pill status="PLANNED" />}
                          {has(o, 'LOADED') && <Pill status="LOADED" />}
                          {o.status === 'DELIVERED' && <Pill status="DELIVERED" />}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button type="button" className={quietButton} aria-label={`Open order ${o.order_no}`}>Open</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="px-4 pb-3">
              <Pager info={info} onPage={setPage} />
            </div>
          </>
        )}
      </section>

      {chosen && <Drawer key={chosen.order_id} data={data} act={act} order={chosen} onClose={() => setSelected('')} />}
    </div>
  );
}
