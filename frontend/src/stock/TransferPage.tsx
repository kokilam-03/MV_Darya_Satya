import { useState, type FormEvent } from 'react';
import { ArrowRight } from 'lucide-react';
import {
  Card,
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
  round,
  useBusy,
  type PageProps,
} from './shared';

export function TransferPage({ data, act }: PageProps) {
  const name = lookup(data);
  const [product, setProduct] = useState(data.products[0]?.product_id ?? '');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [quantity, setQuantity] = useState('');
  const [filter, setFilter] = useState('');
  const [page, setPage] = useState(1);
  const [busy, run] = useBusy();

  const free = from ? freeStock(data, from, product) : 0;
  const amount = Number(quantity);
  const ready = from && to && from !== to && amount > 0 && amount <= free;
  const history = paginate(data.transfers.filter((t) => !filter || t.product_id === filter), page);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    void run(async () => {
      const ok = await act(
        'transfers',
        { product_id: product, from_warehouse_id: from, to_warehouse_id: to, quantity: amount },
        'POST',
        `${mt(amount)} moved from ${name.warehouse(from)} to ${name.warehouse(to)}.`,
      );
      if (ok) setQuantity('');
    });
  };

  /** One side of the move: choose the warehouse and see its stock before and after. */
  const side = (title: string, value: string, onChange: (id: string) => void, sign: 1 | -1, exclude: string) => {
    const now = value ? freeStock(data, value, product) : 0;
    return (
      <div className="flex-1 rounded-2xl border border-stone-200 bg-stone-50 p-4">
        <Field label={title}>
          <select className={inputClass} value={value} onChange={(e) => onChange(e.target.value)}>
            <option value="" disabled>Select warehouse…</option>
            {data.warehouses.filter((w) => w.warehouse_id !== exclude).map((w) => (
              <option key={w.warehouse_id} value={w.warehouse_id}>{w.name}</option>
            ))}
          </select>
        </Field>
        <div className="mt-3 flex items-end justify-between gap-3">
          <div>
            <div className="text-xs text-stone-500">Free now</div>
            <div className="text-2xl font-bold tabular-nums">{value ? mt(now) : '—'}</div>
          </div>
          {value && amount > 0 && amount <= free && (
            <div className="text-right">
              <div className="text-xs text-stone-500">After transfer</div>
              <div className={`text-2xl font-bold tabular-nums ${sign < 0 ? 'text-rose-700' : 'text-emerald-700'}`}>{mt(round(now + sign * amount))}</div>
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-5">
      <Card title="Move stock between warehouses">
        <form className="space-y-4" onSubmit={submit}>
          <div className="max-w-sm">
            <Field label="Product">
              <select className={inputClass} value={product} onChange={(e) => setProduct(e.target.value)}>
                {data.products.map((p) => (
                  <option key={p.product_id} value={p.product_id}>{p.name}</option>
                ))}
              </select>
            </Field>
          </div>
          <div className="flex flex-col items-stretch gap-3 md:flex-row md:items-center">
            {side('From', from, (id) => { setFrom(id); if (id === to) setTo(''); }, -1, '')}
            <ArrowRight className="h-6 w-6 shrink-0 rotate-90 self-center text-stone-400 md:rotate-0" />
            {side('To', to, setTo, 1, from)}
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <div className="w-full sm:w-56">
              <Field label="Quantity to move (MT)">
                <input className={inputClass} type="number" min="0.001" step="0.001" inputMode="decimal" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
              </Field>
            </div>
            <button type="button" className="py-3 text-sm font-semibold text-emerald-700 hover:underline disabled:text-stone-400" disabled={free <= 0} onClick={() => setQuantity(String(free))}>
              Move all
            </button>
            <button className={`${primaryButton} ml-auto`} disabled={!ready || busy}>Transfer stock</button>
          </div>
          {from && amount > free && <p className="text-sm text-rose-700">Only {mt(free)} is free in {name.warehouse(from)}.</p>}
        </form>
      </Card>

      <Card title="Transfer history">
        <div className="max-w-sm">
          <Filter label="Product" value={filter} onChange={(v) => { setFilter(v); setPage(1); }} all="All products" options={data.products.map((p) => ({ id: p.product_id, label: p.name }))} />
        </div>
        {history.total === 0 ? (
          <div className="mt-3"><Empty>No transfers yet.</Empty></div>
        ) : (
          <>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[640px] text-sm">
                <thead className="border-b border-stone-200 text-left text-xs uppercase tracking-wide text-stone-500">
                  <tr>
                    <th className="py-2 pr-3 font-semibold">Date and time</th>
                    <th className="py-2 pr-3 font-semibold">Product</th>
                    <th className="py-2 pr-3 font-semibold">From</th>
                    <th className="py-2 pr-3 font-semibold">To</th>
                    <th className="py-2 text-right font-semibold">Quantity</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {history.shown.map((t) => (
                    <tr key={t.transfer_id}>
                      <td className="py-3 pr-3 text-stone-500">{new Date(t.created_at).toLocaleString('en-IN')}</td>
                      <td className="py-3 pr-3 font-semibold">{name.product(t.product_id)}</td>
                      <td className="py-3 pr-3">{name.warehouse(t.from_warehouse_id)}</td>
                      <td className="py-3 pr-3">{name.warehouse(t.to_warehouse_id)}</td>
                      <td className="py-3 text-right font-bold tabular-nums">{mt(t.quantity)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager info={history} onPage={setPage} />
          </>
        )}
      </Card>
    </div>
  );
}
