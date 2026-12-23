import React, { useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Eye, Lock, Pencil, Warehouse, X } from 'lucide-react';
import { fetchStockMovements } from '../api/client';
import type {
  DashboardOverview,
  StockMonthlyPoint,
  StockMovementRow,
  StockMovementsSummary,
  UserRole,
  WarehouseStockBucket,
} from '../types/dashboard';
import { DataTable, type ColumnDef } from '../components/DataTable';
import { EntrySourceBadge } from '../components/EntrySourceBadge';
import { fmtINR, fmtINRFull, fmtInt, fmtNum } from '../components/Formatters';

interface Props {
  data: DashboardOverview;
  role: UserRole;
  refreshToken?: number;
  onEditRow?: (row: StockMovementRow) => void;
}

function getRowQtyAndValue(row: StockMovementRow): { qty: number; value: number; isInward: boolean } {
  const inQty = Number(row.inward_qty || 0);
  const outQty = Number(row.outward_qty || 0);
  if (inQty > 0 || (outQty === 0 && Number(row.inward_value || 0) > 0)) {
    return { qty: inQty, value: Number(row.inward_value || 0), isInward: true };
  }
  return { qty: outQty, value: Number(row.outward_value || 0), isInward: false };
}

function getEffectiveRate(row: StockMovementRow): number | null {
  if (row.rate_per_mt !== null && row.rate_per_mt !== undefined && Number(row.rate_per_mt) > 0) {
    return Number(row.rate_per_mt);
  }
  const { qty, value } = getRowQtyAndValue(row);
  if (qty > 0 && value > 0) {
    return Math.round((value / qty) * 100) / 100;
  }
  return null;
}

function formatCompanyShort(sourceSheet: string): string {
  return sourceSheet.toLowerCase().includes('shadiram') ? 'Shadiram' : 'SRS';
}

function getEffectiveWarehouse(row: StockMovementRow): string {
  return (row.effective_warehouse || row.warehouse_id || row.matched_warehouse || '').trim();
}

