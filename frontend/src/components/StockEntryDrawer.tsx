import React, { useEffect, useState } from 'react';
import { AlertTriangle, Loader2, Lock, RotateCcw, Save, X } from 'lucide-react';
import { createStockEntry, deleteOrRevertStock, updateStockEntry } from '../api/client';
import type {
  CanonicalWarehouseId,
  StockCompanyName,
  StockMovementKind,
  StockMovementRow,
  StockRegister,
  UserRole,
} from '../types/dashboard';
import { fmtNum } from './Formatters';
import { fetchStockMovements } from '../api/client';

function normalizeWarehouse(warehouse: string): CanonicalWarehouseId | '' {
  const value = warehouse.toUpperCase();
  if (value.includes('NEW') && value.includes('3')) return 'NEW SRS 3';
  if (value.includes('NEW') && value.includes('1A')) return 'NEW SRS 1A';
  if (value.includes('OLD') && value.includes('1A')) return 'OLD SRS 1A';
  return '';
}

interface Props {
  open: boolean;
  row: StockMovementRow | null;
  registers: StockRegister[];
  parties: string[];
  productOptions?: string[];
  fileId: string;
  role: UserRole;
  onClose: () => void;
  onSaved: () => void;
  onOpenDispatch?: () => void;
}

const DEFAULT_PRODUCTS = ['Yellow Peas', 'Canadian Yellow Peas', 'Peas Dhall'];

