import { useState, type ReactNode } from 'react';

export type Named = { name: string };
export type Company = Named & {
  company_id: string;
  address: string | null;
  gstin: string | null;
  invoice_series: string;
  invoice_digits: number;
  next_invoice_no: string;
};
export type WarehouseRow = Named & { warehouse_id: string };
export type Product = Named & { product_id: string; gst_rate: number };

export type TruckRow = {
  truck_id: string;
  order_id: string;
  warehouse_id: string;
  truck_no: string;
  driver_name: string;
  driver_phone: string;
  quantity: number;
  status: 'PLANNED' | 'LOADED' | 'DELIVERED';
  loaded_at: string | null;
  delivered_at: string | null;
  lines: Array<{ company_id: string; quantity: number }>;
};

export type Order = {
  order_id: string;
  order_no: number;
  company_id: string;
  customer_name: string;
  product_id: string;
  quantity: number;
  order_date: string;
  sources: Array<{ warehouse_id: string; quantity: number }>;
  planned: number;
  sent: number;
  delivered: number;
  unassigned: number;
  status: 'NEW' | 'IN_DISPATCH' | 'DELIVERED' | 'CANCELLED';
};

export type Purchase = {
  purchase_id: string;
  company_id: string;
  product_id: string;
  warehouse_id: string;
  supplier_name: string;
  purchase_date: string;
  quantity: number;
  rate: number;
  gst_rate: number;
  cgst_rate: number;
  sgst_rate: number;
  igst_rate: number;
  other_charges: number; // only on purchases saved earlier
  gst_included: number;
  invoice_no: string;
  can_delete: number;
};

export type Transfer = {
  transfer_id: string;
  product_id: string;
  from_warehouse_id: string;
  to_warehouse_id: string;
  quantity: number;
  created_at: string;
};

export type StockState = {
  companies: Company[];
  warehouses: WarehouseRow[];
  products: Product[];
  customers: Named[];
  stock: Array<{ warehouse_id: string; product_id: string; company_id: string; quantity: number; oldest_date: string }>;
  orders: Order[];
  trucks: TruckRow[];
  purchases: Purchase[];
  transfers: Transfer[];
};

/** Runs a change, then reloads. Resolves true when the server accepted it. */
export type Act = (path: string, body?: unknown, method?: 'POST' | 'PUT' | 'DELETE', done?: string) => Promise<boolean>;

export type PageProps = { data: StockState; act: Act };

export const round = (n: number) => Math.round(n * 1000) / 1000;
export const mt = (n: number) => `${round(n).toLocaleString('en-IN')} MT`;

export const today = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};

export const lookup = (data: StockState) => ({
  company: (id: string) => data.companies.find((c) => c.company_id === id)?.name ?? id,
  warehouse: (id: string) => data.warehouses.find((w) => w.warehouse_id === id)?.name ?? id,
  product: (id: string) => data.products.find((p) => p.product_id === id)?.name ?? id,
});

/** Stock in a warehouse not already on a planned truck or held for another order. */
export function freeStock(data: StockState, warehouseId: string, productId: string, forOrder = '') {
  const onHand = data.stock
    .filter((s) => s.warehouse_id === warehouseId && s.product_id === productId)
    .reduce((sum, s) => sum + s.quantity, 0);
  const orders = data.orders.filter((o) => o.product_id === productId && o.status !== 'CANCELLED');
  const onTrucks = (orderId: string) => data.trucks.filter((t) => t.order_id === orderId && t.warehouse_id === warehouseId);
  const planned = orders
    .flatMap((o) => onTrucks(o.order_id))
    .filter((t) => t.status === 'PLANNED')
    .reduce((sum, t) => sum + t.quantity, 0);
  const held = orders
    .filter((o) => o.order_id !== forOrder)
    .reduce((sum, o) => {
      const chosen = o.sources.find((s) => s.warehouse_id === warehouseId)?.quantity ?? 0;
      return sum + Math.max(0, chosen - onTrucks(o.order_id).reduce((a, t) => a + t.quantity, 0));
    }, 0);
  return Math.max(0, round(onHand - planned - held));
}

/** Purchase date of the oldest stock of a product in a warehouse; empty when there is none. */
export const oldestDate = (data: StockState, warehouseId: string, productId: string) =>
  data.stock
    .filter((s) => s.warehouse_id === warehouseId && s.product_id === productId)
    .map((s) => s.oldest_date)
    .sort()[0] ?? '';

const COMPANY_COLORS = [
  'bg-indigo-500', 'bg-amber-500', 'bg-emerald-500', 'bg-rose-500',
  'bg-sky-500', 'bg-fuchsia-500', 'bg-lime-600', 'bg-stone-500',
];
export const companyColor = (data: StockState, id: string) =>
  COMPANY_COLORS[Math.max(0, data.companies.findIndex((c) => c.company_id === id)) % COMPANY_COLORS.length];

export const inputClass =
  'mt-1.5 w-full rounded border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900 outline-none transition-colors focus:border-stone-700 focus:ring-2 focus:ring-stone-200';
export const primaryButton =
  'rounded bg-blue-700 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:bg-stone-300';
