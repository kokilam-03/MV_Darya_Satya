import { billTotals, lookup, mt, rupees, type Purchase, type StockState } from './shared';

export type Draft = Omit<Purchase, 'purchase_id' | 'can_delete'>;

export function BillSheet({ data, bill }: { data: StockState; bill: Draft }) {
  const name = lookup(data);
  const buyer = data.companies.find((c) => c.company_id === bill.company_id);
  const { price, taxable, taxes, total } = billTotals(bill);
  const line = 'flex justify-between gap-6 py-1';
  const label = 'text-xs font-semibold uppercase tracking-wide text-stone-400';

  return (
    <div>
      <div className="flex items-start justify-between gap-4 border-b-2 border-stone-900 pb-4">
        <div>
          <div className="text-xl font-bold">{buyer?.name ?? 'Company not selected'}</div>
          {buyer?.address && <div className="text-sm text-stone-500">{buyer.address}</div>}
          {buyer?.gstin && <div className="text-sm text-stone-500">GSTIN: {buyer.gstin}</div>}
        </div>
        <div className="text-right">
          <div className="text-sm font-bold uppercase tracking-wider text-emerald-700">Purchase bill</div>
          <div className="text-sm font-semibold">{bill.invoice_no || 'Number: automatic'}</div>
          <div className="text-sm text-stone-500">{bill.purchase_date}</div>
        </div>
      </div>

      <dl className="grid grid-cols-2 gap-4 py-4 text-sm">
        <div>
          <dt className={label}>Supplier</dt>
          <dd className="font-semibold">{bill.supplier_name || 'Not entered'}</dd>
        </div>
        <div>
          <dt className={label}>Stored in</dt>
          <dd className="font-semibold">{bill.warehouse_id ? name.warehouse(bill.warehouse_id) : 'Not selected'}</dd>
        </div>
      </dl>

      <table className="w-full text-sm">
        <thead className="bg-stone-100 text-left text-stone-500">
          <tr>
            <th className="px-3 py-2 font-semibold">Product</th>
            <th className="px-3 py-2 text-right font-semibold">Quantity</th>
            <th className="px-3 py-2 text-right font-semibold">Rate / MT</th>
            <th className="px-3 py-2 text-right font-semibold">Amount</th>
          </tr>
        </thead>
        <tbody>
          <tr className="border-b border-stone-200 tabular-nums">
            <td className="px-3 py-3 font-semibold">{name.product(bill.product_id)}</td>
            <td className="px-3 py-3 text-right">{mt(bill.quantity)}</td>
            <td className="px-3 py-3 text-right">{rupees(bill.rate)}</td>
            <td className="px-3 py-3 text-right">{rupees(price)}</td>
          </tr>
        </tbody>
      </table>

      <div className="ml-auto mt-3 max-w-72 px-3 text-sm tabular-nums">
        <div className={line}><span className="text-stone-500">Amount before GST</span><span>{rupees(taxable)}</span></div>
        {taxes.length === 0 && <div className={line}><span className="text-stone-500">GST (0%)</span><span>{rupees(0)}</span></div>}
        {taxes.map((t) => (
          <div key={t.label} className={line}>
            <span className="text-stone-500">{t.label} {t.rate}%</span>
            <span>{rupees(t.value)}</span>
          </div>
        ))}
        {bill.other_charges > 0 && (
          <div className={line}><span className="text-stone-500">Other charges</span><span>{rupees(bill.other_charges)}</span></div>
        )}
      </div>
      <div className="mt-3 flex items-center justify-between gap-4 rounded-xl bg-emerald-50 px-4 py-3 text-emerald-950">
        <span className="text-sm font-semibold">
          Total
          {taxes.length > 0 && <span className="ml-2 font-normal text-emerald-800">{bill.gst_included ? 'GST included in price' : 'GST added to price'}</span>}
        </span>
        <span className="text-xl font-bold tabular-nums">{rupees(total)}</span>
      </div>
    </div>
  );
}
