import { useState } from 'react';
import { BillSheet } from './BillSheet';
import { PurchaseForm } from './PurchaseForm';
import {
  Card,
  Empty,
  Field,
  Filter,
  Pager,
  paginate,
  billTotals,
  inputClass,
  lookup,
  mt,
  quietButton,
  rupees,
  today,
  type PageProps,
  type Purchase,
} from './shared';

/** A date `days` before today, as YYYY-MM-DD. */
function daysAgo(days: number) {
  const date = new Date(`${today()}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}

function Stat({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <Card>
      <div className="text-sm text-stone-500">{label}</div>
      <div className="mt-1 text-2xl font-bold tabular-nums">{value}</div>
      <div className="mt-1 text-xs text-stone-400">{hint}</div>
    </Card>
  );
}

const defaultFilters = () => ({ from: daysAgo(29), to: today(), company: '', warehouse: '', product: '', invoice: '' });

export function BillsPage({ data, act }: PageProps) {
  const name = lookup(data);
  const [viewing, setViewing] = useState<Purchase | null>(null);
  const [editing, setEditing] = useState<Purchase | null>(null);
  const [filters, setFilters] = useState(defaultFilters);
  const [page, setPage] = useState(1);
  const { from, to, company, warehouse, product, invoice } = filters;

  const change = (patch: Partial<typeof filters>) => {
    setFilters({ ...filters, ...patch });
    setPage(1);
  };

  const search = invoice.trim().toLowerCase();
  // Everything except the product filter, so the product buttons keep showing every product.
  const inScope = data.purchases.filter(
    (p) =>
      // Searching an invoice number looks through all dates.
      (search ? (p.invoice_no ?? '').toLowerCase().includes(search) : (!from || p.purchase_date >= from) && (!to || p.purchase_date <= to)) &&
      (!company || p.company_id === company) &&
      (!warehouse || p.warehouse_id === warehouse),
  );
  const rows = inScope
    .filter((p) => !product || p.product_id === product)
    .sort((a, b) => b.purchase_date.localeCompare(a.purchase_date));

  const info = paginate(rows, page);
  const open = info.shown.find((p) => p.purchase_id === viewing?.purchase_id) ?? info.shown[0];
  const quantity = rows.reduce((sum, p) => sum + p.quantity, 0);
  const spent = rows.reduce((sum, p) => sum + billTotals(p).total, 0);
  const byProduct = data.products
    .map((p) => ({ ...p, quantity: inScope.filter((r) => r.product_id === p.product_id).reduce((sum, r) => sum + r.quantity, 0) }))
    .filter((p) => p.quantity > 0);
  const range = search ? 'matching the invoice number' : `${from || 'start'} to ${to || 'today'}`;

  if (editing)
    return (
      <PurchaseForm
        data={data}
        initial={editing}
        title={`Edit bill ${editing.invoice_no}`}
        submitLabel="Save changes"
        onCancel={() => setEditing(null)}
        onSubmit={async (draft) => {
          if (await act(`purchases/${editing.purchase_id}`, draft, 'PUT', 'Bill updated.')) setEditing(null);
        }}
      />
    );

  const remove = (p: Purchase) => {
    if (!p.can_delete) {
      window.alert(`${p.invoice_no} cannot be deleted: some of its stock has already been moved or sold. You can still edit its price, GST, supplier and invoice number.`);
      return;
    }
    if (window.confirm(`Delete bill ${p.invoice_no} and remove ${mt(p.quantity)} from stock?`))
      void act(`purchases/${p.purchase_id}`, undefined, 'DELETE', 'Bill deleted.');
  };

  return (
    <div className="space-y-4">
      <Card>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="From date">
            <input className={inputClass} type="date" value={from} max={to || undefined} onChange={(e) => change({ from: e.target.value })} />
          </Field>
          <Field label="To date">
            <input className={inputClass} type="date" value={to} min={from || undefined} onChange={(e) => change({ to: e.target.value })} />
          </Field>
          <Field label="Invoice number">
            <input className={inputClass} type="search" placeholder="Search all dates" value={invoice} onChange={(e) => change({ invoice: e.target.value })} />
          </Field>
          <Filter label="Company" value={company} onChange={(v) => change({ company: v })} all="All companies" options={data.companies.map((c) => ({ id: c.company_id, label: c.name }))} />
          <Filter label="Warehouse" value={warehouse} onChange={(v) => change({ warehouse: v })} all="All warehouses" options={data.warehouses.map((w) => ({ id: w.warehouse_id, label: w.name }))} />
          <Filter label="Product" value={product} onChange={(v) => change({ product: v })} all="All products" options={data.products.map((p) => ({ id: p.product_id, label: p.name }))} />
        </div>
        <div className="mt-3 flex justify-end">
          <button type="button" className={quietButton} onClick={() => { setFilters(defaultFilters()); setPage(1); }}>
            Reset filters
          </button>
        </div>
      </Card>

      <div className="grid gap-4 sm:grid-cols-2">
        <Stat label="Total purchase" value={rupees(spent)} hint={`${rows.length} ${rows.length === 1 ? 'bill' : 'bills'}, ${range}`} />
        <Stat label="Quantity bought" value={mt(quantity)} hint={range} />
      </div>

      {warehouse && byProduct.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-stone-500">Bought into {name.warehouse(warehouse)}:</span>
          {byProduct.map((p) => (
            <button
              key={p.product_id}
              type="button"
              aria-pressed={product === p.product_id}
              onClick={() => change({ product: product === p.product_id ? '' : p.product_id })}
              className={`rounded-full border px-3.5 py-1.5 text-sm ${product === p.product_id ? 'border-blue-700 bg-emerald-50 text-emerald-900' : 'border-stone-200 bg-white text-stone-600 hover:bg-stone-100'}`}
            >
              {p.name} <span className="font-bold tabular-nums">{mt(p.quantity)}</span>
            </button>
          ))}
        </div>
      )}

      {rows.length === 0 ? (
        <Card>
          <Empty>No purchases match these filters.</Empty>
        </Card>
      ) : (
        <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1.5fr)_minmax(320px,1fr)]">
          <Card>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[520px] text-sm">
                <thead className="border-b border-stone-200 text-left text-xs uppercase tracking-wide text-stone-500">
                  <tr>
                    <th className="py-2 pr-3 font-semibold">Invoice</th>
                    <th className="py-2 pr-3 font-semibold">Product</th>
                    <th className="py-2 pr-3 font-semibold">Company</th>
                    <th className="py-2 pr-3 text-right font-semibold">Quantity</th>
                    <th className="py-2 pr-3 text-right font-semibold">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {info.shown.map((p) => (
                    <tr key={p.purchase_id} onClick={() => setViewing(p)} className={`cursor-pointer ${open?.purchase_id === p.purchase_id ? 'bg-blue-50' : 'hover:bg-stone-50'}`}>
                      <td className="whitespace-nowrap py-3 pl-2 pr-3">
                        <button type="button" className="font-semibold text-blue-700 hover:underline">{p.invoice_no}</button>
                        <div className="text-xs text-stone-500">{p.purchase_date}</div>
                      </td>
                      <td className="py-3 pr-3 font-semibold">{name.product(p.product_id)}</td>
                      <td className="py-3 pr-3">{name.company(p.company_id)}</td>
                      <td className="whitespace-nowrap py-3 pr-3 text-right tabular-nums">{mt(p.quantity)}</td>
                      <td className="whitespace-nowrap py-3 pr-2 text-right font-bold tabular-nums">{p.rate > 0 ? rupees(billTotals(p).total) : 'No price'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager info={info} onPage={setPage} />
          </Card>

          {open && (
            <section aria-label="Purchase bill" className="print-area rounded-lg border border-stone-200 bg-white p-5 xl:sticky xl:top-20 print:static print:border-0">
              <BillSheet data={data} bill={open} />
              <div className="no-print mt-5 flex justify-end gap-2">
                <button type="button" className={quietButton} onClick={() => setEditing(open)}>Edit</button>
                <button type="button" className={quietButton} onClick={() => window.print()}>Print / PDF</button>
                <button type="button" className={`${quietButton} ${open.can_delete ? 'text-rose-700' : 'text-stone-400'}`} onClick={() => remove(open)}>Delete</button>
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
