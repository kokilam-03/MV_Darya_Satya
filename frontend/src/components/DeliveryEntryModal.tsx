import React, { useEffect, useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronRight, Loader2, Lock, RotateCcw, Save, X } from 'lucide-react';
import { createDeliveryEntry, deleteOrRevertDelivery, updateDeliveryEntry } from '../api/client';
import type {
  CanonicalWarehouseId,
  DeliveryTransaction,
  StockCompanyName,
  UserRole,
} from '../types/dashboard';
import { fmtINRFull } from './Formatters';

interface Props {
  open: boolean;
  row: DeliveryTransaction | null;
  parties: string[];
  trucks: string[];
  fileId: string;
  role: UserRole;
  onClose: () => void;
  onSaved: () => void;
}

const WAREHOUSES: Array<{ id: CanonicalWarehouseId; label: string }> = [
  { id: 'NEW SRS 3', label: 'New SRS - 3' },
  { id: 'NEW SRS 1A', label: 'New SRS - 1A' },
  { id: 'OLD SRS 1A', label: 'Old SRS - 1A' },
];

export const DeliveryEntryModal: React.FC<Props> = ({
  open,
  row,
  parties,
  trucks,
  fileId,
  role,
  onClose,
  onSaved,
}) => {
  const [deliveryDate, setDeliveryDate] = useState('2026-12-18');
  const [warehouseId, setWarehouseId] = useState<CanonicalWarehouseId>('NEW SRS 3');
  const [partyName, setPartyName] = useState('');
  const [truckNo, setTruckNo] = useState('');
  const [bagCount, setBagCount] = useState('');
  const [netWeight, setNetWeight] = useState('');
  const [showBilling, setShowBilling] = useState(false);
  const [salesCompany, setSalesCompany] = useState<StockCompanyName | ''>('');
  const [rate, setRate] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (row) {
      const validWh = (['NEW SRS 3', 'NEW SRS 1A', 'OLD SRS 1A'].includes(row.warehouse_id)
        ? row.warehouse_id
        : 'NEW SRS 3') as CanonicalWarehouseId;
      const dStr = row.effective_date || row.merged_cell_date || row.raw_date || '2025-09-01';
      setDeliveryDate(/^\d{4}-\d{2}-\d{2}$/.test(dStr) ? dStr : '2025-09-01');
      setWarehouseId(validWh);
      setPartyName(row.party_canonical || row.party_name_raw || '');
      setTruckNo(row.truck_canonical || row.truck_no_raw || '');
      setBagCount(row.bag_count != null ? String(row.bag_count) : '');
      setNetWeight(row.net_weight != null ? String(row.net_weight) : '');
      const comp = row.sales_in_company === 'Shadiram' ? 'Shadiram' : row.sales_in_company === 'SRS' ? 'SRS' : '';
      setSalesCompany(comp);
      setRate(
        row.value_amount && row.net_weight
          ? String(Math.round((row.value_amount / row.net_weight) * 100) / 100)
          : ''
      );
      setNotes(row.notes || '');
      setShowBilling(Boolean(comp));
    } else {
      setDeliveryDate('2026-12-18');
      setWarehouseId('NEW SRS 3');
      setPartyName('');
      setTruckNo('');
      setBagCount('');
      setNetWeight('');
      setSalesCompany('');
      setRate('');
      setNotes('');
      setShowBilling(false);
    }
  }, [open, row]);

  if (!open) return null;

  const isReadOnly = role === 'Management';
  const isOperations = role === 'Operations';
  const canPublish = role === 'Administrator' || role === 'Accounts / Stock';
  const canSeeFinancial = !isOperations;
  const isOverride = Boolean(row?.raw_snapshot_json);
  const isManual = row?.entry_source === 'MANUAL_DASHBOARD';

  const wt = Number(netWeight) || 0;
  const rt = Number(rate) || 0;
  const estVal = salesCompany && rt > 0 && wt > 0 ? Math.round(wt * rt * 100) / 100 : 0;

  const handleSave = async () => {
    if (!deliveryDate || !partyName.trim() || !truckNo.trim() || !(Number(netWeight) > 0)) {
      setError('Enter Date, Customer Name, Truck No., and Weight (MT).');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const payload = {
        file_id: fileId,
        delivery_date: deliveryDate,
        warehouse_id: warehouseId,
        party_name: partyName.trim(),
        truck_no: truckNo.trim(),
        bag_count: Number(bagCount) || 0,
        net_weight: Number(netWeight),
        sales_company: canSeeFinancial && salesCompany ? salesCompany : null,
        rate: canSeeFinancial && rate.trim() !== '' ? Number(rate) : null,
        notes: notes.trim() || null,
        save_as_draft: !canPublish,
        actor: role,
        actor_role: role,
      };
      if (row) {
        await updateDeliveryEntry(row.delivery_id, payload);
      } else {
        await createDeliveryEntry(payload);
      }
      onSaved();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save truck delivery.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteOrRevert = async () => {
    if (!row) return;
    setSaving(true);
    setError(null);
    try {
      await deleteOrRevertDelivery(row.delivery_id, role, role);
      onSaved();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not remove delivery.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-[1px]">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <h3 className="text-sm font-bold text-[#0F2744]">
            {row ? 'Edit Truck Delivery' : 'Add Truck Delivery'}
          </h3>
          <button type="button" onClick={onClose} className="p-1 rounded-lg hover:bg-slate-100 text-slate-400">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3.5 text-xs">
          {error && (
            <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {isOperations && (
            <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 flex items-center gap-2">
              <Lock className="w-3.5 h-3.5 shrink-0" />
              <span>Operations view saves as Draft; Rate (Rs.) is hidden.</span>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Date</label>
              <input
                type="date"
                value={deliveryDate}
                disabled={isReadOnly}
                onChange={(e) => setDeliveryDate(e.target.value)}
                className="w-full h-9 px-2.5 border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Warehouse</label>
              <select
                value={warehouseId}
                disabled={isReadOnly}
                onChange={(e) => setWarehouseId(e.target.value as CanonicalWarehouseId)}
                className="w-full h-9 px-2.5 border border-slate-300 rounded-lg bg-white"
              >
                {WAREHOUSES.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Customer Name</label>
              <input
                type="text"
                list="delivery-party-suggestions"
                value={partyName}
                disabled={isReadOnly}
                onChange={(e) => setPartyName(e.target.value)}
                placeholder="Type buyer name"
                className="w-full h-9 px-2.5 border border-slate-300 rounded-lg"
              />
              <datalist id="delivery-party-suggestions">
                {parties.map((p) => (
                  <option key={p} value={p} />
                ))}
              </datalist>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Truck No.</label>
              <input
                type="text"
                list="delivery-truck-suggestions"
                value={truckNo}
                disabled={isReadOnly}
                onChange={(e) => setTruckNo(e.target.value)}
                placeholder="e.g. TN 67 BZ 4812"
                className="w-full h-9 px-2.5 border border-slate-300 rounded-lg font-mono-num"
              />
              <datalist id="delivery-truck-suggestions">
                {trucks.map((t) => (
                  <option key={t} value={t} />
                ))}
              </datalist>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Bags</label>
              <input
                type="number"
                min="0"
                step="1"
                value={bagCount}
                disabled={isReadOnly}
                onChange={(e) => setBagCount(e.target.value)}
                placeholder="600"
                className="w-full h-9 px-2.5 border border-slate-300 rounded-lg font-mono-num"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Weight (MT)</label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={netWeight}
                disabled={isReadOnly}
                onChange={(e) => setNetWeight(e.target.value)}
                placeholder="30.00"
                className="w-full h-9 px-2.5 border border-slate-300 rounded-lg font-mono-num font-semibold"
              />
            </div>
          </div>

          {/* Optional Sales Link & Notes collapsed cleanly */}
          <div>
            <button
              type="button"
              onClick={() => setShowBilling((v) => !v)}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 hover:text-[#0F2744]"
            >
              {showBilling ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
              <span>Optional details (Sales Company, Rate Rs., Note)</span>
            </button>
            {showBilling && (
              <div className="mt-2.5 pt-2.5 border-t border-slate-100 space-y-2.5">
                {canSeeFinancial && (
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">Sales Company</label>
                      <select
                        value={salesCompany}
                        disabled={isReadOnly}
                        onChange={(e) => setSalesCompany(e.target.value as StockCompanyName | '')}
                        className="w-full h-8 px-2 border border-slate-300 rounded-lg bg-white"
                      >
                        <option value="">Decide in Sales &amp; Approvals</option>
                        <option value="SRS">SRS</option>
                        <option value="Shadiram">Shadiram</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">Rate / MT (Rs.)</label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={rate}
                        disabled={isReadOnly}
                        onChange={(e) => setRate(e.target.value)}
                        placeholder="e.g. 35,400"
                        className="w-full h-8 px-2 border border-slate-300 rounded-lg font-mono-num"
                      />
                    </div>
                  </div>
                )}
                {estVal > 0 && (
                  <div className="text-[11px] font-semibold text-teal-800">
                    Total Sales Amount: {fmtINRFull(estVal)} (auto-saved to Sales &amp; Approvals)
                  </div>
                )}
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Note</label>
                  <input
                    type="text"
                    value={notes}
                    disabled={isReadOnly}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Optional note"
                    className="w-full h-8 px-2 border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
            )}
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
