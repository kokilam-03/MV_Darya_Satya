import { useState } from 'react';
import { ArrowLeft, FileSpreadsheet } from 'lucide-react';
import { Badge } from './Badge';
import { Card, Empty, Pager, inputClass, lookup, mt, paginate, primaryButton, quietButton, round, today, useBusy, type Order, type PageProps } from './shared';

const key = (name: string) => name.trim().toLowerCase();

/** One row per customer name. Cancelled orders are listed but not counted. */
function customers(orders: Order[]) {
  const groups = new Map<string, Order[]>();
  orders.forEach((o) => groups.set(key(o.customer_name), [...(groups.get(key(o.customer_name)) ?? []), o]));
  return [...groups].map(([id, own]) => {
    const live = own.filter((o) => o.status !== 'CANCELLED');
    const ordered = round(live.reduce((t, o) => t + o.quantity, 0));
    const delivered = round(live.reduce((t, o) => t + o.delivered, 0));
    return {
      id,
      name: own[0].customer_name,
      orders: own,
      count: live.length,
      ordered,
      delivered,
      pending: round(Math.max(0, ordered - delivered)),
      last: own.map((o) => o.order_date).sort().at(-1)!,
    };
  });
}

function History({ data, customer, onBack }: { data: PageProps['data']; customer: ReturnType<typeof customers>[number]; onBack: () => void }) {
  const name = lookup(data);
  const [page, setPage] = useState(1);
  const [error, setError] = useState('');
  const [busy, run] = useBusy();
  const info = paginate(customer.orders, page);
  const trucksOf = (orderId: string) => data.trucks.filter((t) => t.order_id === orderId);
  const day = (time: string | null) => (time ? new Date(time).toLocaleDateString('en-IN', { dateStyle: 'medium' }) : '');
  const stage = { PLANNED: 'Waiting to load', LOADED: 'On the road', DELIVERED: 'Delivered' };

  const download = () =>
    void run(async () => {
      setError('');
      const sheets = [
        {
          name: 'Orders',
          headers: ['Order', 'Date', 'Company', 'Product', 'Ordered (MT)', 'Delivered (MT)', 'Status'],
          rows: customer.orders.map((o) => [`#${o.order_no}`, o.order_date, name.company(o.company_id), name.product(o.product_id), o.quantity, o.delivered, o.status.replace('_', ' ')]),
        },
        {
          name: 'Trucks',
          headers: ['Order', 'Truck', 'Product', 'Warehouse', 'Quantity (MT)', 'Status', 'Delivered on', 'Driver', 'Driver phone'],
          rows: customer.orders.flatMap((o) => trucksOf(o.order_id).map((t) => [`#${o.order_no}`, t.truck_no, name.product(o.product_id), name.warehouse(t.warehouse_id), t.quantity, stage[t.status], day(t.delivered_at), t.driver_name, t.driver_phone])),
        },
      ];
      const response = await fetch('/api/export/excel', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sheets }) }).catch(() => null);
      if (!response?.ok) {
        setError('The Excel file could not be made. Check that the app is running, then try again.');
        return;
      }
      const link = document.createElement('a');
      link.href = URL.createObjectURL(await response.blob());
      link.download = `${customer.name.replace(/[^\p{L}\p{N}]+/gu, '-')}-history-${today()}.xlsx`;
      link.click();
      URL.revokeObjectURL(link.href);
    });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button type="button" className={`${quietButton} inline-flex items-center gap-1.5`} onClick={onBack}>
            <ArrowLeft className="h-4 w-4" /> All customers
          </button>
          <h2 className="text-lg font-semibold">{customer.name}</h2>
        </div>
        <button type="button" className={`${primaryButton} inline-flex items-center gap-2`} disabled={busy} onClick={download}>
          <FileSpreadsheet className="h-4 w-4" /> Download Excel
        </button>
      </div>
      {error && <p role="alert" className="text-sm font-semibold text-rose-700">{error}</p>}

      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-stone-200 bg-stone-200 lg:grid-cols-4">
        {[
          ['Orders', String(customer.count)],
          ['Ordered', mt(customer.ordered)],
          ['Delivered', mt(customer.delivered)],
          ['Pending', mt(customer.pending)],
        ].map(([label, value]) => (
          <div key={label} className="bg-white px-5 py-4">
            <div className="text-[13px] text-stone-500">{label}</div>
            <div className={`text-2xl font-semibold tabular-nums ${label === 'Pending' && customer.pending > 0 ? 'text-amber-700' : ''}`}>{value}</div>
          </div>
        ))}
      </div>

      <Card title="Order history · newest first">
        <ul className="divide-y divide-stone-100">
          {info.shown.map((o) => (
            <li key={o.order_id} className="py-3">
              <div className="flex flex-wrap items-center gap-3">
                <div className="min-w-0 flex-1">
                  <div className="font-semibold">#{o.order_no} · {name.product(o.product_id)}</div>
                  <div className="text-xs text-stone-500">{o.order_date} · {name.company(o.company_id)}</div>
                </div>
                <span className="text-sm tabular-nums">{mt(o.delivered)} of <b>{mt(o.quantity)}</b> delivered</span>
                <Badge status={o.status} />
              </div>
              {trucksOf(o.order_id).length > 0 && (
                <ul className="mt-2 space-y-1 rounded-md bg-stone-50 px-3 py-2 text-xs text-stone-600">
                  {trucksOf(o.order_id).map((t) => (
                    <li key={t.truck_id} className="flex flex-wrap justify-between gap-2">
                      <span><b className="text-stone-800">{t.truck_no}</b> · {name.warehouse(t.warehouse_id)} · {mt(t.quantity)}{(t.driver_name || t.driver_phone) && ` · ${[t.driver_name, t.driver_phone].filter(Boolean).join(' ')}`}</span>
                      <span>{stage[t.status]}{t.delivered_at && ` on ${day(t.delivered_at)}`}</span>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
        <Pager info={info} onPage={setPage} />
      </Card>
    </div>
  );
}

export function CustomersPage({ data }: PageProps) {
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState('');
  const [page, setPage] = useState(1);

  const all = customers(data.orders);
  const chosen = all.find((c) => c.id === open);
  if (chosen) return <History data={data} customer={chosen} onBack={() => setOpen('')} />;

  // Customers we still owe goods come first, then the most recent.
  const rows = all
    .filter((c) => c.id.includes(key(search)))
    .sort((a, b) => Number(b.pending > 0) - Number(a.pending > 0) || b.last.localeCompare(a.last) || a.name.localeCompare(b.name));
  const info = paginate(rows, page);

  return (
    <Card>
      <input className={`${inputClass} !mt-0 mb-3 max-w-xs`} type="search" aria-label="Search customer" placeholder="Search customer…" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
      {rows.length === 0 ? (
        <Empty>{search ? 'No customer matches.' : 'Customers appear here after their first order.'}</Empty>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="border-b border-stone-200 text-left text-xs uppercase tracking-wide text-stone-500">
                <tr>
                  <th className="py-2 pr-3 font-semibold">Customer</th>
                  <th className="py-2 pr-3 text-right font-semibold">Orders</th>
                  <th className="py-2 pr-3 text-right font-semibold">Ordered</th>
                  <th className="py-2 pr-3 text-right font-semibold">Delivered</th>
                  <th className="py-2 pr-3 text-right font-semibold">Pending</th>
                  <th className="py-2 pr-3 font-semibold">Last order</th>
                  <th />
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {info.shown.map((c) => (
                  <tr key={c.id} className="cursor-pointer hover:bg-stone-50" onClick={() => setOpen(c.id)}>
                    <td className="py-3 pr-3 font-semibold">{c.name}</td>
                    <td className="py-3 pr-3 text-right tabular-nums">{c.count}</td>
                    <td className="py-3 pr-3 text-right tabular-nums">{mt(c.ordered)}</td>
                    <td className="py-3 pr-3 text-right tabular-nums">{mt(c.delivered)}</td>
                    <td className={`py-3 pr-3 text-right font-bold tabular-nums ${c.pending > 0 ? 'text-amber-700' : 'text-stone-400'}`}>{mt(c.pending)}</td>
                    <td className="py-3 pr-3 text-stone-500">{c.last}</td>
                    <td className="py-3 text-right">
                      <button type="button" className={quietButton} aria-label={`History of ${c.name}`}>History</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager info={info} onPage={setPage} />
        </>
      )}
    </Card>
  );
}
