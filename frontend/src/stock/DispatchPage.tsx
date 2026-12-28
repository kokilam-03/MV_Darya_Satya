import { Fragment, useState, type FormEvent } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import {
  Card,
  Empty,
  Pager,
  freeStock,
  inputClass,
  lookup,
  mt,
  oldestDate,
  paginate,
  today,
  primaryButton,
  quietButton,
  round,
  useBusy,
  type Order,
  type PageProps,
  type TruckRow,
} from './shared';

type Step = 'add' | 'load' | 'road' | 'done';

/** The calendar day of a saved time, in this computer's time zone. */
const dayOf = (time: string | null) => (time ? new Date(time).toLocaleDateString('en-CA') : '');
type TruckInput = { key: number; warehouse: string; truckNo: string; quantity: string };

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

function AddTrucks({ data, act, order, onClose }: PageProps & { order: Order; onClose: () => void }) {
  const points = loadingPoints(data, order);
  const [size, setSize] = useState('25');
  const [rows, setRows] = useState<TruckInput[]>(() =>
    points.length ? splitIntoTrucks(points, order.unassigned, 25) : [],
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
      const ok = await act(
        `orders/${order.order_id}/trucks`,
        { trucks: rows.map((r) => ({ warehouse_id: r.warehouse, truck_no: r.truckNo, quantity: Number(r.quantity) })) },
        'POST',
        `${rows.length} ${rows.length === 1 ? 'truck' : 'trucks'} added. Next: load them.`,
      );
      if (ok) onClose();
    });
  };

  return (
    <form className="mt-4 space-y-3 rounded-xl bg-stone-50 p-4" onSubmit={submit}>
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-sm font-semibold text-stone-600">
          Each truck carries (MT)
          <input className={`${inputClass} !w-40 block`} type="number" min="0.001" step="0.001" value={size} onChange={(e) => setSize(e.target.value)} />
        </label>
        <button type="button" className={`${quietButton} py-3.5`} disabled={!(Number(size) > 0)} onClick={() => setRows(splitIntoTrucks(points, order.unassigned, Number(size)))}>
          Split into trucks
        </button>
      </div>

      {rows.map((row, index) => (
        <div key={row.key} className="grid gap-2 rounded-xl border border-stone-200 bg-white p-3 sm:grid-cols-[70px_1fr_1.3fr_130px_auto] sm:items-center">
          <span className="text-sm font-bold text-stone-500">Truck {index + 1}</span>
          <input className={`${inputClass} !mt-0 uppercase`} aria-label={`Truck ${index + 1} number`} placeholder="Truck number" value={row.truckNo} onChange={(e) => update(row.key, { truckNo: e.target.value })} />
          <select className={`${inputClass} !mt-0`} aria-label={`Truck ${index + 1} warehouse`} value={row.warehouse} onChange={(e) => update(row.key, { warehouse: e.target.value })}>
            {points.map((p) => (
              <option key={p.warehouse_id} value={p.warehouse_id}>
                {p.name} (up to {mt(p.max)})
              </option>
            ))}
          </select>
          <input className={`${inputClass} !mt-0`} aria-label={`Truck ${index + 1} quantity in MT`} type="number" min="0.001" step="0.001" value={row.quantity} onChange={(e) => update(row.key, { quantity: e.target.value })} />
          <button type="button" aria-label={`Remove truck ${index + 1}`} className="justify-self-end rounded-lg p-2 text-stone-400 hover:bg-rose-50 hover:text-rose-700" onClick={() => setRows(rows.filter((r) => r.key !== row.key))}>
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      ))}

      <button
        type="button"
        className="inline-flex items-center gap-1 text-sm font-semibold text-emerald-700 hover:underline"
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
          <button type="button" className={quietButton} onClick={onClose}>Cancel</button>
          <button className={primaryButton} disabled={!ready || busy}>Save trucks</button>
        </div>
      </div>
    </form>
  );
}

