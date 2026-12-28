import { useState, type ReactNode } from 'react';
import { FileSpreadsheet, FileText } from 'lucide-react';
import {
  Card,
  Empty,
  Field,
  Filter,
  billTotals,
  inputClass,
  lookup,
  mt,
  primaryButton,
  quietButton,
  round,
  rupees,
  today,
  useBusy,
  type PageProps,
} from './shared';

type Sheet = { name: string; headers: string[]; rows: Array<Array<string | number>> };

const BOUGHT = '#1d4ed8';
const DELIVERED = '#d97706';

const dayOf = (time: string | null) => (time ? new Date(time).toLocaleDateString('en-CA') : '');

/** Adds up values that share a key, largest first. */
function totals<T>(rows: T[], key: (row: T) => string, value: (row: T) => number) {
  const out = new Map<string, number>();
  rows.forEach((r) => out.set(key(r), round((out.get(key(r)) ?? 0) + value(r))));
  return [...out].sort((a, b) => b[1] - a[1]);
}

/** Horizontal bars with the value written beside each one. */
function Bars({ title, rows, colour }: { title: string; rows: Array<[string, number]>; colour: string }) {
  const largest = Math.max(1, ...rows.map((r) => r[1]));
  return (
    <Card title={title} className="break-inside-avoid">
      {rows.length === 0 ? (
        <Empty>Nothing to show.</Empty>
      ) : (
        <ul className="space-y-2.5">
          {rows.map(([label, value]) => (
            <li key={label} title={`${label}: ${mt(value)}`} className="grid grid-cols-[minmax(0,9rem)_1fr_5rem] items-center gap-3 text-sm">
              <span className="truncate text-stone-600">{label}</span>
              <span className="block h-4">
                <span className="block h-full rounded-r" style={{ width: `${(value / largest) * 100}%`, background: colour }} />
              </span>
              <span className="text-right font-semibold tabular-nums">{mt(value)}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** Bought and delivered side by side for each day, or each month over long periods. */
function Trend({ bought, delivered }: { bought: Array<{ date: string; quantity: number }>; delivered: Array<{ date: string; quantity: number }> }) {
  const dates = [...bought, ...delivered].map((r) => r.date).sort();
  const monthly = new Set(dates).size > 16;
  const bucket = (date: string) => (monthly ? date.slice(0, 7) : date);
  const keys = [...new Set(dates.map(bucket))].slice(-16);
  const at = (rows: typeof bought, key: string) => round(rows.filter((r) => bucket(r.date) === key).reduce((s, r) => s + r.quantity, 0));
  const largest = Math.max(1, ...keys.flatMap((k) => [at(bought, k), at(delivered, k)]));
  const label = (key: string) =>
    new Date(`${key}${monthly ? '-01' : ''}T00:00`).toLocaleDateString('en-IN', monthly ? { month: 'short', year: '2-digit' } : { day: 'numeric', month: 'short' });

  return (
    <Card title={`Bought and delivered by ${monthly ? 'month' : 'date'} (MT)`} className="break-inside-avoid">
      {keys.length === 0 ? (
        <Empty>Nothing to show.</Empty>
      ) : (
        <>
          <div className="mb-3 flex gap-5 text-xs text-stone-600">
            {[['Bought', BOUGHT], ['Delivered', DELIVERED]].map(([name, colour]) => (
              <span key={name} className="flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm" style={{ background: colour }} />
                {name}
              </span>
            ))}
          </div>
          <div className="flex items-end gap-2 overflow-x-auto">
            {keys.map((k) => (
              <div key={k} className="min-w-[56px] flex-1 text-center">
                <div className="flex h-48 items-end justify-center gap-0.5 border-b border-stone-300">
                  {[[at(bought, k), BOUGHT, 'Bought'], [at(delivered, k), DELIVERED, 'Delivered']].map(([value, colour, name]) => (
                    <div key={name} title={`${label(k)} · ${name}: ${mt(value as number)}`} className="flex h-full w-6 flex-col justify-end">
                      {(value as number) > 0 && <span className="text-[10px] tabular-nums text-stone-500">{value}</span>}
                      <span className="block rounded-t" style={{ height: `${((value as number) / largest) * 88}%`, background: colour as string }} />
                    </div>
                  ))}
                </div>
                <div className="mt-1 text-[11px] text-stone-500">{label(k)}</div>
              </div>
            ))}
          </div>
        </>
      )}
    </Card>
  );
}

function Table({ sheet }: { sheet: Sheet }): ReactNode {
  if (sheet.rows.length === 0) return <Empty>No records.</Empty>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm print:text-[11px]">
        <thead className="border-b border-stone-200 text-left text-xs uppercase tracking-wide text-stone-500">
          <tr>
            {sheet.headers.map((h, i) => (
              <th key={h} className={`py-2 pr-3 font-semibold ${typeof sheet.rows[0][i] === 'number' ? 'text-right' : ''}`}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-stone-100">
          {sheet.rows.map((row, r) => (
            <tr key={r} className="break-inside-avoid">
              {row.map((value, i) => (
                <td key={i} className={`py-2 pr-3 ${typeof value === 'number' ? 'text-right tabular-nums' : ''}`}>
                  {typeof value === 'number' ? value.toLocaleString('en-IN') : value}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ReportsPage({ data }: PageProps) {
  const name = lookup(data);
  const [filters, setFilters] = useState({ from: '', to: '', company: '', product: '', warehouse: '' });
  const [view, setView] = useState(0);
  const [error, setError] = useState('');
  const [busy, run] = useBusy();
  const change = (patch: Partial<typeof filters>) => setFilters({ ...filters, ...patch });

  const inDates = (date: string) => (!filters.from || date >= filters.from) && (!filters.to || date <= filters.to);
  const matches = (company: string, product: string) =>
    (!filters.company || company === filters.company) && (!filters.product || product === filters.product);
  const inWarehouse = (id: string) => !filters.warehouse || id === filters.warehouse;

  const purchases = data.purchases
    .filter((p) => inDates(p.purchase_date) && matches(p.company_id, p.product_id) && inWarehouse(p.warehouse_id))
    .sort((a, b) => a.purchase_date.localeCompare(b.purchase_date));
  const orders = data.orders
    .filter(
      (o) =>
        o.status !== 'CANCELLED' &&
        inDates(o.order_date) &&
        matches(o.company_id, o.product_id) &&
        (!filters.warehouse ||
          o.sources.some((s) => s.warehouse_id === filters.warehouse) ||
          data.trucks.some((t) => t.order_id === o.order_id && t.warehouse_id === filters.warehouse)),
    )
    .sort((a, b) => a.order_no - b.order_no);
  const deliveries = data.trucks
    .filter((t) => t.status === 'DELIVERED')
    .map((t) => ({ truck: t, order: data.orders.find((o) => o.order_id === t.order_id)!, date: dayOf(t.delivered_at), quantity: t.quantity }))
    .filter((d) => inDates(d.date) && matches(d.order.company_id, d.order.product_id) && inWarehouse(d.truck.warehouse_id))
    .sort((a, b) => a.date.localeCompare(b.date));
  // Stock is what is in the warehouses now, so the dates do not apply to it.
  const stock = data.stock.filter((s) => matches(s.company_id, s.product_id) && inWarehouse(s.warehouse_id));

  const sum = (rows: Array<{ quantity: number }>) => round(rows.reduce((t, r) => t + r.quantity, 0));
  const value = purchases.reduce((t, p) => t + billTotals(p).total, 0);

  const sheets: Sheet[] = [
    {
      name: 'Stock',
      headers: ['Product', 'Warehouse', 'Company', 'Quantity (MT)'],
      rows: stock.map((s) => [name.product(s.product_id), name.warehouse(s.warehouse_id), name.company(s.company_id), s.quantity]),
    },
    {
      name: 'Purchases',
      headers: ['Date', 'Invoice', 'Company', 'Supplier', 'Product', 'Warehouse', 'Quantity (MT)', 'Total (Rs)'],
      rows: purchases.map((p) => [p.purchase_date, p.invoice_no, name.company(p.company_id), p.supplier_name, name.product(p.product_id), name.warehouse(p.warehouse_id), p.quantity, billTotals(p).total]),
    },
    {
      name: 'Orders',
      headers: ['Order', 'Date', 'Company', 'Customer', 'Product', 'Ordered (MT)', 'Delivered (MT)', 'Pending (MT)'],
      rows: orders.map((o) => [`#${o.order_no}`, o.order_date, name.company(o.company_id), o.customer_name, name.product(o.product_id), o.quantity, o.delivered, round(Math.max(0, o.quantity - o.delivered))]),
    },
    {
      name: 'Deliveries',
      headers: ['Delivered on', 'Truck', 'Order', 'Company', 'Customer', 'Product', 'Warehouse', 'Quantity (MT)', 'Driver', 'Driver phone'],
      rows: deliveries.map((d) => [d.date, d.truck.truck_no, `#${d.order.order_no}`, name.company(d.order.company_id), d.order.customer_name, name.product(d.order.product_id), name.warehouse(d.truck.warehouse_id), d.quantity, d.truck.driver_name, d.truck.driver_phone]),
    },
  ];

  const chosen = [
    filters.from || filters.to ? `${filters.from || 'start'} to ${filters.to || today()}` : 'All dates',
    filters.company ? name.company(filters.company) : 'All companies',
    filters.warehouse ? name.warehouse(filters.warehouse) : 'All warehouses',
    filters.product ? name.product(filters.product) : 'All products',
  ].join(' · ');

  const downloadExcel = () =>
    void run(async () => {
      setError('');
      const response = await fetch('/api/export/excel', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sheets }) }).catch(() => null);
      if (!response?.ok) {
        setError('The Excel file could not be made. Check that the app is running, then try again.');
        return;
      }
      const link = document.createElement('a');
      link.href = URL.createObjectURL(await response.blob());
      link.download = `stock-report-${today()}.xlsx`;
      link.click();
      URL.revokeObjectURL(link.href);
    });

  const tiles = [
    ['Bought', mt(sum(purchases)), rupees(value)],
    ['Ordered', mt(sum(orders)), `${orders.length} orders`],
    ['Delivered', mt(sum(deliveries)), `${deliveries.length} trucks`],
    ['Stock now', mt(sum(stock)), 'Not affected by dates'],
  ];

  return (
    <div className="space-y-4">
      <Card className="no-print">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <Field label="From date">
            <input className={inputClass} type="date" value={filters.from} max={filters.to || undefined} onChange={(e) => change({ from: e.target.value })} />
          </Field>
          <Field label="To date">
            <input className={inputClass} type="date" value={filters.to} min={filters.from || undefined} onChange={(e) => change({ to: e.target.value })} />
          </Field>
          <Filter label="Company" value={filters.company} onChange={(v) => change({ company: v })} all="All companies" options={data.companies.map((c) => ({ id: c.company_id, label: c.name }))} />
          <Filter label="Warehouse" value={filters.warehouse} onChange={(v) => change({ warehouse: v })} all="All warehouses" options={data.warehouses.map((w) => ({ id: w.warehouse_id, label: w.name }))} />
          <Filter label="Product" value={filters.product} onChange={(v) => change({ product: v })} all="All products" options={data.products.map((p) => ({ id: p.product_id, label: p.name }))} />
        </div>
        <div className="mt-3 flex flex-wrap justify-between gap-2">
          <button type="button" className={quietButton} onClick={() => setFilters({ from: '', to: '', company: '', product: '', warehouse: '' })}>Reset filters</button>
          <div className="flex gap-2">
            <button type="button" className={`${quietButton} inline-flex items-center gap-2`} onClick={() => window.print()}>
              <FileText className="h-4 w-4" /> Save as PDF
            </button>
            <button type="button" className={`${primaryButton} inline-flex items-center gap-2`} disabled={busy} onClick={downloadExcel}>
              <FileSpreadsheet className="h-4 w-4" /> Download Excel
            </button>
          </div>
        </div>
        {error && <p role="alert" className="mt-2 text-sm font-semibold text-rose-700">{error}</p>}
      </Card>

      <div className="print-area space-y-4">
        <div className="hidden print:block">
          <h2 className="text-lg font-bold">Stock report</h2>
          <p className="text-sm text-stone-600">{chosen} · printed {today()}</p>
        </div>

        <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-stone-200 bg-stone-200 lg:grid-cols-4 print:grid-cols-4">
          {tiles.map(([label, amount, hint]) => (
            <div key={label} className="bg-white px-5 py-4">
              <div className="text-[13px] text-stone-500">{label}</div>
              <div className="text-2xl font-semibold tabular-nums">{amount}</div>
              <div className="text-xs text-stone-500">{hint}</div>
            </div>
          ))}
        </div>

        <Trend bought={purchases.map((p) => ({ date: p.purchase_date, quantity: p.quantity }))} delivered={deliveries} />

        <div className="grid gap-4 xl:grid-cols-2">
          <Bars title="Stock now by product" colour={BOUGHT} rows={totals(stock, (s) => name.product(s.product_id), (s) => s.quantity)} />
          <Bars title="Stock now by warehouse" colour={BOUGHT} rows={totals(stock, (s) => name.warehouse(s.warehouse_id), (s) => s.quantity)} />
          <Bars title="Delivered by product" colour={DELIVERED} rows={totals(deliveries, (d) => name.product(d.order.product_id), (d) => d.quantity)} />
          <Bars title="Top 8 customers by delivery" colour={DELIVERED} rows={totals(deliveries, (d) => d.order.customer_name, (d) => d.quantity).slice(0, 8)} />
        </div>

        {/* On screen one table at a time; the PDF has all of them. */}
        <Card>
          <div className="no-print mb-3 flex flex-wrap gap-1 border-b border-stone-200">
            {sheets.map((s, i) => (
              <button key={s.name} type="button" aria-pressed={view === i} onClick={() => setView(i)} className={`border-b-2 px-3 py-2 text-sm font-semibold ${view === i ? 'border-blue-700 text-blue-800' : 'border-transparent text-stone-500'}`}>
                {s.name} ({s.rows.length})
              </button>
            ))}
          </div>
          {sheets.map((s, i) => (
            <div key={s.name} className={view === i ? '' : 'hidden print:block'}>
              <h3 className="mb-2 mt-4 hidden font-bold print:block">{s.name}</h3>
              <Table sheet={s} />
            </div>
          ))}
        </Card>
      </div>
    </div>
  );
}