function formatTypeLabel(voucherType: string, isInward: boolean): { label: string; cls: string } {
  const vt = (voucherType || '').toLowerCase();
  if (vt.includes('opening')) {
    return { label: 'Opening Ref', cls: 'bg-slate-100 text-slate-600 border-slate-200' };
  }
  if (vt.includes('journal') || vt.includes('transfer')) {
    return {
      label: isInward ? 'Transfer (In)' : 'Transfer (Out)',
      cls: 'bg-slate-100 text-slate-700 border-slate-200',
    };
  }
  if (vt.includes('purchase') || isInward) {
    return { label: 'Purchase (In)', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' };
  }
  return { label: 'Sales (Out)', cls: 'bg-amber-50 text-amber-800 border-amber-200' };
}

function isTransferVoucher(voucherType: string): boolean {
  const vt = (voucherType || '').toLowerCase();
  return vt.includes('journal') || vt.includes('transfer');
}

export const StockLedger: React.FC<Props> = ({ data, role, refreshToken = 0, onEditRow }) => {
  const canSeeFinancial = role !== 'Operations';
  const { registers, monthly_series, all_purchases, product_options } = data.stock_summary;
  const companyRegisters = useMemo(() => {
    return ['SRS', 'Shadiram'].map((company) => {
      const matches = registers.filter(
        (register) => formatCompanyShort(register.source_sheet) === company
      );
      if (matches.length === 0) {
        return {
          source_sheet: company,
          inward_qty: 0,
          outward_qty: 0,
          recomputed_closing_qty: 0,
          reported_closing_qty: 0,
          closing_diff_qty: 0,
          reconciled: true,
        };
      }
      if (matches.length === 1) return matches[0];
      return {
        ...matches[0],
        source_sheet: company,
        closing_diff_qty: matches.reduce(
          (sum, register) => sum + Number(register.closing_diff_qty || 0),
          0
        ),
        reconciled: matches.every((register) => register.reconciled),
      };
    });
  }, [registers]);

  const [selectedSheet, setSelectedSheet] = useState<string>('');
  const [selectedProduct, setSelectedProduct] = useState<string>('');
  const [selectedWarehouse, setSelectedWarehouse] = useState<string>('');
  const [search, setSearch] = useState<string>('');
  const [page, setPage] = useState<number>(1);
  const [rows, setRows] = useState<StockMovementRow[]>([]);
  const [total, setTotal] = useState<number>(0);
  const [movSummary, setMovSummary] = useState<StockMovementsSummary | null>(null);
  const [whBuckets, setWhBuckets] = useState<WarehouseStockBucket[]>([]);
  const [filteredMonthly, setFilteredMonthly] = useState<StockMonthlyPoint[] | null>(null);
  const [detailRow, setDetailRow] = useState<StockMovementRow | null>(null);

  const productChoices = useMemo(() => {
    const opts = product_options && product_options.length > 0 ? product_options : ['Yellow Peas', 'Peas Dhall'];
    return opts;
  }, [product_options]);

  useEffect(() => {
    let active = true;
    fetchStockMovements({
      file_id: data.import_meta.file_id,
      sheet: selectedSheet || undefined,
      product_name: selectedProduct || undefined,
      warehouse: selectedWarehouse || undefined,
      search: search || undefined,
      page,
      page_size: 10,
    })
      .then((res) => {
        if (!active) return;
        setRows(res.rows);
        setTotal(res.total);
        setMovSummary(res.summary ?? null);
        setWhBuckets(res.warehouse_summary ?? []);
        setFilteredMonthly(res.monthly_series ?? null);
      })
      .catch(() => {
        if (!active) return;
        setRows([]);
        setTotal(0);
        setMovSummary(null);
        setWhBuckets([]);
        setFilteredMonthly(null);
      });
    return () => {
      active = false;
    };
  }, [data.import_meta.file_id, selectedSheet, selectedProduct, selectedWarehouse, search, page, refreshToken]);

  const filteredPurchases = useMemo(() => {
    return (all_purchases ?? []).filter((purchase) => {
      if (selectedSheet && purchase.source_sheet !== selectedSheet) return false;
      if (selectedProduct && (purchase.product_name || 'Yellow Peas') !== selectedProduct) return false;
      return true;
    });
  }, [all_purchases, selectedSheet, selectedProduct]);

  const purchaseTotalQty = useMemo(
    () => filteredPurchases.reduce((sum, purchase) => sum + Number(purchase.inward_qty || 0), 0),
    [filteredPurchases]
  );

  const columns: ColumnDef<StockMovementRow>[] = useMemo(() => {
    const cols: ColumnDef<StockMovementRow>[] = [
      {
        key: 'movement_date',
        header: 'Date',
        render: (r) => <span className="font-mono text-xs text-slate-700 whitespace-nowrap">{r.movement_date || '—'}</span>,
      },
      {
        key: 'source_sheet',
        header: 'Company Name',
        render: (r) => (
          <span className="text-xs font-medium text-slate-800 whitespace-nowrap">
            {formatCompanyShort(r.source_sheet)}
          </span>
        ),
      },
      {
        key: 'product_name',
        header: 'Product Name',
        render: (r) => (
          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-sky-50 text-sky-800 border border-sky-200 whitespace-nowrap">
            {r.product_name || 'Yellow Peas'}
          </span>
        ),
      },
      {
        key: 'effective_warehouse',
        header: 'Warehouse',
        render: (r) => {
          const wh = getEffectiveWarehouse(r);
          if (wh) {
            const isSaved = r.warehouse_source === 'saved' || Boolean(r.warehouse_id);
            return (
              <span
                title={isSaved ? 'Saved warehouse on entry' : 'Auto-matched from Deliveries'}
                className={`inline-flex items-center px-2 py-0.5 rounded-md text-xs font-medium border whitespace-nowrap ${
                  isSaved
                    ? 'bg-teal-50 text-teal-800 border-teal-200'
                    : 'bg-slate-100 text-slate-700 border-slate-200'
                }`}
              >
                {wh}
              </span>
            );
          }
          if (onEditRow && r.row_role === 'TRANSACTION') {
            return (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onEditRow(r);
                }}
                className="text-xs font-semibold text-teal-700 hover:text-teal-900 hover:underline whitespace-nowrap"
                title="Assign a warehouse to this stock entry"
              >
                + Assign
              </button>
            );
          }
          return <span className="text-xs text-slate-400">—</span>;
        },
      },
      {
        key: 'particulars',
        header: 'Party / Reference',
        render: (r) => {
          const isTransfer = isTransferVoucher(r.voucher_type);
          const displayText = r.particulars || (isTransfer ? 'Internal Stock Reference' : '—');
          return (
            <div className="max-w-[220px]">
              <div className="text-xs font-medium text-slate-900 truncate" title={displayText}>
                {displayText}
              </div>
              {(isTransfer || r.notes) && (
                <div className="text-[11px] text-slate-500 truncate" title={r.notes || 'Internal stock / processing reference (not a party)'}>
                  {r.notes || 'Internal stock reference'}
                </div>
              )}
            </div>
          );
        },
      },
      {
        key: 'voucher_no',
        header: 'Bill / Ref No.',
        render: (r) => (
          <span className="font-mono text-xs text-slate-600 whitespace-nowrap">{r.voucher_no || '—'}</span>
        ),
      },
      {
        key: 'qty',
        header: 'Weight (MT)',
        align: 'right',
        render: (r) => {
          const { qty } = getRowQtyAndValue(r);
          return <span className="font-mono text-xs font-semibold text-slate-900 whitespace-nowrap">{fmtNum(qty, 2)}</span>;
        },
      },
    ];

    if (canSeeFinancial) {
      cols.push(
        {
          key: 'rate_per_mt',
          header: 'Rate / MT (Rs.)',
          align: 'right',
          render: (r) => {
            const rate = getEffectiveRate(r);
            return (
              <span className="font-mono text-xs text-slate-700 whitespace-nowrap">
                {rate !== null ? fmtINRFull(rate) : '—'}
              </span>
            );
          },
        },
        {
          key: 'amount',
          header: 'Total Amount (Rs.)',
          align: 'right',
          render: (r) => {
            const { value } = getRowQtyAndValue(r);
            return (
              <span className="font-mono text-xs font-medium text-slate-900 whitespace-nowrap">
                {value > 0 ? fmtINRFull(value) : '—'}
              </span>
            );
          },
        }
      );
    }

    cols.push({
      key: 'action',
      header: 'Action',
      align: 'center',
      render: (r) => (
        <div className="inline-flex items-center gap-2 whitespace-nowrap">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setDetailRow(r);
            }}
            className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900 px-2 py-1 rounded hover:bg-slate-100"
            title="View full stock & purchase details"
          >
            <Eye className="w-3.5 h-3.5" />
            View
          </button>
          {onEditRow && r.row_role === 'TRANSACTION' && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onEditRow(r);
              }}
              className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 hover:text-teal-900 px-2 py-1 rounded hover:bg-teal-50"
              title="Edit stock entry & assign warehouse"
            >
              <Pencil className="w-3.5 h-3.5" />
              Edit
            </button>
          )}
        </div>
      ),
    });

    return cols;
  }, [canSeeFinancial, onEditRow]);

  const detailMeta = detailRow ? getRowQtyAndValue(detailRow) : null;
  const detailRate = detailRow ? getEffectiveRate(detailRow) : null;
  const detailBadge = detailRow && detailMeta ? formatTypeLabel(detailRow.voucher_type, detailMeta.isInward) : null;

  return (
    <div className="space-y-5">
      {/* Two simple company balance cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {companyRegisters.map((reg) => {
          const shortName = formatCompanyShort(reg.source_sheet);
          const balanced = reg.reconciled || Math.abs(reg.closing_diff_qty) < 0.01;
          const inwardQty = Number(reg.inward_qty || 0);
          const outwardQty = Number(reg.outward_qty || 0);
          const stockLeftQty = Number(
            reg.recomputed_closing_qty ?? reg.reported_closing_qty ?? 0
          );
          return (
            <div
              key={reg.source_sheet}
              className="bg-white rounded-xl border border-slate-200 p-5 shadow-xs"
            >
              <div className="flex items-center justify-between gap-2 mb-4">
                <h3 className="text-base font-bold text-slate-900">{shortName} Stock</h3>
                <span
                  className={`px-2.5 py-0.5 rounded-full text-xs font-semibold border ${
                    balanced
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : 'bg-amber-50 text-amber-800 border-amber-200'
                  }`}
                >
                  {balanced ? 'Balanced' : `Diff: ${fmtNum(reg.closing_diff_qty, 2)} MT`}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div className="rounded-lg bg-emerald-50 border border-emerald-100 p-3">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-emerald-700">In quantity</div>
                  <div className="mt-1 text-xl font-bold font-mono text-emerald-800">
                    {fmtNum(inwardQty, 2)} MT
                  </div>
                </div>
                <div className="rounded-lg bg-amber-50 border border-amber-100 p-3">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-amber-700">Out quantity</div>
                  <div className="mt-1 text-xl font-bold font-mono text-amber-800">
                    {fmtNum(outwardQty, 2)} MT
                  </div>
                </div>
                <div className="rounded-lg bg-sky-50 border border-sky-100 p-3">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-sky-700">Stock left quantity</div>
                  <div className="mt-1 text-xl font-bold font-mono text-sky-900">
                    {fmtNum(stockLeftQty, 2)} MT
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100">
          <h3 className="text-base font-bold text-slate-900">Purchase Summary (SRS &amp; Shadiram)</h3>
          <p className="mt-1 text-xs text-slate-500">
            Supplier purchase entries by company and product.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-[#0F2439] text-white">
              <tr>
                <th className="px-3 py-2.5 text-left font-semibold">Date</th>
                <th className="px-3 py-2.5 text-left font-semibold">Company</th>
                <th className="px-3 py-2.5 text-left font-semibold">Product</th>
                <th className="px-3 py-2.5 text-left font-semibold">Supplier / Party</th>
                <th className="px-3 py-2.5 text-left font-semibold">Bill No.</th>
                <th className="px-3 py-2.5 text-right font-semibold">Weight (MT)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredPurchases.map((purchase) => (
                <tr key={purchase.movement_id} className="hover:bg-slate-50">
                  <td className="px-3 py-2 font-mono text-slate-700">{purchase.movement_date || '—'}</td>
                  <td className="px-3 py-2 font-semibold">{purchase.company_short}</td>
                  <td className="px-3 py-2">{purchase.product_name || 'Yellow Peas'}</td>
                  <td className="px-3 py-2">{purchase.particulars || '—'}</td>
                  <td className="px-3 py-2 font-mono">{purchase.voucher_no || '—'}</td>
                  <td className="px-3 py-2 text-right font-mono font-semibold">
                    {fmtNum(purchase.inward_qty, 2)}
                  </td>
                </tr>
              ))}
              {filteredPurchases.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-3 py-6 text-center text-slate-500">
                    No purchase entries found.
                  </td>
                </tr>
              )}
            </tbody>
            {filteredPurchases.length > 0 && (
              <tfoot className="bg-emerald-50 border-t border-emerald-200 font-bold">
                <tr>
                  <td colSpan={5} className="px-3 py-2.5">Total ({filteredPurchases.length} bills)</td>
                  <td className="px-3 py-2.5 text-right font-mono">{fmtNum(purchaseTotalQty, 2)} MT</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 shadow-xs p-5">
        <div className="mb-3">
          <h3 className="text-base font-bold text-slate-900">Monthly Stock Flow (In vs Out MT)</h3>
          <p className="mt-1 text-xs text-slate-500">Monthly inward and outward quantity.</p>
        </div>
        <div className="h-64 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={filteredMonthly !== null ? filteredMonthly : monthly_series}
              margin={{ top: 10, right: 16, left: 4, bottom: 4 }}
            >
              <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
              <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#475569' }} />
              <YAxis tick={{ fontSize: 11, fill: '#475569' }} />
              <Tooltip formatter={(value: unknown) => `${fmtNum(Number(value ?? 0), 2)} MT`} />
              <Legend wrapperStyle={{ fontSize: '12px' }} />
              <Bar dataKey="inward_qty" name="Stock In (MT)" fill="#0F766E" radius={[4, 4, 0, 0]} />
              <Bar dataKey="outward_qty" name="Stock Out (MT)" fill="#D97706" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Recent Stock Entries table with Company, Warehouse, Product, Type filters */}
      <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-xs space-y-4">
        <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-slate-900">Recent Stock Entries</h3>
            <p className="text-xs text-slate-500">
              Actual Purchase, Sales, and Transfer transactions (Opening Balance is shown on the company cards above).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter by Warehouse"
              value={selectedWarehouse}
              onChange={(e) => {
                setSelectedWarehouse(e.target.value);
                setPage(1);
              }}
              className="text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-teal-500"
            >
              <option value="">All Warehouses</option>
              <option value="New SRS - 3">New SRS - 3</option>
              <option value="New SRS - 1A">New SRS - 1A</option>
              <option value="Old SRS - 1A">Old SRS - 1A</option>
              <option value="UNASSIGNED">Not Assigned</option>
            </select>

            <select
              aria-label="Filter by Company"
              value={selectedSheet}
              onChange={(e) => {
                setSelectedSheet(e.target.value);
                setPage(1);
              }}
              className="text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-teal-500"
            >
              <option value="">All Companies</option>
              <option value="SRS stock summary">SRS</option>
              <option value="Shadiram stock summary">Shadiram</option>
            </select>

            <select
              aria-label="Filter by Product"
              value={selectedProduct}
              onChange={(e) => {
                setSelectedProduct(e.target.value);
                setPage(1);
              }}
              className="text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-teal-500"
            >
              <option value="">All Products</option>
              {productChoices.map((prod) => (
                <option key={prod} value={prod}>
                  {prod}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Warehouse quick filter pills */}
        {whBuckets.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setSelectedWarehouse('');
                setPage(1);
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                selectedWarehouse === ''
                  ? 'bg-[#0F2744] text-white border-[#0F2744]'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              <Warehouse className="w-3.5 h-3.5" />
              <span>All Warehouses</span>
              <span className="opacity-80 font-mono">
                ({fmtInt(whBuckets.reduce((acc, b) => acc + b.count, 0))})
              </span>
            </button>
            {whBuckets.map((b) => {
              const active = selectedWarehouse === b.warehouse;
              if (b.warehouse === 'UNASSIGNED') return null;
              const label = b.warehouse;
              return (
                <button
                  key={b.warehouse}
                  type="button"
                  onClick={() => {
                    setSelectedWarehouse(active ? '' : b.warehouse);
                    setPage(1);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                    active
                      ? 'bg-teal-700 text-white border-teal-700'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <span>{label}</span>
                  <span className={`font-mono ${active ? 'text-teal-100' : 'text-slate-500'}`}>
                    ({fmtInt(b.count)})
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {/* Selected Warehouse Return Summary */}
        {selectedWarehouse && movSummary && (
          <div className="bg-teal-50/70 border border-teal-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span className="font-bold text-teal-900">
                {selectedWarehouse === 'UNASSIGNED' ? 'Unassigned Entries' : `${selectedWarehouse} Stock`}
              </span>
              <span className="text-slate-700">
                Entries: <strong className="font-mono text-slate-900">{fmtInt(movSummary.total_count)}</strong>
              </span>
              <span className="text-emerald-700">
                In: <strong className="font-mono">+{fmtNum(movSummary.inward_qty, 2)} MT</strong>
              </span>
              <span className="text-amber-800">
                Out: <strong className="font-mono">-{fmtNum(movSummary.outward_qty, 2)} MT</strong>
              </span>
              <span className="text-slate-800">
                Net:{' '}
                <strong className="font-mono">
                  {movSummary.net_qty >= 0 ? '+' : ''}
                  {fmtNum(movSummary.net_qty, 2)} MT
                </strong>
              </span>
              {canSeeFinancial && (
                <span className="text-slate-700">
                  Value:{' '}
                  <strong className="font-mono text-slate-900">
                    {movSummary.outward_value > 0
                      ? `${fmtINR(movSummary.outward_value)} out`
                      : movSummary.inward_value > 0
                      ? `${fmtINR(movSummary.inward_value)} in`
                      : '—'}
                  </strong>
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                setSelectedWarehouse('');
                setPage(1);
              }}
              className="text-xs font-semibold text-teal-800 hover:underline"
            >
              Show All
            </button>
          </div>
        )}

        <DataTable
          rows={rows}
          columns={columns}
          rowKey={(r) => String(r.movement_id)}
          onRowClick={(r) => setDetailRow(r)}
          searchPlaceholder="Search product, supplier, buyer, or bill no..."
          serverTotal={total}
          serverPage={page}
          serverPageSize={10}
          onServerPageChange={setPage}
          serverSearchValue={search}
          onServerSearchChange={(q) => {
            setSearch(q);
            setPage(1);
          }}
          emptyMessage="No matching stock entries found for the selected filters."
        />
      </div>

      {/* Purchase / Stock Details Card Modal */}
      {detailRow && detailMeta && detailBadge && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[1px] flex items-center justify-center p-4"
          onClick={() => setDetailRow(null)}
        >
          <div
            className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-lg w-full overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 bg-slate-50 border-b border-slate-200 flex items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h4 className="text-base font-bold text-slate-900">
                    {detailMeta.isInward ? 'Purchase / Stock In Details' : 'Sales / Stock Out Details'}
                  </h4>
                  <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-sky-50 text-sky-800 border border-sky-200">
                    {detailRow.product_name || 'Yellow Peas'}
                  </span>
                </div>
                <p className="text-xs text-slate-500">
                  {formatCompanyShort(detailRow.source_sheet)} • Entry #{detailRow.movement_id}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetailRow(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60"
                aria-label="Close details"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="grid grid-cols-2 gap-3 bg-slate-50 border border-slate-200 rounded-xl p-4 text-xs">
                <div>
                  <div className="text-slate-500 mb-0.5">Company</div>
                  <div className="font-semibold text-slate-900">{formatCompanyShort(detailRow.source_sheet)}</div>
                </div>
                <div>
                  <div className="text-slate-500 mb-0.5">Entry Date</div>
                  <div className="font-mono font-semibold text-slate-900">{detailRow.movement_date || '—'}</div>
                </div>
                <div>
                  <div className="text-slate-500 mb-0.5">Product Name</div>
                  <div className="font-semibold text-sky-900">{detailRow.product_name || 'Yellow Peas'}</div>
                </div>
                <div>
                  <div className="text-slate-500 mb-0.5">Transaction Type</div>
                  <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium border ${detailBadge.cls}`}>
                    {detailBadge.label}
                  </span>
                </div>
                <div className="col-span-2">
                  <div className="text-slate-500 mb-0.5">
                    {isTransferVoucher(detailRow.voucher_type)
                      ? 'Internal Stock / Processing Reference'
                      : detailMeta.isInward
                      ? 'Supplier / Seller Name'
                      : 'Customer / Buyer Name'}
                  </div>
                  <div className="font-semibold text-slate-900">
                    {detailRow.particulars || (isTransferVoucher(detailRow.voucher_type) ? 'Internal Stock Reference' : '—')}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500 mb-0.5">Bill / Voucher No.</div>
                  <div className="font-mono font-medium text-slate-800">{detailRow.voucher_no || '—'}</div>
                </div>
                <div>
                  <div className="text-slate-500 mb-0.5">Warehouse / Godown</div>
                  <div className="font-medium text-slate-800">
                    {getEffectiveWarehouse(detailRow) ? (
                      <span>
                        {getEffectiveWarehouse(detailRow)}{' '}
                        <span className="text-[11px] text-slate-500">
                          ({detailRow.warehouse_source === 'saved' || detailRow.warehouse_id ? 'Saved' : 'Matched'})
                        </span>
                      </span>
                    ) : (
                      'Not assigned yet'
                    )}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500 mb-0.5">Quantity / Weight</div>
                  <div className="font-mono text-sm font-bold text-slate-900">{fmtNum(detailMeta.qty, 3)} MT</div>
                </div>
                {canSeeFinancial ? (
                  <>
                    <div>
                      <div className="text-slate-500 mb-0.5">Rate per MT</div>
                      <div className="font-mono text-sm font-semibold text-slate-900">
                        {detailRate !== null ? `${fmtINRFull(detailRate)} / MT` : '—'}
                      </div>
                    </div>
                    <div className="col-span-2 pt-2 border-t border-slate-200 flex items-center justify-between">
                      <span className="text-slate-600 font-medium">Total Purchase / Bill Amount</span>
                      <span className="font-mono text-base font-bold text-teal-800">
                        {detailMeta.value > 0 ? fmtINRFull(detailMeta.value) : '—'}
                      </span>
                    </div>
                  </>
                ) : (
                  <div className="col-span-2 pt-2 border-t border-slate-200 flex items-center gap-1.5 text-slate-500">
                    <Lock className="w-3.5 h-3.5" />
                    <span>Rate and rupee amounts are hidden for Operations role.</span>
                  </div>
                )}
              </div>

              {(detailRow.notes || (detailRow.entry_source && detailRow.entry_source !== 'EXCEL_IMPORT')) && (
                <div className="text-xs text-slate-600 bg-white border border-slate-200 rounded-lg px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-semibold text-slate-800">Notes: </span>
                    {detailRow.notes ||
                      (detailRow.entry_source === 'MANUAL_DASHBOARD'
                        ? 'Entered manually via dashboard.'
                        : 'Edited in dashboard database (Excel file unchanged).')}
                  </div>
                  <EntrySourceBadge
                    entrySource={detailRow.entry_source}
                    approvalStatus={detailRow.approval_status}
                  />
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setDetailRow(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100"
              >
                Close
              </button>
              {onEditRow && detailRow.row_role === 'TRANSACTION' && (
                <button
                  type="button"
                  onClick={() => {
                    const rowToEdit = detailRow;
                    setDetailRow(null);
                    onEditRow(rowToEdit);
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  Edit Entry / Warehouse
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