export const quietButton =
  'rounded border border-stone-300 bg-white px-3 py-1.5 text-sm font-medium text-stone-700 transition-colors hover:border-stone-400 hover:bg-stone-50 hover:text-stone-900';

export const rupees = (n: number) =>
  n.toLocaleString('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 });

type Priced = Pick<Purchase, 'quantity' | 'rate' | 'gst_rate' | 'cgst_rate' | 'sgst_rate' | 'igst_rate' | 'other_charges' | 'gst_included'>;

const paise = (n: number) => Math.round(n * 100) / 100;

export function billTotals(bill: Priced) {
  const price = paise(bill.quantity * bill.rate);
  const taxes = [
    { label: 'CGST (Central)', rate: bill.cgst_rate },
    { label: 'SGST (State)', rate: bill.sgst_rate },
    { label: 'IGST', rate: bill.igst_rate },
  ].filter((t) => t.rate > 0); // also skips fields an older server does not send
  // Purchases saved before the split have only a single GST figure.
  if (taxes.length === 0 && bill.gst_rate > 0) taxes.push({ label: 'GST', rate: bill.gst_rate });
  const totalRate = taxes.reduce((sum, t) => sum + t.rate, 0);
  // When the price includes GST, work backwards to the amount before tax.
  const base = bill.gst_included ? price / (1 + totalRate / 100) : price;
  const lines = taxes.map((t) => ({ ...t, value: paise((base * t.rate) / 100) }));
  const tax = lines.reduce((sum, t) => sum + t.value, 0);
  const taxable = bill.gst_included ? paise(price - tax) : price;
  return { price, taxable, taxes: lines, total: paise(taxable + tax + (bill.other_charges || 0)) };
}

export function Card({ title, children, className = '' }: { title?: string; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded border border-stone-200 bg-white p-5 ${className}`}>
      {title && <h2 className="mb-4 border-b border-stone-200/80 pb-3 text-[15px] font-semibold tracking-tight text-stone-900">{title}</h2>}
      {children}
    </section>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block text-sm font-semibold text-stone-600">
      {label}
      {children}
    </label>
  );
}

/** A dropdown, so it stays usable with any number of companies or warehouses. */
export function Choice({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: Array<{ id: string; label: string; hint?: string }>;
  value: string;
  onChange: (id: string) => void;
}) {
  return (
    <Field label={label}>
      <select className={inputClass} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="" disabled>
          Select…
        </option>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.hint ? `${o.label} (${o.hint})` : o.label}
          </option>
        ))}
      </select>
    </Field>
  );
}

/** Two or three choices shown side by side, so every option is visible. */
export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: Array<{ id: T; label: string }>;
  value: T;
  onChange: (id: T) => void;
}) {
  return (
    <fieldset>
      <legend className="text-sm font-semibold text-stone-600">{label}</legend>
      <div className="mt-1.5 flex gap-1 rounded-md bg-stone-100 p-1">
        {options.map((o) => (
          <button
            key={o.id}
            type="button"
            aria-pressed={value === o.id}
            onClick={() => onChange(o.id)}
            className={`flex-1 rounded px-2 py-1.5 text-sm font-medium transition-colors ${
              value === o.id ? 'bg-white text-stone-900 ring-1 ring-stone-300' : 'text-stone-500 hover:text-stone-800'
            }`}
          >
            {o.label}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

/** A dropdown filter whose first entry means "no filter". */
export function Filter({
  label,
  value,
  onChange,
  options,
  all,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: Array<{ id: string; label: string }>;
  all: string;
}) {
  return (
    <Field label={label}>
      <select className={inputClass} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{all}</option>
        {options.map((o) => (
          <option key={o.id} value={o.id}>{o.label}</option>
        ))}
      </select>
    </Field>
  );
}

/** The rows of one page, and the controls to move between pages. */
export function paginate<T>(rows: T[], page: number, size = 10) {
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const current = Math.min(page, pages);
  const first = (current - 1) * size;
  return { shown: rows.slice(first, first + size), current, pages, first, total: rows.length };
}

export function Pager({ info, onPage }: { info: ReturnType<typeof paginate>; onPage: (page: number) => void }) {
  const button = `${quietButton} disabled:opacity-40`;
  return (
    <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-stone-100 pt-3 text-sm text-stone-500">
      <span>
        Showing {info.first + 1}-{info.first + info.shown.length} of {info.total}
      </span>
      <div className="flex items-center gap-2">
        <button type="button" className={button} disabled={info.current === 1} onClick={() => onPage(info.current - 1)}>Previous</button>
        <span>Page {info.current} of {info.pages}</span>
        <button type="button" className={button} disabled={info.current === info.pages} onClick={() => onPage(info.current + 1)}>Next</button>
      </div>
    </div>
  );
}

export const Empty = ({ children }: { children: ReactNode }) => (
  <div className="rounded-md border border-dashed border-stone-300 px-4 py-8 text-center text-sm text-stone-500">
    {children}
  </div>
);

/** A submit button that cannot be clicked twice while the request is running. */
export function useBusy() {
  const [busy, setBusy] = useState(false);
  const run = async (task: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await task();
    } finally {
      setBusy(false);
    }
  };
  return [busy, run] as const;
}
