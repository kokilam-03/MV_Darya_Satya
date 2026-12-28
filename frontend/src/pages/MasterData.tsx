import { useEffect, useState } from 'react';
import { Building2, Package, Plus, Truck, UserRound, Warehouse } from 'lucide-react';

type Row = Record<string, string | number | undefined>;
type Overview = {
  products: Row[];
  warehouses: Row[];
  suppliers: Row[];
  companies: Row[];
  customers: Row[];
};

type Tab = 'products' | 'warehouses' | 'suppliers' | 'companies' | 'customers';

const tabs: Array<{ id: Tab; label: string; icon: typeof Package }> = [
  { id: 'products', label: 'Products', icon: Package },
  { id: 'warehouses', label: 'Warehouses', icon: Warehouse },
  { id: 'suppliers', label: 'Suppliers', icon: Truck },
  { id: 'companies', label: 'Companies', icon: Building2 },
  { id: 'customers', label: 'Customers', icon: UserRound },
];

const fieldClass =
  'mt-1.5 w-full rounded-lg border border-stone-300 bg-white px-3 py-2.5 text-sm outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100';

async function request(path: string, method = 'GET', body?: unknown) {
  const res = await fetch(path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const payload = await res.json().catch(() => ({}));
    throw new Error(payload.detail || `Request failed (${res.status})`);
  }
  return res.json();
}

type Format = { company_id: string; invoice_series: string; invoice_digits: number };

const billNumber = (prefix: string, digits: number) => `${prefix.trim().toUpperCase()}-${'1'.padStart(digits, '0')}`;

