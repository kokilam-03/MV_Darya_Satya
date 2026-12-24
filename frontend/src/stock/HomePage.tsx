import { ArrowDownToLine, ClipboardPlus } from 'lucide-react';
import { Card, Empty, companyColor, lookup, mt, primaryButton, quietButton, type PageProps } from './shared';

export function HomePage({ data, go }: PageProps & { go: (page: 'in' | 'orders' | 'dispatch') => void }) {
  const name = lookup(data);
  const total = data.stock.reduce((sum, s) => sum + s.quantity, 0);
  const open = data.orders.filter((o) => o.status === 'NEW' || o.status === 'IN_DISPATCH');
  const pending = open.reduce((sum, o) => sum + o.quantity - o.sent, 0);
  const biggest = Math.max(
    1,
    ...data.warehouses.map((w) =>
      data.stock.filter((s) => s.warehouse_id === w.warehouse_id).reduce((sum, s) => sum + s.quantity, 0),
    ),
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap gap-2">
        <button type="button" className={`${primaryButton} inline-flex items-center gap-2`} onClick={() => go('orders')}>
          <ClipboardPlus className="h-4 w-4" /> New customer order
        </button>
        <button type="button" className={`${quietButton} inline-flex items-center gap-2`} onClick={() => go('in')}>
          <ArrowDownToLine className="h-4 w-4" /> Add purchased stock
        </button>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Card>
          <div className="text-sm text-stone-500">Total stock</div>
          <div className="mt-1 text-3xl font-bold tabular-nums">{mt(total)}</div>
        </Card>
        {data.companies.map((c) => (
          <Card key={c.company_id}>
            <div className="flex items-center gap-2 text-sm text-stone-500">
              <span className={`h-2.5 w-2.5 rounded-full ${companyColor(data, c.company_id)}`} />
              Bought by {c.name}
            </div>
            <div className="mt-1 text-3xl font-bold tabular-nums">
              {mt(data.stock.filter((s) => s.company_id === c.company_id).reduce((sum, s) => sum + s.quantity, 0))}
            </div>
          </Card>
        ))}
        <Card>
          <div className="text-sm text-stone-500">Still to send</div>
          <div className="mt-1 text-3xl font-bold tabular-nums text-amber-700">{mt(pending)}</div>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        {data.warehouses.map((w) => {
          const rows = data.stock.filter((s) => s.warehouse_id === w.warehouse_id);
          const sum = rows.reduce((a, s) => a + s.quantity, 0);
          return (
            <Card key={w.warehouse_id}>
              <div className="flex items-baseline justify-between gap-3">
                <h2 className="text-base font-bold">{w.name}</h2>
                <span className="text-xl font-bold tabular-nums">{mt(sum)}</span>
              </div>
              <div className="mt-3 flex h-3 overflow-hidden rounded-full bg-stone-100">
                {rows.map((s) => (
                  <div
                    key={`${s.product_id}-${s.company_id}`}
                    className={companyColor(data, s.company_id)}
                    style={{ width: `${(s.quantity / biggest) * 100}%` }}
                  />
                ))}
              </div>
              <ul className="mt-3 space-y-1.5 text-sm">
                {rows.length === 0 && <li className="text-stone-400">Empty</li>}
                {rows.map((s) => (
                  <li key={`${s.product_id}-${s.company_id}`} className="flex justify-between gap-2">
                    <span className="flex items-center gap-2 text-stone-600">
                      <span className={`h-2 w-2 rounded-full ${companyColor(data, s.company_id)}`} />
                      {name.product(s.product_id)} · {name.company(s.company_id)}
                    </span>
                    <span className="font-semibold tabular-nums">{mt(s.quantity)}</span>
                  </li>
                ))}
              </ul>
            </Card>
          );
        })}
      </div>

      <Card title="Open orders">
        {open.length === 0 ? (
          <Empty>No open orders.</Empty>
        ) : (
          <ul className="divide-y divide-stone-100">
            {open.map((o) => (
              <li key={o.order_id}>
                <button
                  type="button"
                  onClick={() => go('dispatch')}
                  className="flex w-full flex-wrap items-center justify-between gap-2 py-3 text-left hover:bg-stone-50"
                >
                  <span>
                    <span className="font-semibold">
                      #{o.order_no} {o.customer_name}
                    </span>
                    <span className="block text-sm text-stone-500">
                      {name.company(o.company_id)} · {name.product(o.product_id)}
                    </span>
                  </span>
                  <span className="text-sm tabular-nums text-stone-600">
                    {mt(o.sent)} of {mt(o.quantity)} sent
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