/** Orders still needing trucks: the first order received is the first to send. */
function SendQueue({ data, act, query }: PageProps & { query: string }) {
  const name = lookup(data);
  const [openId, setOpenId] = useState('');
  const [page, setPage] = useState(1);
  const queue = data.orders
    .filter((o) => o.unassigned > 0)
    .reverse()
    .map((order, index) => ({ order, position: index + 1 }));
  const rows = queue.filter(({ order }) =>
    `${order.customer_name} #${order.order_no} ${name.product(order.product_id)} ${name.company(order.company_id)}`.toLowerCase().includes(query),
  );
  const info = paginate(rows, page);

  if (rows.length === 0) return <Empty>{query ? 'Nothing matches your search.' : 'Every order has its trucks. New orders appear here automatically.'}</Empty>;

  return (
    <Card title="Send queue · first order goes first">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[820px] text-sm">
          <thead className="border-b border-stone-200 text-left text-xs uppercase tracking-wide text-stone-500">
            <tr>
              <th className="w-12 py-2 font-semibold">No.</th>
              <th className="py-2 pr-3 font-semibold">Customer</th>
              <th className="py-2 pr-3 font-semibold">Product</th>
              <th className="py-2 pr-3 font-semibold">Load from</th>
              <th className="py-2 pr-3 text-right font-semibold">Remaining</th>
              <th className="w-44 py-2 pr-3 font-semibold">Delivered</th>
              <th className="py-2" />
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100">
            {info.shown.map(({ order, position }) => {
              const points = loadingPoints(data, order);
              const open = openId === order.order_id && points.length > 0;
              return (
                <Fragment key={order.order_id}>
                  <tr className={open ? 'bg-emerald-50' : 'hover:bg-stone-50'}>
                    <td className="py-3">
                      <span className={`grid h-7 w-7 place-items-center rounded-full text-xs font-bold ${position === 1 ? 'bg-amber-400 text-stone-900' : 'bg-stone-100 text-stone-600'}`}>{position}</span>
                    </td>
                    <td className="py-3 pr-3">
                      <div className="font-semibold">{order.customer_name}</div>
                      <div className="text-xs text-stone-500">#{order.order_no} · {order.order_date} · {name.company(order.company_id)}</div>
                    </td>
                    <td className="py-3 pr-3">{name.product(order.product_id)}</td>
                    <td className="py-3 pr-3 text-stone-600">
                      {order.sources.length === 0
                        ? 'Any warehouse'
                        : order.sources.map((s) => <div key={s.warehouse_id}>{name.warehouse(s.warehouse_id)} {mt(s.quantity)}</div>)}
                    </td>
                    <td className="whitespace-nowrap py-3 pr-3 text-right text-base font-bold tabular-nums">{mt(order.unassigned)}</td>
                    <td className="py-3 pr-3">
                      <div className="h-2 overflow-hidden rounded-full bg-stone-200">
                        <div className="h-full bg-emerald-600" style={{ width: `${Math.min(100, (order.delivered / order.quantity) * 100)}%` }} />
                      </div>
                      <div className="mt-1 text-xs tabular-nums text-stone-500">{mt(order.delivered)} of {mt(order.quantity)}</div>
                    </td>
                    <td className="whitespace-nowrap py-3 text-right">
                      {points.length === 0 ? (
                        <span className="rounded-full bg-rose-50 px-2.5 py-1 text-xs font-bold text-rose-800">No stock</span>
                      ) : (
                        <button type="button" className={open ? quietButton : primaryButton} onClick={() => setOpenId(open ? '' : order.order_id)}>
                          {open ? 'Close' : 'Add trucks'}
                        </button>
                      )}
                    </td>
                  </tr>
                  {open && (
                    <tr>
                      <td colSpan={7} className="pb-4">
                        <AddTrucks data={data} act={act} order={order} onClose={() => setOpenId('')} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      <Pager info={info} onPage={setPage} />
    </Card>
  );
}

/** One table for each later step: tick several trucks and move them on together. */
function Trucks({ data, act, step, query }: PageProps & { step: 'load' | 'road' | 'done'; query: string }) {
  const name = lookup(data);
  const [picked, setPicked] = useState<string[]>([]);
  const [page, setPage] = useState(1);
  const [todayOnly, setTodayOnly] = useState(true);
  const [busy, run] = useBusy();

  const status: TruckRow['status'] = step === 'load' ? 'PLANNED' : step === 'road' ? 'LOADED' : 'DELIVERED';
  const orderOf = (t: TruckRow) => data.orders.find((o) => o.order_id === t.order_id)!;
  const trucks = data.trucks
    .filter((t) => t.status === status)
    .filter((t) => step !== 'done' || !todayOnly || dayOf(t.delivered_at) === today())
    .filter((t) =>
      `${t.truck_no} ${orderOf(t).customer_name} #${orderOf(t).order_no} ${name.product(orderOf(t).product_id)} ${name.warehouse(t.warehouse_id)}`.toLowerCase().includes(query),
    )
    // Waiting work: first order first. Finished work: latest delivery first.
    .sort((a, b) => (step === 'done' ? (b.delivered_at ?? '').localeCompare(a.delivered_at ?? '') : orderOf(a).order_no - orderOf(b).order_no));
  const info = paginate(trucks, page);
  const selected = picked.filter((id) => trucks.some((t) => t.truck_id === id));
  const action = step === 'load' ? { path: 'trucks/load', label: 'Mark loaded', done: 'loaded. Stock reduced.' } : { path: 'trucks/deliver', label: 'Mark delivered', done: 'delivered.' };

  const move = (ids: string[]) =>
    void run(async () => {
      if (await act(action.path, { truck_ids: ids }, 'POST', `${ids.length} ${ids.length === 1 ? 'truck' : 'trucks'} ${action.done}`)) setPicked([]);
    });

  const dayToggle = step === 'done' && (
    <div className="mb-3 flex justify-end">
      <button type="button" className={quietButton} onClick={() => { setTodayOnly(!todayOnly); setPage(1); }}>
        {todayOnly ? 'Show all days' : 'Show today only'}
      </button>
    </div>
  );

  if (trucks.length === 0)
    return (
      <>
        {dayToggle}
        <Empty>{query ? 'Nothing matches your search.' : step === 'load' ? 'No trucks waiting to load.' : step === 'road' ? 'No trucks on the road.' : todayOnly ? 'Nothing delivered today.' : 'No deliveries yet.'}</Empty>
      </>
    );

  const allShown = info.shown.every((t) => selected.includes(t.truck_id));

  return (
    <Card>
      {dayToggle}
      {step !== 'done' && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <span className="text-sm text-stone-500">Tick trucks to update several at once.</span>
          <button type="button" className={primaryButton} disabled={selected.length === 0 || busy} onClick={() => move(selected)}>
            {action.label} ({selected.length})
          </button>
        </div>
      )}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] text-sm">
          <thead className="border-b border-stone-200 text-left text-xs uppercase tracking-wide text-stone-500">
            <tr>
              {step !== 'done' && (
                <th className="w-8 py-2">
                  <input
                    type="checkbox"
                    aria-label="Select all trucks on this page"
                    checked={allShown}
                    onChange={() =>
                      setPicked(allShown ? selected.filter((id) => !info.shown.some((t) => t.truck_id === id)) : [...new Set([...selected, ...info.shown.map((t) => t.truck_id)])])
                    }
                  />
                </th>
              )}
              <th className="py-2 pr-3 font-semibold">Truck</th>
              <th className="py-2 pr-3 font-semibold">Customer</th>
              <th className="py-2 pr-3 font-semibold">Product</th>
              <th className="py-2 pr-3 font-semibold">Warehouse</th>
              <th className="py-2 pr-3 text-right font-semibold">Quantity</th>
              {step === 'done' && <th className="py-2 pr-3 font-semibold">Delivered on</th>}
              {step !== 'done' && <th className="py-2" />}
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100">
            {info.shown.map((t) => {
              const order = orderOf(t);
              return (
                <tr key={t.truck_id} className="hover:bg-stone-50">
                  {step !== 'done' && (
                    <td className="py-3">
                      <input
                        type="checkbox"
                        aria-label={`Select ${t.truck_no}`}
                        checked={selected.includes(t.truck_id)}
                        onChange={() => setPicked(selected.includes(t.truck_id) ? selected.filter((id) => id !== t.truck_id) : [...selected, t.truck_id])}
                      />
                    </td>
                  )}
                  <td className="whitespace-nowrap py-3 pr-3 font-bold">{t.truck_no}</td>
                  <td className="py-3 pr-3">
                    <div className="font-semibold">{order.customer_name}</div>
                    <div className="text-xs text-stone-500">Order #{order.order_no}</div>
                  </td>
                  <td className="py-3 pr-3">{name.product(order.product_id)}</td>
                  <td className="py-3 pr-3">{name.warehouse(t.warehouse_id)}</td>
                  <td className="py-3 pr-3 text-right font-semibold tabular-nums">{mt(t.quantity)}</td>
                  {step === 'done' && <td className="whitespace-nowrap py-3 pr-3 text-stone-500">{t.delivered_at && new Date(t.delivered_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</td>}
                  {step !== 'done' && (
                    <td className="py-3">
                      <div className="flex justify-end gap-2 whitespace-nowrap">
                        {step === 'load' && (
                          <button type="button" className={quietButton} disabled={busy} onClick={() => void run(() => act(`trucks/${t.truck_id}`, undefined, 'DELETE', 'Truck removed.'))}>
                            Remove
                          </button>
                        )}
                        <button type="button" className={quietButton} disabled={busy} onClick={() => move([t.truck_id])}>{action.label}</button>
                      </div>
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <Pager info={info} onPage={setPage} />
    </Card>
  );
}

export function DispatchPage({ data, act }: PageProps) {
  const [step, setStep] = useState<Step>('add');
  const [search, setSearch] = useState('');
  const query = search.trim().toLowerCase();

  const total = (rows: Array<{ quantity: number }>) => round(rows.reduce((sum, r) => sum + r.quantity, 0));
  const inStatus = (status: TruckRow['status']) => data.trucks.filter((t) => t.status === status);
  const waitingOrders = data.orders.filter((o) => o.unassigned > 0);
  const deliveredToday = data.trucks.filter((t) => dayOf(t.delivered_at) === today());
  const loadedToday = data.trucks.filter((t) => dayOf(t.loaded_at) === today());
  const trucks = (n: number) => `${n} ${n === 1 ? 'truck' : 'trucks'}`;

  const tiles: Array<{ id: Step; title: string; value: string; hint: string; bar: string }> = [
    { id: 'add', title: 'Remaining to send', value: mt(round(waitingOrders.reduce((sum, o) => sum + o.unassigned, 0))), hint: `${waitingOrders.length} ${waitingOrders.length === 1 ? 'order needs' : 'orders need'} trucks`, bar: 'bg-amber-400' },
    { id: 'load', title: 'Waiting to load', value: mt(total(inStatus('PLANNED'))), hint: trucks(inStatus('PLANNED').length), bar: 'bg-sky-500' },
    { id: 'road', title: 'On the road', value: mt(total(inStatus('LOADED'))), hint: `${trucks(inStatus('LOADED').length)} · mark delivery here`, bar: 'bg-indigo-500' },
    { id: 'done', title: 'Delivered today', value: mt(total(deliveredToday)), hint: trucks(deliveredToday.length), bar: 'bg-emerald-600' },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-sm text-stone-600">
          <span className="font-bold text-stone-900">Today, {new Date().toLocaleDateString('en-IN', { dateStyle: 'medium' })}</span>
          {' · '}
          {data.orders.filter((o) => o.order_date === today() && o.status !== 'CANCELLED').length} new orders · {mt(total(loadedToday))} loaded
        </div>
        <input className={`${inputClass} !mt-0 !w-72`} type="search" aria-label="Search" placeholder="Search customer, truck, order…" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tiles.map((t) => (
          <button
            key={t.id}
            type="button"
            aria-pressed={step === t.id}
            onClick={() => setStep(t.id)}
            className={`overflow-hidden rounded-2xl border bg-white text-left ${step === t.id ? 'border-emerald-700 ring-2 ring-emerald-700' : 'border-stone-200 hover:border-stone-400'}`}
          >
            <div className={`h-1.5 ${t.bar}`} />
            <div className="p-4">
              <div className="text-xs font-semibold uppercase tracking-wide text-stone-500">{t.title}</div>
              <div className="mt-1 text-2xl font-bold tabular-nums">{t.value}</div>
              <div className="text-sm text-stone-500">{t.hint}</div>
            </div>
          </button>
        ))}
      </div>

      {step === 'add' ? (
        <SendQueue key={query} data={data} act={act} query={query} />
      ) : (
        <Trucks key={step + query} data={data} act={act} step={step} query={query} />
      )}
    </div>
  );
}