export const StockEntryDrawer: React.FC<Props> = ({
  open,
  row,
  parties,
  productOptions = [],
  fileId,
  role,
  onClose,
  onSaved,
  onOpenDispatch,
}) => {
  const [movementType, setMovementType] = useState<StockMovementKind>('INWARD');
  const [stockCompany, setStockCompany] = useState<StockCompanyName>('SRS');
  const [productName, setProductName] = useState('Yellow Peas');
  const [movementDate, setMovementDate] = useState('2026-12-18');
  const [particulars, setParticulars] = useState('');
  const [voucherNo, setVoucherNo] = useState('');
  const [warehouseId, setWarehouseId] = useState<CanonicalWarehouseId | ''>('');
  const [qty, setQty] = useState('');
  const [rate, setRate] = useState('');
  const [totalValue, setTotalValue] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [warehouseBalances, setWarehouseBalances] = useState<Record<string, number>>({});

  useEffect(() => {
    if (!open) return;
    fetchStockMovements({
      file_id: fileId,
      sheet: stockCompany === 'SRS' ? 'SRS stock summary' : 'Shadiram stock summary',
      product_name: productName || undefined,
      page: 1,
      page_size: 500,
    })
      .then((result) => {
        const balances: Record<string, number> = {};
        for (const row of result.rows) {
          const warehouse = String(row.effective_warehouse || row.warehouse_id || '').trim();
          if (!warehouse) continue;
          const key = normalizeWarehouse(warehouse);
          if (!key) continue;
          balances[key] =
            (balances[key] || 0) +
            Number(row.inward_qty || 0) -
            Number(row.outward_qty || 0);
        }
        setWarehouseBalances(balances);
      })
      .catch(() => setWarehouseBalances({}));
  }, [open, fileId, movementType, stockCompany, productName]);

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (row) {
      const comp: StockCompanyName = row.source_sheet.toLowerCase().includes('shadiram') ? 'Shadiram' : 'SRS';
      const isIn = (row.inward_qty || 0) > 0;
      setMovementType(isIn ? 'INWARD' : 'OUTWARD');
      setStockCompany(comp);
      setProductName(row.product_name || 'Yellow Peas');
      setMovementDate(row.movement_date || '2026-12-18');
      setParticulars(row.particulars || row.particulars_raw || '');
      const qVal = isIn ? row.inward_qty : row.outward_qty;
      const vVal = isIn ? row.inward_value : row.outward_value;
      setQty(qVal != null ? String(qVal) : '');
      setTotalValue(vVal != null ? String(vVal) : '');
      setRate(qVal && vVal ? String(Math.round((vVal / qVal) * 100) / 100) : '');
      setVoucherNo(row.voucher_no || '');
      const whSrc = (row.warehouse_id || row.matched_warehouse || '').toLowerCase();
      const wh: CanonicalWarehouseId | '' =
        whSrc.includes('old') && whSrc.includes('1a')
          ? 'OLD SRS 1A'
          : whSrc.includes('1a')
          ? 'NEW SRS 1A'
          : whSrc.includes('3')
          ? 'NEW SRS 3'
          : '';
      setWarehouseId(wh);
      setNotes(row.notes || '');
    } else {
      setMovementType('INWARD');
      setStockCompany('SRS');
      setProductName('Yellow Peas');
      setMovementDate('2026-12-18');
      setParticulars('');
      setVoucherNo('');
      setWarehouseId('');
      setQty('');
      setRate('');
      setTotalValue('');
      setNotes('');
    }
  }, [open, row]);

  if (!open) return null;

  const isReadOnly = role === 'Management';
  const isOperations = role === 'Operations';
  const canPublish = role === 'Administrator' || role === 'Accounts / Stock';
  const canSeeFinancial = !isOperations;
  const isOverride = Boolean(row?.raw_snapshot_json);
  const isManual = row?.entry_source === 'MANUAL_DASHBOARD';

  const productList = Array.from(new Set([...DEFAULT_PRODUCTS, ...productOptions])).filter(Boolean);

  const warehouseOptions: Array<{ id: CanonicalWarehouseId; label: string }> = [
    { id: 'NEW SRS 3', label: 'New SRS - 3' },
    { id: 'NEW SRS 1A', label: 'New SRS - 1A' },
    { id: 'OLD SRS 1A', label: 'Old SRS - 1A' },
  ];

  const warehouseStock = (warehouseId: CanonicalWarehouseId) => {
    return Number(warehouseBalances[warehouseId] || 0);
  };

  const selectedWarehouseStock = warehouseId ? warehouseStock(warehouseId) : 0;

  const qNum = Number(qty) || 0;

  const onQtyChange = (nextQ: string) => {
    setQty(nextQ);
    const qn = Number(nextQ);
    const rn = Number(rate);
    const tv = Number(totalValue);
    if (nextQ.trim() !== '' && qn > 0) {
      if (rate.trim() !== '' && rn > 0) {
        setTotalValue(String(Math.round(qn * rn * 100) / 100));
      } else if (totalValue.trim() !== '' && tv > 0) {
        setRate(String(Math.round((tv / qn) * 100) / 100));
      }
    }
  };

  const onRateChange = (nextR: string) => {
    setRate(nextR);
    const qn = Number(qty);
    const rn = Number(nextR);
    if (qty.trim() !== '' && qn > 0 && nextR.trim() !== '' && !Number.isNaN(rn)) {
      setTotalValue(String(Math.round(qn * rn * 100) / 100));
    }
  };

  const onAmountChange = (nextV: string) => {
    setTotalValue(nextV);
    const qn = Number(qty);
    const tv = Number(nextV);
    if (qty.trim() !== '' && qn > 0 && nextV.trim() !== '' && !Number.isNaN(tv)) {
      setRate(String(Math.round((tv / qn) * 100) / 100));
    }
  };

  const handleSave = async () => {
    if (!particulars.trim() || !(Number(qty) > 0) || !movementDate) {
      setError('Please enter Date, Supplier / Party Name, and Weight (MT).');
      return;
    }
    if (
      movementType === 'OUTWARD' &&
      (!warehouseId || qNum > selectedWarehouseStock)
    ) {
      if (!warehouseId) {
        setError('Select a warehouse / godown before saving Stock Out.');
        window.alert('Select a warehouse / godown before saving Stock Out.');
        return;
      }
      setError(
        `Only ${fmtNum(selectedWarehouseStock, 2)} MT is available in ${warehouseOptions.find((warehouse) => warehouse.id === warehouseId)?.label}. Stock Out cannot exceed available stock.`
      );
      window.alert(
        `Stock Out not allowed: only ${fmtNum(selectedWarehouseStock, 2)} MT is available in ${warehouseOptions.find((warehouse) => warehouse.id === warehouseId)?.label}.`
      );
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const payload = {
        file_id: fileId,
        stock_company: stockCompany,
        movement_type: movementType,
        movement_date: movementDate,
        product_name: productName.trim() || 'Yellow Peas',
        voucher_no: voucherNo.trim() || null,
        particulars: particulars.trim(),
        warehouse_id: warehouseId || null,
        qty: Number(qty),
        rate: canSeeFinancial && rate.trim() !== '' ? Number(rate) : null,
        total_value: canSeeFinancial && totalValue.trim() !== '' ? Number(totalValue) : null,
        notes: notes.trim() || null,
        dispatch_request: movementType === 'OUTWARD',
        save_as_draft: !canPublish,
        actor: role,
        actor_role: role,
      };
      let saved;
      if (row) {
        await updateStockEntry(row.movement_id, payload);
      } else {
        saved = await createStockEntry(payload);
      }
      if (warehouseId) {
        const refreshed = await fetchStockMovements({
          file_id: fileId,
          sheet: stockCompany === 'SRS' ? 'SRS stock summary' : 'Shadiram stock summary',
          product_name: productName || undefined,
          page: 1,
          page_size: 500,
        });
        const balances: Record<string, number> = {};
        for (const stockRow of refreshed.rows) {
          const key = normalizeWarehouse(String(stockRow.effective_warehouse || stockRow.warehouse_id || '').trim());
          if (!key) continue;
          balances[key] =
            (balances[key] || 0) +
            Number(stockRow.inward_qty || 0) -
            Number(stockRow.outward_qty || 0);
        }
        setWarehouseBalances(balances);
      }
      if (
        !row &&
        movementType === 'OUTWARD' &&
        saved?.dispatch_request_created
      ) {
        window.alert(
          `Stock Out request created for ${qty} MT.\nOpening Dispatch → Stock Out Requests.`
        );
        onSaved();
        onClose();
        onOpenDispatch?.();
        return;
      }
      onSaved();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save entry.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteOrRevert = async () => {
    if (!row) return;
    setSaving(true);
    setError(null);
    try {
      await deleteOrRevertStock(row.movement_id, role, role);
      onSaved();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not remove entry.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-[1px]">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold text-[#0F2744]">
              {row ? 'Edit Stock / Purchase Entry' : 'Add Stock / Purchase Entry'}
            </h3>
            <p className="text-[11px] text-slate-500">
              {movementType === 'INWARD'
                ? 'Record incoming purchase with product, bill number, rate, and weight.'
                : 'Record outgoing sale or dispatch from company stock.'}
            </p>
          </div>
          <button type="button" onClick={onClose} className="p-1 rounded-lg hover:bg-slate-100 text-slate-400">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3 text-xs">
          {error && (
            <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {isOperations && (
            <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 flex items-center gap-2">
              <Lock className="w-3.5 h-3.5 shrink-0" />
              <span>Operations view saves as Draft; Rate &amp; Amount are hidden.</span>
            </div>
          )}

          {/* Type & Company Row */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Type</label>
              <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100">
                <button
                  type="button"
                  disabled={isReadOnly}
                  onClick={() => {
                    setMovementType('INWARD');
                  }}
                  className={`py-1.5 rounded-lg font-semibold transition-colors ${
                    movementType === 'INWARD' ? 'bg-teal-600 text-white' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Stock In
                </button>
                <button
                  type="button"
                  disabled={isReadOnly}
                  onClick={() => {
                    setMovementType('OUTWARD');
                  }}
                  className={`py-1.5 rounded-lg font-semibold transition-colors ${
                    movementType === 'OUTWARD' ? 'bg-teal-600 text-white' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Stock Out
                </button>
              </div>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">Company</label>
              <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100">
                {(['SRS', 'Shadiram'] as const).map((comp) => (
                  <button
                    key={comp}
                    type="button"
                    disabled={isReadOnly || Boolean(row)}
                    onClick={() => setStockCompany(comp)}
                    className={`py-1.5 rounded-lg font-semibold transition-colors ${
                      stockCompany === comp ? 'bg-[#0F2744] text-white' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {comp}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Product Name + Date */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Product Name</label>
              <input
                type="text"
                list="stock-product-options"
                value={productName}
                disabled={isReadOnly}
                onChange={(e) => setProductName(e.target.value)}
                placeholder="e.g. Yellow Peas"
                className="w-full h-9 px-2.5 border border-slate-300 rounded-lg font-medium"
              />
              <datalist id="stock-product-options">
                {productList.map((p) => (
                  <option key={p} value={p} />
                ))}
              </datalist>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Date</label>
              <input
                type="date"
                value={movementDate}
                disabled={isReadOnly}
                onChange={(e) => setMovementDate(e.target.value)}
                className="w-full h-9 px-2.5 border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          {/* Supplier / Buyer Name */}
          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              {movementType === 'INWARD' ? 'Supplier / Seller Name' : 'Customer / Buyer Name'}
            </label>
            <input
              type="text"
              list="stock-party-list"
              value={particulars}
              disabled={isReadOnly}
              onChange={(e) => setParticulars(e.target.value)}
              placeholder={
                movementType === 'INWARD'
                  ? 'e.g. Aust-Grain Exports Pty Ltd'
                  : 'e.g. Saravana Foods'
              }
              className="w-full h-9 px-2.5 border border-slate-300 rounded-lg"
            />
            <datalist id="stock-party-list">
              <option value="Aust-Grain Exports Pty Ltd" />
              {parties.map((p) => (
                <option key={p} value={p} />
              ))}
            </datalist>
          </div>

          {/* Bill / Ref No. + Warehouse */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Bill / Invoice No.</label>
              <input
                type="text"
                value={voucherNo}
                disabled={isReadOnly}
                onChange={(e) => setVoucherNo(e.target.value)}
                placeholder="e.g. 15/25-26 or INV-101"
                className="w-full h-9 px-2.5 border border-slate-300 rounded-lg font-mono-num"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Warehouse / Godown</label>
              <select
                value={warehouseId}
                disabled={isReadOnly}
                onChange={(e) => setWarehouseId(e.target.value as CanonicalWarehouseId | '')}
                className="w-full h-9 px-2.5 border border-slate-300 rounded-lg bg-white"
              >
                <option value="">Select warehouse / godown</option>
                {warehouseOptions.map((warehouse) => (
                  <option key={warehouse.id} value={warehouse.id}>
                    {warehouse.label}
                  </option>
                ))}
              </select>
              {warehouseId && (
                <div className="mt-1 text-[10px] font-semibold text-teal-700">
                  Remaining in {warehouseOptions.find((warehouse) => warehouse.id === warehouseId)?.label}:{' '}
                  {fmtNum(
                    Math.max(
                      0,
                      selectedWarehouseStock -
                        (movementType === 'OUTWARD' && Number(qty) > 0 ? Number(qty) : 0)
                    ),
                    2
                  )} MT
                </div>
              )}
              {row && !row.warehouse_id && row.matched_warehouse && (
                <div className="mt-1 text-[10px] text-teal-700">
                  Auto-matched from Deliveries ({row.matched_warehouse}). Save to confirm or switch warehouse.
                </div>
              )}
            </div>
          </div>

          {/* Smart 3-Box Weight + Rate/MT + Amount Row */}
          <div className={`grid ${canSeeFinancial ? 'grid-cols-3' : 'grid-cols-1'} gap-2.5`}>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Weight (MT)</label>
              <input
                type="number"
                step="0.001"
                min="0"
                value={qty}
                disabled={isReadOnly}
                onChange={(e) => onQtyChange(e.target.value)}
                placeholder="250"
                className="w-full h-9 px-2.5 border border-slate-300 rounded-lg font-mono-num font-semibold"
              />
            </div>
            {canSeeFinancial && (
              <>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Rate / MT (Rs.)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={rate}
                    disabled={isReadOnly}
                    onChange={(e) => onRateChange(e.target.value)}
                    placeholder="33,920"
                    className="w-full h-9 px-2.5 border border-slate-300 rounded-lg font-mono-num"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Amount (Rs.)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={totalValue}
                    disabled={isReadOnly}
                    onChange={(e) => onAmountChange(e.target.value)}
                    placeholder="Auto or enter"
                    className="w-full h-9 px-2.5 border border-slate-300 rounded-lg font-mono-num"
                  />
                </div>
              </>
            )}
          </div>

          {/* Purchase / Vessel Note */}
          <div>
            <label className="block font-semibold text-slate-700 mb-1">Note / Vessel / Origin (Optional)</label>
            <input
              type="text"
              value={notes}
              disabled={isReadOnly}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. MV Darya Satya Canada peas, Lot 2"
              className="w-full h-9 px-2.5 border border-slate-300 rounded-lg"
            />
          </div>

        </div>

        <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2 text-xs">
          <div>
            {row && (isOverride || isManual) && canPublish && (
              <button
                type="button"
                disabled={saving}
                onClick={handleDeleteOrRevert}
                className="h-8 px-2.5 rounded-lg border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 font-semibold inline-flex items-center gap-1"
              >
                <RotateCcw className="w-3 h-3" />
                {isOverride ? 'Restore Excel' : 'Delete'}
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-8 px-3.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 font-semibold text-slate-700"
            >
              Cancel
            </button>
            {!isReadOnly && (
              <button
                type="button"
                disabled={saving}
                onClick={handleSave}
                className="h-8 px-4 rounded-lg bg-teal-600 hover:bg-teal-700 text-white font-semibold inline-flex items-center gap-1.5"
              >
                {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                Save
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
