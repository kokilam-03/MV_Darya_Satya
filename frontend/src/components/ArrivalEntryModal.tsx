import React, { useEffect, useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronRight, Loader2, RotateCcw, Save, X } from 'lucide-react';
import { createArrivalEntry, deleteOrRevertArrival, updateArrivalEntry } from '../api/client';
import type { ArrivalRow, CanonicalWarehouseId, UserRole } from '../types/dashboard';

interface Props {
  open: boolean;
  row: ArrivalRow | null;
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

export const ArrivalEntryModal: React.FC<Props> = ({
  open,
  row,
  fileId,
  role,
  onClose,
  onSaved,
}) => {
  const [warehouseId, setWarehouseId] = useState<CanonicalWarehouseId>('NEW SRS 3');
  const [periodRaw, setPeriodRaw] = useState('');
  const [godownQty, setGodownQty] = useState('');
  const [surveyorQty, setSurveyorQty] = useState('');
  const [blQty, setBlQty] = useState('');
  const [notes, setNotes] = useState('');
  const [showOptional, setShowOptional] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setShowOptional(false);
    if (row) {
      const w = (['NEW SRS 3', 'NEW SRS 1A', 'OLD SRS 1A'].includes(row.warehouse_id)
        ? row.warehouse_id
        : 'NEW SRS 3') as CanonicalWarehouseId;
      setWarehouseId(w);
      setPeriodRaw(row.period_raw || '');
      setGodownQty(row.godown_qty != null ? String(row.godown_qty) : '');
      setSurveyorQty(row.surveyor_qty != null ? String(row.surveyor_qty) : '');
      setBlQty(row.bl_qty != null ? String(row.bl_qty) : '');
      setNotes(row.notes || '');
    } else {
      setWarehouseId('NEW SRS 3');
      setPeriodRaw('18-12-2026');
      setGodownQty('');
      setSurveyorQty('');
      setBlQty('');
      setNotes('');
    }
  }, [open, row]);

  if (!open) return null;

  const isReadOnly = role === 'Management';
  const canPublish = role === 'Administrator' || role === 'Accounts / Stock';
  const isOverride = Boolean(row?.raw_snapshot_json);
  const isManual = row?.entry_source === 'MANUAL_DASHBOARD';

  const gNum = godownQty.trim() !== '' ? Number(godownQty) : null;
  const sNum = surveyorQty.trim() !== '' ? Number(surveyorQty) : gNum;
  const bNum = blQty.trim() !== '' ? Number(blQty) : null;
  const godownVsSurveyor =
    gNum !== null && sNum !== null && !Number.isNaN(gNum) && !Number.isNaN(sNum)
      ? gNum - sNum
      : null;
  const godownVsBl =
    gNum !== null && bNum !== null && !Number.isNaN(gNum) && !Number.isNaN(bNum) && bNum > 0
      ? gNum - bNum
      : null;

  const setTodayPeriod = () => {
    const now = new Date();
    const dd = String(now.getDate()).padStart(2, '0');
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const yyyy = now.getFullYear();
    setPeriodRaw(`${dd}-${mm}-${yyyy}`);
  };

  const handleSave = async () => {
    if (!periodRaw.trim() || !(Number(godownQty) >= 0) || godownQty.trim() === '') {
      setError('Enter Date / Period and Godown Received (MT).');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const payload = {
        file_id: fileId,
        warehouse_id: warehouseId,
        period_raw: periodRaw.trim(),
        godown_qty: Number(godownQty),
        surveyor_qty: surveyorQty.trim() !== '' ? Number(surveyorQty) : null,
        bl_qty: blQty.trim() !== '' ? Number(blQty) : null,
        notes: notes.trim() || null,
        save_as_draft: !canPublish,
        actor: role,
        actor_role: role,
      };
      if (row) {
        await updateArrivalEntry(row.arrival_id, payload);
      } else {
        await createArrivalEntry(payload);
      }
      onSaved();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save arrival entry.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteOrRevert = async () => {
    if (!row) return;
    setSaving(true);
    setError(null);
    try {
      await deleteOrRevertArrival(row.arrival_id, role, role);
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
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-md overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <h3 className="text-sm font-bold text-[#0F2744]">
            {row ? 'Edit Cargo Arrival' : 'Add Cargo Arrival'}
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

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Warehouse</label>
              <select
                value={warehouseId}
                onChange={(e) => setWarehouseId(e.target.value as CanonicalWarehouseId)}
                disabled={isReadOnly}
                className="w-full h-9 px-2.5 border border-slate-300 rounded-lg bg-white"
              >
                {WAREHOUSES.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="font-semibold text-slate-700">Date / Period</label>
                {!isReadOnly && (
                  <button
                    type="button"
                    onClick={setTodayPeriod}
                    className="text-[11px] font-semibold text-teal-700 hover:underline"
                  >
                    Today
                  </button>
                )}
              </div>
              <input
                type="text"
                value={periodRaw}
                onChange={(e) => setPeriodRaw(e.target.value)}
                disabled={isReadOnly}
                placeholder="e.g. 05-07-2025 to 11-07-2025"
                className="w-full h-9 px-2.5 border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Godown Received (MT)</label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={godownQty}
                onChange={(e) => setGodownQty(e.target.value)}
                disabled={isReadOnly}
                placeholder="0.00"
                className="w-full h-9 px-2.5 border border-slate-300 rounded-lg font-mono-num font-semibold"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Surveyor Weight (MT)</label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={surveyorQty}
                onChange={(e) => setSurveyorQty(e.target.value)}
                disabled={isReadOnly}
                placeholder="Same as received"
                className="w-full h-9 px-2.5 border border-slate-300 rounded-lg font-mono-num"
              />
            </div>
          </div>

          {(godownVsSurveyor !== null || godownVsBl !== null) && (
            <div className="rounded-xl bg-teal-50/70 border border-teal-200 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-teal-900">
              {godownVsSurveyor !== null && (
                <span>
                  Godown − Surveyor:{' '}
                  <strong className="font-mono-num">
                    {godownVsSurveyor >= 0 ? '+' : ''}
                    {godownVsSurveyor.toFixed(2)} MT
                  </strong>
                  {sNum && sNum > 0
                    ? ` (${godownVsSurveyor >= 0 ? '+' : ''}${((godownVsSurveyor / sNum) * 100).toFixed(2)}%)`
                    : ''}
                </span>
              )}
              {godownVsBl !== null && (
                <span>
                  vs BL Target:{' '}
                  <strong className="font-mono-num">
                    {godownVsBl >= 0 ? '+' : ''}
                    {godownVsBl.toFixed(2)} MT
                  </strong>
                </span>
              )}
            </div>
          )}

          <div>
            <button
              type="button"
              onClick={() => setShowOptional((v) => !v)}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 hover:text-[#0F2744]"
            >
              {showOptional ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
              <span>Optional details (BL Target MT, Vessel / Cargo Note)</span>
            </button>
            {showOptional && (
              <div className="mt-2.5 pt-2.5 border-t border-slate-100 grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">BL Weight (MT)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={blQty}
                    onChange={(e) => setBlQty(e.target.value)}
                    disabled={isReadOnly}
                    placeholder="Optional"
                    className="w-full h-8 px-2 border border-slate-300 rounded-lg font-mono-num"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Vessel / Cargo Note</label>
                  <input
                    type="text"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    disabled={isReadOnly}
                    placeholder="e.g. MV Darya Satya"
                    className="w-full h-8 px-2 border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
            )}
          </div>

          <div className="text-[11px] text-slate-400">
            Saves safely in dashboard database • Original Excel stays untouched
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
