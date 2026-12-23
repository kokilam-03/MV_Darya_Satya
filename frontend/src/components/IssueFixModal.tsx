import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Loader2, X } from 'lucide-react';
import { resolveIssue } from '../api/client';
import type { CanonicalWarehouseId, UserRole, ValidationIssue } from '../types/dashboard';

interface Props {
  open: boolean;
  issue: ValidationIssue | null;
  role: UserRole;
  onClose: () => void;
  onResolved: () => void;
}

export const IssueFixModal: React.FC<Props> = ({ open, issue, role, onClose, onResolved }) => {
  const [correctedDate, setCorrectedDate] = useState('');
  const [correctedParticulars, setCorrectedParticulars] = useState('');
  const [correctedWh, setCorrectedWh] = useState<CanonicalWarehouseId | ''>('');
  const [applyCrossSheet, setApplyCrossSheet] = useState(true);
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !issue) return;
    setError(null);
    setCorrectedDate('');
    setCorrectedParticulars('');
    setCorrectedWh('');
    setApplyCrossSheet(true);
    setNotes('');
  }, [open, issue]);

  if (!open || !issue) return null;

  const isDateIssue =
    issue.category === 'INVALID_DATE' ||
    issue.category === 'MISSING_DATE' ||
    issue.field_name.toUpperCase().includes('DATE');
  const isStockIssue =
    issue.source_sheet.includes('stock') ||
    issue.field_name.toUpperCase().includes('PARTICULAR');
  const canResolve = role === 'Administrator' || role === 'Accounts / Stock';

  const handleSave = async () => {
    if (!canResolve) {
      setError('Only Administrator or Accounts / Stock roles can resolve or override flagged Excel issues.');
      return;
    }
    if (isDateIssue && !correctedDate && !notes.trim()) {
      setError('Enter the corrected YYYY-MM-DD date (or provide a review note).');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await resolveIssue(issue.issue_id, {
        corrected_date: correctedDate || null,
        corrected_particulars: correctedParticulars.trim() || null,
        corrected_warehouse: correctedWh || null,
        apply_cross_sheet: applyCrossSheet,
        notes: notes.trim() || 'Fixed in Issues & Audit',
        actor: role,
        actor_role: role,
      });
      onResolved();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to resolve issue.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[1px]">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-lg overflow-hidden">
        <div className="px-5 py-3.5 bg-[#0F2744] text-white flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold">Fix Issue ({issue.rule_code})</h3>
            <p className="text-[11px] text-slate-300">
              {issue.source_sheet} &bull; Row {issue.source_row} &bull; {issue.category}
            </p>
          </div>
          <button type="button" onClick={onClose} className="p-1 rounded-lg hover:bg-slate-800 text-slate-300">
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

          <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-950 space-y-1">
            <div className="font-semibold">Issue Details</div>
            <div>{issue.message}</div>
            {issue.raw_value && (
              <div className="font-mono-num text-[11px] text-amber-900">
                Raw Excel Value: <strong>{issue.raw_value}</strong>
              </div>
            )}
          </div>

          {!canResolve && (
            <div className="p-2.5 rounded-lg bg-slate-100 border border-slate-300 text-slate-700">
              Switch Role to <strong>Administrator</strong> or <strong>Accounts / Stock</strong> to fix Excel findings.
            </div>
          )}

          {isDateIssue && (
            <div className="space-y-2">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Corrected Date</label>
                <input
                  type="date"
                  value={correctedDate}
                  onChange={(e) => setCorrectedDate(e.target.value)}
                  disabled={!canResolve}
                  className="w-full h-9 px-2.5 border border-slate-300 rounded-lg"
                />
              </div>
              <label className="inline-flex items-center gap-2 text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={applyCrossSheet}
                  onChange={(e) => setApplyCrossSheet(e.target.checked)}
                  className="rounded border-slate-300 text-teal-600"
                />
                <span>Also apply this date fix to the matching row in Overall / Warehouse tab</span>
              </label>
            </div>
          )}

          {isStockIssue && (
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Corrected Particulars / Party Name</label>
              <input
                type="text"
                value={correctedParticulars}
                onChange={(e) => setCorrectedParticulars(e.target.value)}
                disabled={!canResolve}
                placeholder="Enter buyer or ledger particulars"
                className="w-full h-9 px-2.5 border border-slate-300 rounded-lg"
              />
            </div>
          )}

          {!isStockIssue && (
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Override Warehouse (Optional)</label>
              <select
                value={correctedWh}
                onChange={(e) => setCorrectedWh(e.target.value as CanonicalWarehouseId | '')}
                disabled={!canResolve}
                className="w-full h-9 px-2.5 border border-slate-300 rounded-lg bg-white"
              >
                <option value="">Keep current warehouse</option>
                <option value="NEW SRS 3">New SRS - 3</option>
                <option value="NEW SRS 1A">New SRS - 1A</option>
                <option value="OLD SRS 1A">Old SRS - 1A</option>
              </select>
            </div>
          )}

          <div>
            <label className="block font-semibold text-slate-700 mb-1">Audit Note / Reason</label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              disabled={!canResolve}
              placeholder="e.g. Fixed Excel year typo 0205 -> 2025 per dispatch register"
              className="w-full h-9 px-2.5 border border-slate-300 rounded-lg"
            />
          </div>
        </div>

        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2 text-xs">
          <button
            type="button"
            onClick={onClose}
            className="h-8 px-3.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 font-semibold text-slate-700"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!canResolve || saving}
            onClick={handleSave}
            className="h-8 px-4 rounded-lg bg-teal-600 hover:bg-teal-700 disabled:opacity-45 text-white font-semibold inline-flex items-center gap-1.5"
          >
            {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
            Apply Fix &amp; Mark Resolved
          </button>
        </div>
      </div>
    </div>
  );
};
