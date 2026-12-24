import { useState, type FormEvent } from 'react';
import { BillSheet, type Draft } from './BillSheet';
import {
  Card,
  Choice,
  Field,
  Segmented,
  inputClass,
  primaryButton,
  quietButton,
  today,
  useBusy,
  type Purchase,
  type StockState,
} from './shared';

/** The purchase form with its live bill preview. Used to add a purchase and to edit one. */
export function PurchaseForm({
  data,
  initial,
  title,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  data: StockState;
  initial?: Purchase;
  title: string;
  submitLabel: string;
  onSubmit: (draft: Draft) => Promise<unknown>;
  onCancel?: () => void;
}) {
  // Once stock has moved or been sold, what was bought and where it went cannot change.
  const locked = Boolean(initial && !initial.can_delete);
  const [company, setCompany] = useState(initial?.company_id ?? '');
  const [warehouse, setWarehouse] = useState(initial?.warehouse_id ?? '');
  const [product, setProduct] = useState(initial?.product_id ?? data.products[0]?.product_id ?? '');
  const [invoice, setInvoice] = useState(initial?.invoice_no ?? '');
  const [quantity, setQuantity] = useState(initial ? String(initial.quantity) : '');
  const [rate, setRate] = useState(initial?.rate ? String(initial.rate) : '');
  const [included, setIncluded] = useState(Boolean(initial?.gst_included));
  const [otherState, setOtherState] = useState(Boolean(initial?.igst_rate));
  const [typedGst, setTypedGst] = useState<string | null>(initial ? String(initial.gst_rate) : null);
  const [supplier, setSupplier] = useState(initial?.supplier_name ?? '');
  const [date, setDate] = useState(initial?.purchase_date ?? today);
  const [busy, run] = useBusy();

  // Start from the product's GST in Settings. Within the state it splits equally.
  const gst = typedGst ?? String(data.products.find((p) => p.product_id === product)?.gst_rate ?? 0);
  const half = otherState ? 0 : Number(gst) / 2;
  const draft: Draft = {
    company_id: company,
    warehouse_id: warehouse,
    product_id: product,
    invoice_no: invoice.trim(),
    quantity: Number(quantity),
    rate: Number(rate),
    cgst_rate: half,
    sgst_rate: half,
    igst_rate: otherState ? Number(gst) : 0,
    gst_rate: Number(gst),
    other_charges: initial?.other_charges ?? 0,
    gst_included: included ? 1 : 0,
    supplier_name: supplier.trim(),
    purchase_date: date,
  };
  const ready = company && warehouse && product && draft.quantity > 0 && draft.rate > 0 && date;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (ready) void run(() => onSubmit(draft));
  };

  return (
    <div className="grid gap-5 xl:grid-cols-2">
      <Card title={title}>
        <form id="stock-in" className="grid gap-4 sm:grid-cols-2" onSubmit={submit}>
          {locked && (
            <p className="rounded-xl bg-amber-50 px-3.5 py-3 text-sm text-amber-900 sm:col-span-2">
              Some of this stock has moved or been sold, so company, warehouse and product cannot change.
            </p>
          )}
          <fieldset className="contents" disabled={locked}>
            <Choice label="Company" value={company} onChange={setCompany} options={data.companies.map((c) => ({ id: c.company_id, label: c.name }))} />
            <Choice label="Warehouse" value={warehouse} onChange={setWarehouse} options={data.warehouses.map((w) => ({ id: w.warehouse_id, label: w.name }))} />
            <Field label="Product">
              <select className={inputClass} value={product} onChange={(e) => { setProduct(e.target.value); setTypedGst(null); }}>
                {data.products.map((p) => (
                  <option key={p.product_id} value={p.product_id}>{p.name}</option>
                ))}
              </select>
            </Field>
          </fieldset>
          <Field label="Invoice number (blank = automatic)">
            <input className={inputClass} maxLength={40} placeholder={data.companies.find((c) => c.company_id === company)?.next_invoice_no ?? 'Choose a company first'} value={invoice} onChange={(e) => setInvoice(e.target.value)} />
          </Field>
          <Field label="Quantity (MT)">
            <input className={inputClass} type="number" min="0.001" step="0.001" inputMode="decimal" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
          </Field>
          <Field label="Price per MT (₹)">
            <input className={inputClass} type="number" min="0.01" step="0.01" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} />
          </Field>
          <Segmented
            label="GST in the price?"
            value={included ? 'included' : 'extra'}
            onChange={(v) => setIncluded(v === 'included')}
            options={[{ id: 'extra', label: 'Extra' }, { id: 'included', label: 'Included' }]}
          />
          <Segmented
            label="GST type"
            value={otherState ? 'igst' : 'split'}
            onChange={(v) => setOtherState(v === 'igst')}
            options={[{ id: 'split', label: 'CGST + SGST' }, { id: 'igst', label: 'IGST' }]}
          />
          <Field label="GST %">
            <input className={inputClass} type="number" min="0" max="100" step="0.01" inputMode="decimal" value={gst} onChange={(e) => setTypedGst(e.target.value)} />
          </Field>
          <Field label="Date">
            <input className={inputClass} type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
          <div className="sm:col-span-2">
            <Field label="Supplier (optional)">
              <input className={inputClass} value={supplier} onChange={(e) => setSupplier(e.target.value)} />
            </Field>
          </div>
        </form>
      </Card>

      <Card title="Bill preview" className="flex flex-col">
        <BillSheet
          data={data}
          bill={{ ...draft, invoice_no: draft.invoice_no || (data.companies.find((c) => c.company_id === company)?.next_invoice_no ?? '') }}
        />
        <div className="mt-auto pt-4">
          {!ready && <p className="mb-2 text-center text-sm text-stone-500">Choose the company and warehouse, then enter quantity and price.</p>}
          <div className="flex gap-2">
            {onCancel && <button type="button" className={quietButton} onClick={onCancel}>Cancel</button>}
            <button type="submit" form="stock-in" className={`${primaryButton} flex-1`} disabled={!ready || busy}>
              {submitLabel}
            </button>
          </div>
        </div>
      </Card>
    </div>
  );
}
