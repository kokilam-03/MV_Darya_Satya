import { useEffect, useState } from 'react';
import { ArrowDownToLine, ArrowUpFromLine, Boxes, ClipboardList, PackagePlus, Truck } from 'lucide-react';

type Option = Record<string, string | number | undefined>;
type Overview = {
  total_stock: number;
  received_today: number;
  dispatched_today: number;
  pending_orders: number;
  batches: Array<Record<string, string | number>>;
  orders: Array<Record<string, string | number>>;
  products: Option[];
  suppliers: Option[];
  warehouses: Option[];
  companies: Option[];
  customers: Option[];
};

async function api(path: string, method = 'GET', body?: unknown) {
  const res = await fetch(path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.detail || `Request failed (${res.status})`);
  }
  return res.json();
}

const fieldClass = 'mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none transition focus:border-sky-500 focus:ring-2 focus:ring-sky-100';

export function WarehousePlan() {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<'receive' | 'order' | 'dispatch'>('receive');
  const [shipment, setShipment] = useState({ arrival_date: new Date().toISOString().slice(0, 10), supplier_id: '', product_id: '', quantity: '', damaged_qty: '', warehouse_id: '', rack: '' });
  const [order, setOrder] = useState({ order_date: new Date().toISOString().slice(0, 10), company_id: '', customer_id: '', product_id: '', quantity: '' });
  const [dispatch, setDispatch] = useState({ order_id: '', dispatch_date: new Date().toISOString().slice(0, 10), quantity: '', vehicle_no: '', discount: '' });
  const [billPreview, setBillPreview] = useState<Record<string, any> | null>(null);

  const load = async () => {
    try {
      setData(await api('/api/warehouse-plan/overview'));
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load warehouse management.');
    }
  };

  useEffect(() => { void load(); }, []);

  const submit = async (path: string, body: unknown) => {
    try {
      await api(path, 'POST', body);
      setError('');
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Request failed.');
    }
  };

  const previewBill = async () => {
    setError('');
    try {
      const preview = await api('/api/warehouse-plan/dispatch-preview', 'POST', dispatch);
      setBillPreview(preview);
    } catch (e) {
      setBillPreview(null);
      setError(e instanceof Error ? e.message : 'Unable to preview bill.');
    }
  };

  const updateDispatch = (patch: Partial<typeof dispatch>) => {
    setDispatch((current) => ({ ...current, ...patch }));
    setBillPreview(null);
  };

  if (!data) return <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-500">{error || 'Loading stock operations...'}</div>;

  const metrics = [
    { label: 'Stock on hand', value: data.total_stock, detail: 'Saleable quantity', icon: Boxes, tone: 'bg-sky-50 text-sky-700' },
    { label: 'Received today', value: data.received_today, detail: 'Incoming quantity', icon: ArrowDownToLine, tone: 'bg-emerald-50 text-emerald-700' },
    { label: 'Dispatched today', value: data.dispatched_today, detail: 'Outbound quantity', icon: ArrowUpFromLine, tone: 'bg-violet-50 text-violet-700' },
    { label: 'Pending orders', value: data.pending_orders, detail: 'Needs allocation', icon: ClipboardList, tone: 'bg-amber-50 text-amber-700' },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="text-[11px] font-bold uppercase tracking-[0.16em] text-sky-700">Daily operations</div>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-950">Stock operations</h1>
          <p className="mt-1 text-sm text-slate-500">Receive stock, create orders and dispatch against FIFO batches.</p>
        </div>
        <button type="button" onClick={() => setTab('receive')} className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#10243d] px-4 py-2.5 text-sm font-semibold text-white shadow-sm">
          <PackagePlus className="w-4 h-4" /> New shipment
        </button>
      </div>

      {error && <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</div>}

      <section className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {metrics.map((metric) => {
          const Icon = metric.icon;
          return (
            <div key={metric.label} className="rounded-xl border border-slate-200 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,.03)]">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-xs font-medium text-slate-500">{metric.label}</div>
                  <div className="mt-2 text-2xl font-bold tracking-tight text-slate-950">{metric.value}</div>
                  <div className="mt-1 text-[11px] text-slate-400">{metric.detail}</div>
                </div>
                <div className={`rounded-lg p-2 ${metric.tone}`}><Icon className="w-4 h-4" /></div>
              </div>
            </div>
          );
        })}
      </section>

      <section className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="flex border-b border-slate-200 px-4">
            {([
              ['receive', 'Receive stock'],
              ['order', 'Create order'],
              ['dispatch', 'Dispatch'],
            ] as const).map(([id, label]) => (
              <button key={id} type="button" onClick={() => setTab(id)} className={`relative px-3 py-4 text-sm font-semibold ${tab === id ? 'text-sky-700' : 'text-slate-500 hover:text-slate-800'}`}>
                {label}
                {tab === id && <span className="absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-sky-600" />}
              </button>
            ))}
          </div>

          {tab === 'receive' && (
            <form className="grid gap-4 p-5 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); void submit('/api/warehouse-plan/shipments', shipment); }}>
              <h2 className="sm:col-span-2 text-sm font-bold text-slate-900">Shipment receipt</h2>
              <label className="text-xs font-semibold text-slate-600">Arrival date<input className={fieldClass} type="date" value={shipment.arrival_date} onChange={(e) => setShipment({ ...shipment, arrival_date: e.target.value })} /></label>
              <label className="text-xs font-semibold text-slate-600">Supplier<select className={fieldClass} value={shipment.supplier_id} onChange={(e) => setShipment({ ...shipment, supplier_id: e.target.value })}><option value="">Select supplier</option>{data.suppliers.map((v) => <option key={String(v.supplier_id)} value={String(v.supplier_id)}>{v.name}</option>)}</select></label>
              <label className="text-xs font-semibold text-slate-600">Product<select className={fieldClass} value={shipment.product_id} onChange={(e) => setShipment({ ...shipment, product_id: e.target.value })}><option value="">Select product</option>{data.products.map((v) => <option key={String(v.product_id)} value={String(v.product_id)}>{v.code} — {v.name}</option>)}</select></label>
              <label className="text-xs font-semibold text-slate-600">Warehouse<select className={fieldClass} value={shipment.warehouse_id} onChange={(e) => setShipment({ ...shipment, warehouse_id: e.target.value })}><option value="">Select warehouse</option>{data.warehouses.map((v) => <option key={String(v.warehouse_id)} value={String(v.warehouse_id)}>{v.name}</option>)}</select></label>
              <label className="text-xs font-semibold text-slate-600">Received quantity<input className={fieldClass} type="number" value={shipment.quantity} onChange={(e) => setShipment({ ...shipment, quantity: e.target.value })} /></label>
              <label className="text-xs font-semibold text-slate-600">Damaged quantity<input className={fieldClass} type="number" value={shipment.damaged_qty} onChange={(e) => setShipment({ ...shipment, damaged_qty: e.target.value })} /></label>
              <label className="sm:col-span-2 text-xs font-semibold text-slate-600">Rack / location<input className={fieldClass} value={shipment.rack} onChange={(e) => setShipment({ ...shipment, rack: e.target.value })} placeholder="e.g. A-01" /></label>
              <div className="sm:col-span-2 flex justify-end"><button className="rounded-lg bg-[#10243d] px-5 py-2.5 text-sm font-semibold text-white" type="submit">Receive & create batch</button></div>
            </form>
          )}

          {tab === 'order' && (
            <form className="grid gap-4 p-5 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); void submit('/api/warehouse-plan/orders', order); }}>
              <h2 className="sm:col-span-2 text-sm font-bold text-slate-900">Customer order</h2>
              <label className="text-xs font-semibold text-slate-600">Order date<input className={fieldClass} type="date" value={order.order_date} onChange={(e) => setOrder({ ...order, order_date: e.target.value })} /></label>
              <label className="text-xs font-semibold text-slate-600">Selling company<select className={fieldClass} value={order.company_id} onChange={(e) => setOrder({ ...order, company_id: e.target.value })}><option value="">Select SRS / Shadhoram</option>{data.companies.map((v) => <option key={String(v.company_id)} value={String(v.company_id)}>{v.name}</option>)}</select></label>
              <label className="text-xs font-semibold text-slate-600">Customer / outer company<select className={fieldClass} value={order.customer_id} onChange={(e) => setOrder({ ...order, customer_id: e.target.value })}><option value="">Select customer</option>{data.customers.map((v) => <option key={String(v.customer_id)} value={String(v.customer_id)}>{v.name}</option>)}</select></label>
              <label className="text-xs font-semibold text-slate-600">Product<select className={fieldClass} value={order.product_id} onChange={(e) => setOrder({ ...order, product_id: e.target.value })}><option value="">Select product</option>{data.products.map((v) => <option key={String(v.product_id)} value={String(v.product_id)}>{v.code} — {v.name}</option>)}</select></label>
              <label className="text-xs font-semibold text-slate-600">Quantity<input className={fieldClass} type="number" value={order.quantity} onChange={(e) => setOrder({ ...order, quantity: e.target.value })} /></label>
              <div className="sm:col-span-2 rounded-lg bg-sky-50 px-4 py-3 text-xs text-sky-800">Available batches will be allocated automatically using oldest-arrival FIFO.</div>
              <div className="sm:col-span-2 flex justify-end"><button className="rounded-lg bg-sky-600 px-5 py-2.5 text-sm font-semibold text-white" type="submit">Create & allocate FIFO</button></div>
            </form>
          )}

          {tab === 'dispatch' && (
            <form className="grid gap-4 p-5 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); if (!billPreview) { setError('Preview the bill before confirming dispatch.'); return; } void submit('/api/warehouse-plan/dispatches', dispatch).then(() => setBillPreview(null)); }}>
              <h2 className="sm:col-span-2 text-sm font-bold text-slate-900">Dispatch allocated stock</h2>
              <label className="sm:col-span-2 text-xs font-semibold text-slate-600">Order<select className={fieldClass} value={dispatch.order_id} onChange={(e) => updateDispatch({ order_id: e.target.value })}><option value="">Select order</option>{data.orders.map((v) => <option key={String(v.order_id)} value={String(v.order_id)}>{v.order_no} — {v.status}</option>)}</select></label>
              <label className="text-xs font-semibold text-slate-600">Dispatch date<input className={fieldClass} type="date" value={dispatch.dispatch_date} onChange={(e) => updateDispatch({ dispatch_date: e.target.value })} /></label>
              <label className="text-xs font-semibold text-slate-600">Quantity<input className={fieldClass} type="number" value={dispatch.quantity} onChange={(e) => updateDispatch({ quantity: e.target.value })} /></label>
              <label className="text-xs font-semibold text-slate-600">Vehicle number<input className={fieldClass} value={dispatch.vehicle_no} onChange={(e) => updateDispatch({ vehicle_no: e.target.value })} /></label>
              <label className="text-xs font-semibold text-slate-600">Discount<input className={fieldClass} type="number" min="0" value={dispatch.discount} onChange={(e) => updateDispatch({ discount: e.target.value })} /></label>
              <div className="sm:col-span-2 flex justify-end gap-2">
                <button className="rounded-lg border border-sky-300 px-4 py-2.5 text-sm font-semibold text-sky-700" type="button" onClick={() => void previewBill()}>Preview bill</button>
                <button className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white" type="submit"><Truck className="w-4 h-4" />Confirm dispatch & generate invoice</button>
              </div>
              {billPreview && (
                <div className="sm:col-span-2 rounded-xl border border-slate-300 bg-slate-50 p-5">
                  <div className="flex items-start justify-between gap-4">
                    <div><div className="text-xs font-bold uppercase tracking-wider text-sky-700">Bill preview</div><h3 className="mt-1 text-lg font-bold text-slate-950">{String(billPreview.seller?.name || '')}</h3></div>
                    <span className="rounded-full bg-amber-100 px-2.5 py-1 text-[10px] font-bold text-amber-800">NOT POSTED</span>
                  </div>
                  <div className="mt-4 grid gap-4 text-sm md:grid-cols-2">
                    <div><div className="text-xs text-slate-500">Seller</div><div className="font-semibold">{billPreview.seller?.name}</div><div className="text-slate-600">{billPreview.seller?.gstin || 'GSTIN not set'}<br />{billPreview.seller?.address || ''}</div></div>
                    <div><div className="text-xs text-slate-500">Customer / bill to</div><div className="font-semibold">{billPreview.customer?.name}</div><div className="text-slate-600">{billPreview.customer?.gstin || 'GSTIN not set'}<br />{billPreview.customer?.address || ''}</div></div>
                  </div>
                  <div className="mt-4 border-y border-slate-200 py-3 text-sm">
                    <div className="flex justify-between"><span>{billPreview.product?.name} × {billPreview.dispatch?.quantity}</span><span className="font-semibold">₹{billPreview.totals?.subtotal}</span></div>
                    <div className="mt-2 flex justify-between text-slate-600"><span>Discount</span><span>- ₹{billPreview.totals?.discount}</span></div>
                    <div className="mt-1 flex justify-between text-slate-600"><span>GST ({billPreview.product?.gst_rate}%)</span><span>₹{billPreview.totals?.gst_amount}</span></div>
                    <div className="mt-2 flex justify-between border-t border-slate-200 pt-2 text-base font-bold"><span>Grand total</span><span>₹{billPreview.totals?.grand_total}</span></div>
                  </div>
                  <div className="mt-3 text-xs text-slate-600"><b>FIFO batches:</b> {billPreview.batches?.map((b: any) => `${b.batch_no} / ${b.warehouse} (${b.quantity})`).join(', ')}</div>
                </div>
              )}
            </form>
          )}
        </div>

        <aside className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900">Warehouse capacity</h2>
            <span className="rounded-full bg-emerald-50 px-2 py-1 text-[10px] font-bold text-emerald-700">LIVE</span>
          </div>
          <div className="mt-5 space-y-5">
            {data.warehouses.map((warehouse) => (
              <div key={String(warehouse.warehouse_id)}>
                <div className="flex justify-between text-xs"><span className="font-semibold text-slate-700">{warehouse.name}</span><span className="text-slate-400">Available</span></div>
                <div className="mt-2 h-2 rounded-full bg-slate-100"><div className="h-2 w-2/3 rounded-full bg-sky-500" /></div>
              </div>
            ))}
          </div>
        </aside>
      </section>

      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div><h2 className="text-sm font-bold text-slate-900">Inventory batches</h2><p className="mt-0.5 text-xs text-slate-500">FIFO order from oldest arrival</p></div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-[11px] uppercase tracking-wider text-slate-500"><tr>{['Batch', 'Product', 'Warehouse', 'Arrival', 'Available'].map((h) => <th key={h} className="px-5 py-3 font-semibold">{h}</th>)}</tr></thead>
            <tbody>
              {data.batches.length === 0 && <tr><td className="px-5 py-8 text-center text-slate-400" colSpan={5}>No batches have been received.</td></tr>}
              {data.batches.map((b) => (
                <tr key={String(b.batch_no)} className="border-t border-slate-100 hover:bg-slate-50">
                  <td className="px-5 py-3 font-mono text-xs font-semibold text-slate-700">{b.batch_no}</td>
                  <td className="px-5 py-3 font-medium text-slate-800">{b.product_name}</td>
                  <td className="px-5 py-3 text-slate-600">{b.warehouse_name}</td>
                  <td className="px-5 py-3 text-slate-600">{b.arrival_date}</td>
                  <td className="px-5 py-3 font-semibold text-slate-900">{b.qty_available}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