export function MasterData({ formats, onSaved }: { formats: Format[]; onSaved: () => unknown }) {
  const digitsOf = (id: unknown) => formats.find((f) => f.company_id === id)?.invoice_digits ?? 3;
  const [tab, setTab] = useState<Tab>('products');
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [product, setProduct] = useState({ code: '', name: '', category: '', hsn_code: '', gst_rate: '', price: '', low_stock: '' });
  const [warehouse, setWarehouse] = useState({ code: '', name: '' });
  const [supplier, setSupplier] = useState({ name: '', address: '', gstin: '' });
  const [company, setCompany] = useState({ code: '', name: '', address: '', gstin: '', invoice_series: '', invoice_digits: '3' });
  const [customer, setCustomer] = useState({ code: '', name: '', address: '', gstin: '' });
  const [editing, setEditing] = useState<{ kind: Tab; id: string } | null>(null);

  const load = async () => {
    try {
      setData(await request('/api/master-data'));
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load master data.');
    }
  };

  useEffect(() => { void load(); }, []);

  const create = async (kind: Tab, body: unknown) => {
    setSaving(true);
    setError('');
    try {
      let id = editing?.kind === kind ? editing.id : '';
      if (id) {
        await request(`/api/master-data/${kind}/${id}`, 'PUT', body);
        setEditing(null);
      } else {
        await request(`/api/master-data/${kind}`, 'POST', body);
      }
      if (kind === 'companies') {
        const saved: Overview = await request('/api/master-data');
        id ||= String(saved.companies.find((c) => c.code === company.code.trim())?.company_id ?? '');
        await request(`/api/stock-flow/companies/${id}/invoice-format`, 'PUT', {
          prefix: company.invoice_series.trim() || company.code.trim().slice(0, 12),
          digits: Number(company.invoice_digits),
        });
      }
      await load();
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to save record.');
    } finally {
      setSaving(false);
    }
  };

  const editRow = (row: Row) => {
    setEditing({
      kind: tab,
      id: String(row.product_id || row.warehouse_id || row.supplier_id || row.company_id || row.customer_id || ''),
    });
    if (tab === 'products') setProduct({ code: String(row.code || ''), name: String(row.name || ''), category: String(row.category || ''), hsn_code: String(row.hsn_code || ''), gst_rate: String(row.gst_rate || ''), price: String(row.price || ''), low_stock: String(row.low_stock || '') });
    if (tab === 'warehouses') setWarehouse({ code: String(row.code || ''), name: String(row.name || '') });
    if (tab === 'suppliers') setSupplier({ name: String(row.name || ''), address: String(row.address || ''), gstin: String(row.gstin || '') });
    if (tab === 'companies') setCompany({ code: String(row.code || ''), name: String(row.name || ''), address: String(row.address || ''), gstin: String(row.gstin || ''), invoice_series: String(row.invoice_series || ''), invoice_digits: String(digitsOf(row.company_id)) });
    if (tab === 'customers') setCustomer({ code: String(row.code || ''), name: String(row.name || ''), address: String(row.address || ''), gstin: String(row.gstin || '') });
  };

  if (!data) {
    return <div className="rounded-lg border border-stone-200 bg-white p-6 text-sm text-stone-500">{error || 'Loading master data...'}</div>;
  }

  const activeRows =
    tab === 'products' ? data.products :
    tab === 'warehouses' ? data.warehouses :
    tab === 'suppliers' ? data.suppliers :
    tab === 'companies' ? data.companies : data.customers;

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-[15px] font-semibold text-stone-900">Companies, warehouses and products</h2>
        <p className="mt-1 text-sm text-stone-500">Add new ones here, or press Edit to rename.</p>
      </div>

      {error && <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</div>}

      <div className="grid gap-5 xl:grid-cols-[280px_minmax(0,1fr)]">
        <aside className="h-fit rounded-lg border border-stone-200 bg-white p-2">
          {tabs.map((item) => {
            const Icon = item.icon;
            const count = item.id === 'products' ? data.products.length : item.id === 'warehouses' ? data.warehouses.length : item.id === 'suppliers' ? data.suppliers.length : item.id === 'companies' ? data.companies.length : data.customers.length;
            return (
              <button key={item.id} type="button" onClick={() => setTab(item.id)} className={`flex w-full items-center gap-3 rounded-lg px-3 py-3 text-sm font-semibold ${tab === item.id ? 'bg-blue-50 text-blue-800' : 'text-stone-600 hover:bg-stone-50'}`}>
                <Icon className="w-4 h-4" />
                <span>{item.label}</span>
                <span className="ml-auto rounded-full bg-white px-2 py-0.5 text-[11px] text-stone-500 border border-stone-200">{count}</span>
              </button>
            );
          })}
        </aside>

        <div className="space-y-5">
          <section className="rounded-lg border border-stone-200 bg-white p-5">
            <div className="mb-4 flex items-center gap-2">
              <Plus className="w-4 h-4 text-blue-700" />
              <h2 className="text-sm font-bold text-stone-900">{editing?.kind === tab ? 'Edit' : 'Add'} {tab === 'companies' ? 'selling company' : tab === 'customers' ? 'customer' : tab.slice(0, -1)}</h2>
            </div>

            {tab === 'products' && (
              <form className="grid gap-4 md:grid-cols-2" onSubmit={(e) => { e.preventDefault(); void create('products', product); }}>
                <label className="text-xs font-semibold text-stone-600">Product code<input required className={fieldClass} value={product.code} onChange={(e) => setProduct({ ...product, code: e.target.value })} /></label>
                <label className="text-xs font-semibold text-stone-600">Product name<input required className={fieldClass} value={product.name} onChange={(e) => setProduct({ ...product, name: e.target.value })} /></label>
                <label className="text-xs font-semibold text-stone-600">Category<input className={fieldClass} value={product.category} onChange={(e) => setProduct({ ...product, category: e.target.value })} /></label>
                <label className="text-xs font-semibold text-stone-600">HSN code<input className={fieldClass} value={product.hsn_code} onChange={(e) => setProduct({ ...product, hsn_code: e.target.value })} /></label>
                <label className="text-xs font-semibold text-stone-600">GST rate (%)<input type="number" min="0" className={fieldClass} value={product.gst_rate} onChange={(e) => setProduct({ ...product, gst_rate: e.target.value })} /></label>
                <label className="text-xs font-semibold text-stone-600">Default price<input type="number" min="0" className={fieldClass} value={product.price} onChange={(e) => setProduct({ ...product, price: e.target.value })} /></label>
                <label className="text-xs font-semibold text-stone-600">Low-stock level<input type="number" min="0" className={fieldClass} value={product.low_stock} onChange={(e) => setProduct({ ...product, low_stock: e.target.value })} /></label>
                <div className="flex items-end justify-end md:col-span-2"><button disabled={saving} className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60" type="submit">{saving ? 'Saving...' : editing?.kind === tab ? 'Save changes' : 'Add product'}</button></div>
              </form>
            )}

            {tab === 'warehouses' && (
              <form className="grid gap-4 md:grid-cols-2" onSubmit={(e) => { e.preventDefault(); void create('warehouses', warehouse); }}>
                <label className="text-xs font-semibold text-stone-600">Warehouse code<input required className={fieldClass} value={warehouse.code} onChange={(e) => setWarehouse({ ...warehouse, code: e.target.value })} /></label>
                <label className="text-xs font-semibold text-stone-600">Warehouse name<input required className={fieldClass} value={warehouse.name} onChange={(e) => setWarehouse({ ...warehouse, name: e.target.value })} /></label>
                <div className="flex items-end justify-end md:col-span-2"><button disabled={saving} className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60" type="submit">{saving ? 'Saving...' : editing?.kind === tab ? 'Save changes' : 'Add warehouse'}</button></div>
              </form>
            )}

            {tab === 'suppliers' && (
              <form className="grid gap-4 md:grid-cols-2" onSubmit={(e) => { e.preventDefault(); void create('suppliers', supplier); }}>
                <label className="text-xs font-semibold text-stone-600">Supplier name<input required className={fieldClass} value={supplier.name} onChange={(e) => setSupplier({ ...supplier, name: e.target.value })} /></label>
                <label className="text-xs font-semibold text-stone-600">GSTIN<input className={fieldClass} value={supplier.gstin} onChange={(e) => setSupplier({ ...supplier, gstin: e.target.value })} /></label>
                <label className="md:col-span-2 text-xs font-semibold text-stone-600">Address<textarea className={`${fieldClass} min-h-20`} value={supplier.address} onChange={(e) => setSupplier({ ...supplier, address: e.target.value })} /></label>
                <div className="flex items-end justify-end md:col-span-2"><button disabled={saving} className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60" type="submit">{saving ? 'Saving...' : editing?.kind === tab ? 'Save changes' : 'Add supplier'}</button></div>
              </form>
            )}

            {tab === 'companies' && (
              <form className="grid gap-4 md:grid-cols-2" onSubmit={(e) => { e.preventDefault(); void create('companies', company); }}>
                <label className="text-xs font-semibold text-stone-600">Company code<input required className={fieldClass} value={company.code} onChange={(e) => setCompany({ ...company, code: e.target.value })} /></label>
                <label className="text-xs font-semibold text-stone-600">Company name<input required className={fieldClass} value={company.name} onChange={(e) => setCompany({ ...company, name: e.target.value })} /></label>
                <label className="text-xs font-semibold text-stone-600">GSTIN<input className={fieldClass} value={company.gstin} onChange={(e) => setCompany({ ...company, gstin: e.target.value })} /></label>
                <label className="text-xs font-semibold text-stone-600">Invoice prefix<input required maxLength={12} className={`${fieldClass} uppercase`} value={company.invoice_series} onChange={(e) => setCompany({ ...company, invoice_series: e.target.value })} /></label>
                <label className="text-xs font-semibold text-stone-600">Number digits<input required type="number" min="1" max="8" className={fieldClass} value={company.invoice_digits} onChange={(e) => setCompany({ ...company, invoice_digits: e.target.value })} /></label>
                <div className="self-end pb-2.5 text-sm text-stone-500">
                  Bill numbers look like <b className="font-mono text-stone-900">{company.invoice_series.trim() ? billNumber(company.invoice_series, Math.min(8, Number(company.invoice_digits) || 1)) : '—'}</b>
                  <div className="text-xs">A change applies to new bills only.</div>
                </div>
                <label className="md:col-span-2 text-xs font-semibold text-stone-600">Address<textarea className={`${fieldClass} min-h-20`} value={company.address} onChange={(e) => setCompany({ ...company, address: e.target.value })} /></label>
                <div className="flex items-end justify-end md:col-span-2"><button disabled={saving} className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60" type="submit">{saving ? 'Saving...' : editing?.kind === tab ? 'Save changes' : 'Add company'}</button></div>
              </form>
            )}

            {tab === 'customers' && (
              <form className="grid gap-4 md:grid-cols-2" onSubmit={(e) => { e.preventDefault(); void create('customers', customer); }}>
                <label className="text-xs font-semibold text-stone-600">Customer code<input required className={fieldClass} value={customer.code} onChange={(e) => setCustomer({ ...customer, code: e.target.value })} /></label>
                <label className="text-xs font-semibold text-stone-600">Customer / outer company name<input required className={fieldClass} value={customer.name} onChange={(e) => setCustomer({ ...customer, name: e.target.value })} /></label>
                <label className="text-xs font-semibold text-stone-600">GSTIN<input className={fieldClass} value={customer.gstin} onChange={(e) => setCustomer({ ...customer, gstin: e.target.value })} /></label>
                <label className="md:col-span-2 text-xs font-semibold text-stone-600">Address<textarea className={`${fieldClass} min-h-20`} value={customer.address} onChange={(e) => setCustomer({ ...customer, address: e.target.value })} /></label>
                <div className="flex items-end justify-end md:col-span-2"><button disabled={saving} className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60" type="submit">{saving ? 'Saving...' : editing?.kind === tab ? 'Save changes' : 'Add customer'}</button></div>
              </form>
            )}

          </section>

          <section className="overflow-hidden rounded-lg border border-stone-200 bg-white">
            <div className="border-b border-stone-200 px-5 py-4">
              <h2 className="text-sm font-bold text-stone-900">{tabs.find((item) => item.id === tab)?.label}</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-stone-50 text-left text-[11px] uppercase tracking-wider text-stone-500">
                  <tr>
                    {(tab === 'products' ? ['Code', 'Name', 'Category', 'GST', 'Price'] :
                      tab === 'warehouses' ? ['Code', 'Name'] :
                      tab === 'suppliers' ? ['Name', 'GSTIN', 'Address'] :
                      tab === 'companies' ? ['Code', 'Name', 'GSTIN', 'Invoice number'] :
                      ['Code', 'Name', 'GSTIN', 'Address']).map((heading) => <th key={heading} className="px-5 py-3 font-semibold">{heading}</th>)}
                    <th className="px-5 py-3 font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {activeRows.map((row, index) => (
                    <tr key={String(row.product_id || row.warehouse_id || row.supplier_id || row.company_id || row.customer_id || index)} className="border-t border-stone-100">
                      {tab === 'products' && <><td className="px-5 py-3 font-mono text-xs">{row.code}</td><td className="px-5 py-3 font-medium">{row.name}</td><td className="px-5 py-3 text-stone-600">{row.category || '—'}</td><td className="px-5 py-3 text-stone-600">{row.gst_rate}%</td><td className="px-5 py-3 text-stone-600">{row.price}</td></>}
                      {tab === 'warehouses' && <><td className="px-5 py-3 font-mono text-xs">{row.code}</td><td className="px-5 py-3 font-medium">{row.name}</td></>}
                      {tab === 'suppliers' && <><td className="px-5 py-3 font-medium">{row.name}</td><td className="px-5 py-3 text-stone-600">{row.gstin || '—'}</td><td className="px-5 py-3 text-stone-600">{row.address || '—'}</td></>}
                      {tab === 'companies' && <><td className="px-5 py-3 font-mono text-xs">{row.code}</td><td className="px-5 py-3 font-medium">{row.name}</td><td className="px-5 py-3 text-stone-600">{row.gstin || '—'}</td><td className="px-5 py-3 font-mono text-stone-600">{billNumber(String(row.invoice_series ?? ''), digitsOf(row.company_id))}</td></>}
                      {tab === 'customers' && <><td className="px-5 py-3 font-mono text-xs">{row.code}</td><td className="px-5 py-3 font-medium">{row.name}</td><td className="px-5 py-3 text-stone-600">{row.gstin || '—'}</td><td className="px-5 py-3 text-stone-600">{row.address || '—'}</td></>}
                      <td className="px-5 py-3"><button type="button" onClick={() => editRow(row)} className="rounded-md border border-stone-300 px-2.5 py-1 text-xs font-semibold text-stone-700 hover:bg-stone-50">Edit</button></td>
                    </tr>
                  ))}
                  {activeRows.length === 0 && <tr><td className="px-5 py-8 text-center text-stone-400" colSpan={5}>No records yet.</td></tr>}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
