import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Plus, Trash2, X } from 'lucide-react';
import { editSalesDispatch } from '../api/client';
import type {
  CandidateMatch,
  SalesDispatchReviewRow,
  StockCompanyName,
  WarehouseDisplayName,
} from '../types/dashboard';
import { fmtINRFull, fmtNum } from './Formatters';

interface EditableLine {
  stock_company: StockCompanyName;
  warehouse_name: WarehouseDisplayName;
  allocated_qty: string;
  rate: string;
  stock_movement_id?: string | null;
  voucher_no?: string | null;
  voucher_type?: string | null;
}

interface Props {
  row: SalesDispatchReviewRow | null;
  actor: string;
  onClose: () => void;
  onSaved: () => void;
}

export const AllocationEditModal: React.FC<Props> = ({ row, actor, onClose, onSaved }) => {
  const [lines, setLines] = useState<EditableLine[]>([]);
  const [notes, setNotes] = useState<string>('');
  const [saving, setSaving] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!row) return;
    setError(null);
    setNotes(row.review_notes || '');
    if (row.allocations.length > 0) {
      setLines(
        row.allocations.map((a) => ({
          stock_company: (a.stock_company as StockCompanyName) || 'SRS',
          warehouse_name: (a.warehouse_name as WarehouseDisplayName) || row.matched_warehouse || 'New SRS - 3',
          allocated_qty: String(a.allocated_qty),
          rate: a.rate !== null && a.rate !== undefined ? String(a.rate) : '',
          stock_movement_id: a.stock_movement_id,
          voucher_no: a.voucher_no,
          voucher_type: a.voucher_type,
        }))
      );
    } else {
      setLines([
        {
          stock_company: row.candidates[0]?.stock_company || 'SRS',
          warehouse_name: row.matched_warehouse || 'New SRS - 3',
          allocated_qty: String(row.total_quantity),
          rate: row.candidates[0]?.rate ? String(row.candidates[0].rate) : '',
          stock_movement_id: row.candidates[0]?.stock_movement_id || null,
          voucher_no: row.candidates[0]?.voucher_no || null,
          voucher_type: row.candidates[0]?.voucher_type || null,
        },
      ]);
    }
  }, [row]);

  if (!row) return null;

  const totalAllocated = lines.reduce((sum, ln) => sum + (parseFloat(ln.allocated_qty) || 0), 0);
  const qtyDiff = totalAllocated - row.total_quantity;
  const qtyMatches = Math.abs(qtyDiff) <= 0.01;
  const allHaveRate = lines.every((ln) => ln.rate.trim() !== '' && !Number.isNaN(Number(ln.rate)));
  const totalValue = lines.reduce((sum, ln) => {
    const q = parseFloat(ln.allocated_qty) || 0;
    const r = parseFloat(ln.rate);
    return Number.isNaN(r) ? sum : sum + q * r;
  }, 0);

  const applyCandidate = (cand: CandidateMatch) => {
    setLines([
      {
        stock_company: cand.stock_company,
        warehouse_name: cand.suggested_warehouse || row.matched_warehouse || 'New SRS - 3',
        allocated_qty: String(row.total_quantity),
        rate: cand.rate !== null ? String(cand.rate) : '',
        stock_movement_id: cand.stock_movement_id,
        voucher_no: cand.voucher_no,
        voucher_type: cand.voucher_type,
      },
    ]);
  };

  const addSplitLine = () => {
    const remaining = Math.max(0, Number((row.total_quantity - totalAllocated).toFixed(3)));
    setLines((prev) => [
      ...prev,
      {
        stock_company: prev[0]?.stock_company || 'SRS',
        warehouse_name: 'New SRS - 1A',
        allocated_qty: remaining > 0 ? String(remaining) : '',
        rate: prev[0]?.rate || '',
        stock_movement_id: null,
        voucher_no: null,
        voucher_type: 'Manual Split',
      },
    ]);
  };

  const handleSave = async (approveNow: boolean) => {
    setError(null);
    if (!qtyMatches) {
      setError(`Total allocated quantity (${totalAllocated.toFixed(3)} MT) must equal delivery quantity (${row.total_quantity.toFixed(3)} MT).`);
      return;
    }
    if (approveNow && !allHaveRate) {
      setError('Please enter a Rate for every line before approving, or click "Save Without Approving".');
      return;
    }
    setSaving(true);
    try {
      await editSalesDispatch(row.review_id, {
        lines: lines.map((ln) => ({
          stock_company: ln.stock_company,
          warehouse_name: ln.warehouse_name,
          allocated_qty: parseFloat(ln.allocated_qty),
          rate: ln.rate.trim() === '' ? null : parseFloat(ln.rate),
          stock_movement_id: ln.stock_movement_id || null,
          voucher_no: ln.voucher_no || null,
          voucher_type: ln.voucher_type || null,
        })),
        approve_now: approveNow,
        actor,
        notes: notes || undefined,
      });
      onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save allocation.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-[1px]">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 bg-[#0F2744] text-white flex items-center justify-between">
          <div>
            <h2 className="text-sm font-bold">
              Review &amp; Edit Delivery Allocation — S.NO. {row.serial_no ?? '—'} (Row {row.overall_source_row})
            </h2>
            <p className="text-[11px] text-slate-300">
              Assign or split stock across SRS / Shadiram and the three warehouses. Saved in dashboard database only (Excel file untouched).
            </p>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-300">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto flex-1 space-y-4 text-xs">
          {/* Delivery Summary */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 border border-slate-200 rounded-xl p-3.5">
            <div>
              <div className="text-[10px] uppercase text-slate-400 font-semibold">Customer</div>
              <div className="font-bold text-[#0F2744] mt-0.5">{row.customer_name}</div>
            </div>
            <div>
              <div className="text-[10px] uppercase text-slate-400 font-semibold">Date</div>
              <div className="font-mono-num font-semibold mt-0.5">
                {row.date || <span className="text-amber-700">{row.raw_date_display} (Needs Check)</span>}
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase text-slate-400 font-semibold">Truck No.</div>
              <div className="font-mono-num font-semibold mt-0.5">{row.truck_no}</div>
            </div>
            <div>
              <div className="text-[10px] uppercase text-slate-400 font-semibold">Delivery Total Qty</div>
              <div className="font-mono-num font-bold text-teal-700 mt-0.5">{fmtNum(row.total_quantity, 3)} MT</div>
            </div>
          </div>

          {/* Matching Explanation */}
          <div className="px-3.5 py-2.5 rounded-lg bg-sky-50 border border-sky-200 text-sky-900">
            <strong>Auto-Match Note:</strong> {row.match_explanation}
          </div>

          {/* Candidate Stock Matches Picker */}
          {row.candidates.length > 0 && (
            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-4 py-2 bg-slate-100 font-bold text-[#0F2744]">
                Candidate Stock Entries Found ({row.candidates.length}) — Click &ldquo;Use This Match&rdquo; to fill details
              </div>
              <div className="divide-y divide-slate-100 max-h-44 overflow-y-auto">
                {row.candidates.map((c) => (
                  <div key={c.stock_movement_id} className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 hover:bg-slate-50">
                    <div>
                      <span className="font-bold text-[#0F2744]">{c.stock_company}</span>
                      <span className="mx-1.5 text-slate-300">•</span>
                      <span className="font-mono-num font-semibold">{c.voucher_no || c.voucher_type}</span>
                      <span className="mx-1.5 text-slate-300">•</span>
                      <span>{c.particulars}</span>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        Date: {c.movement_date} | Outward Qty: {fmtNum(c.outward_qty, 3)} MT | Outward Value:{' '}
                        {c.outward_value !== null ? fmtINRFull(c.outward_value) : 'Not Available'} | Rate:{' '}
                        <strong>{c.rate !== null ? `₹${fmtNum(c.rate, 2)}/MT` : 'Pending'}</strong>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => applyCandidate(c)}
                      className="px-3 py-1.5 rounded-lg bg-teal-600 text-white font-semibold hover:bg-teal-700 shrink-0"
                    >
                      Use This Match
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Split Allocation Lines Editor */}
          <div className="border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-2.5 bg-slate-100 flex items-center justify-between">
              <span className="font-bold text-[#0F2744]">Allocation Breakdown (Supports Split Deliveries)</span>
              <button
                type="button"
                onClick={addSplitLine}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#0F2744] text-white font-semibold hover:bg-[#16365c]"
              >
                <Plus className="w-3.5 h-3.5" /> Add Split Line
              </button>
            </div>

            <div className="p-3 space-y-2.5">
              {lines.map((ln, idx) => {
                const q = parseFloat(ln.allocated_qty) || 0;
                const r = parseFloat(ln.rate);
                const val = !Number.isNaN(r) ? q * r : null;
                return (
                  <div key={idx} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end bg-slate-50/70 p-2.5 rounded-lg border border-slate-200">
                    <div className="sm:col-span-2">
                      <label className="block text-[10px] font-semibold uppercase text-slate-500 mb-1">Stock Company</label>
                      <select
                        value={ln.stock_company}
                        onChange={(e) => {
                          const valStr = e.target.value as StockCompanyName;
                          setLines((prev) => prev.map((x, i) => (i === idx ? { ...x, stock_company: valStr } : x)));
                        }}
                        className="w-full h-8 px-2 border border-slate-300 rounded bg-white"
                      >
                        <option value="SRS">SRS</option>
                        <option value="Shadiram">Shadiram</option>
                      </select>
                    </div>

                    <div className="sm:col-span-3">
                      <label className="block text-[10px] font-semibold uppercase text-slate-500 mb-1">Warehouse</label>
                      <select
                        value={ln.warehouse_name}
                        onChange={(e) => {
                          const valStr = e.target.value as WarehouseDisplayName;
                          setLines((prev) => prev.map((x, i) => (i === idx ? { ...x, warehouse_name: valStr } : x)));
                        }}
                        className="w-full h-8 px-2 border border-slate-300 rounded bg-white"
                      >
                        <option value="New SRS - 3">New SRS - 3</option>
                        <option value="New SRS - 1A">New SRS - 1A</option>
                        <option value="Old SRS - 1A">Old SRS - 1A</option>
                      </select>
                    </div>

                    <div className="sm:col-span-2">
                      <label className="block text-[10px] font-semibold uppercase text-slate-500 mb-1">Quantity (MT)</label>
                      <input
                        type="number"
                        step="0.001"
                        value={ln.allocated_qty}
                        onChange={(e) => {
                          const v = e.target.value;
                          setLines((prev) => prev.map((x, i) => (i === idx ? { ...x, allocated_qty: v } : x)));
                        }}
                        className="w-full h-8 px-2 border border-slate-300 rounded bg-white font-mono-num"
                      />
                    </div>

                    <div className="sm:col-span-2">
                      <label className="block text-[10px] font-semibold uppercase text-slate-500 mb-1">Rate (₹/MT)</label>
                      <input
                        type="number"
                        step="0.01"
                        placeholder="Pending"
                        value={ln.rate}
                        onChange={(e) => {
                          const v = e.target.value;
                          setLines((prev) => prev.map((x, i) => (i === idx ? { ...x, rate: v } : x)));
                        }}
                        className="w-full h-8 px-2 border border-slate-300 rounded bg-white font-mono-num"
                      />
                    </div>

                    <div className="sm:col-span-2">
                      <label className="block text-[10px] font-semibold uppercase text-slate-500 mb-1">Calculated Value</label>
                      <div className="h-8 px-2 flex items-center font-mono-num font-bold text-[#0F2744] bg-white border border-slate-200 rounded">
                        {val !== null ? fmtINRFull(val) : 'Pending'}
                      </div>
                    </div>

                    <div className="sm:col-span-1 flex justify-end">
                      <button
                        type="button"
                        disabled={lines.length <= 1}
                        onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                        title="Remove line"
                        className="h-8 px-2 rounded border border-rose-200 text-rose-600 hover:bg-rose-50 disabled:opacity-30"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}

              {/* Running Totals */}
              <div className="pt-2 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 px-1">
                <div className="flex items-center gap-2">
                  {qtyMatches ? (
                    <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                      <CheckCircle2 className="w-4 h-4" />
                      Allocated Total: {fmtNum(totalAllocated, 3)} MT (Matches delivery {fmtNum(row.total_quantity, 3)} MT)
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-amber-800 font-semibold">
                      <AlertTriangle className="w-4 h-4" />
                      Allocated Total: {fmtNum(totalAllocated, 3)} MT (Difference: {qtyDiff > 0 ? '+' : ''}{fmtNum(qtyDiff, 3)} MT)
                    </span>
                  )}
                </div>
                <div className="font-mono-num font-bold text-sm text-[#0F2744]">
                  Total Value: {allHaveRate ? fmtINRFull(totalValue) : 'Pending Rate'}
                </div>
              </div>
            </div>
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">Approval / Review Notes (Optional)</label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g., Confirmed against Tally voucher or split warehouse slip"
              className="w-full h-8 px-3 border border-slate-300 rounded-lg"
            />
          </div>

          {error && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 text-xs">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg border border-slate-300 bg-white font-medium hover:bg-slate-100"
          >
            Cancel
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={() => handleSave(false)}
              className="px-4 py-1.5 rounded-lg border border-slate-300 bg-white font-semibold text-slate-700 hover:bg-slate-100"
            >
              Save as Pending
            </button>
            <button
              type="button"
              disabled={saving || !qtyMatches || !allHaveRate}
              onClick={() => handleSave(true)}
              className="px-4 py-1.5 rounded-lg bg-emerald-600 text-white font-semibold hover:bg-emerald-700 disabled:opacity-40"
            >
              {saving ? 'Saving...' : 'Save & Approve'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
