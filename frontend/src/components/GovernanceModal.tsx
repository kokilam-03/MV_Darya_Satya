import React, { useEffect, useState } from 'react';
import { GitCompare, History, Save, SlidersHorizontal, X } from 'lucide-react';
import { compareImports, fetchAuditLog, updateGovernance } from '../api/client';
import type { GovernanceSettings, ImportVersion } from '../types/dashboard';
import { fmtNum, fmtTimestamp } from './Formatters';

interface GovernanceModalProps {
  open: boolean;
  initialTab?: 'thresholds' | 'compare' | 'audit';
  governance: GovernanceSettings;
  versions: ImportVersion[];
  currentRole: string;
  onClose: () => void;
  onSaved: () => void;
}

export const GovernanceModal: React.FC<GovernanceModalProps> = ({
  open,
  initialTab = 'thresholds',
  governance,
  versions,
  currentRole,
  onClose,
  onSaved,
}) => {
  const [tab, setTab] = useState<'thresholds' | 'compare' | 'audit'>(initialTab);
  const [form, setForm] = useState<GovernanceSettings>(governance);
  const [saving, setSaving] = useState(false);

  const [verA, setVerA] = useState<string>(versions[0]?.file_id || '');
  const [verB, setVerB] = useState<string>(versions[1]?.file_id || versions[0]?.file_id || '');
  const [cmpResult, setCmpResult] = useState<Awaited<ReturnType<typeof compareImports>> | null>(null);

  const [auditRows, setAuditRows] = useState<Awaited<ReturnType<typeof fetchAuditLog>>>([]);

  useEffect(() => {
    setForm(governance);
  }, [governance]);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    if (open && tab === 'audit') {
      fetchAuditLog().then(setAuditRows).catch(() => {});
    }
  }, [open, tab]);

  if (!open) return null;

  const isAdmin = currentRole === 'Administrator';

  const handleSave = async () => {
    setSaving(true);
    try {
      await updateGovernance({ ...form, updated_by: currentRole });
      onSaved();
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleCompare = async () => {
    if (!verA || !verB) return;
    const res = await compareImports(verA, verB);
    setCmpResult(res);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-[1px]">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden">
        <div className="px-6 py-4 bg-[#0F2744] text-white flex items-center justify-between">
          <div>
            <h2 className="text-sm font-bold">Governance, Business Rules &amp; Audit Console</h2>
            <p className="text-[11px] text-slate-300">
              Section 12 Insight Thresholds • Section 18 Sign-Off Decisions • Version Compare • Immutable Audit Trail
            </p>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-300">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-6 pt-3 bg-slate-50 border-b border-slate-200 flex gap-2 text-xs">
          <button
            type="button"
            onClick={() => setTab('thresholds')}
            className={`px-3 py-2 font-semibold border-b-2 inline-flex items-center gap-1.5 ${
              tab === 'thresholds' ? 'border-teal-600 text-teal-700' : 'border-transparent text-slate-500'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" /> Rules &amp; Decisions
          </button>
          <button
            type="button"
            onClick={() => setTab('compare')}
            className={`px-3 py-2 font-semibold border-b-2 inline-flex items-center gap-1.5 ${
              tab === 'compare' ? 'border-teal-600 text-teal-700' : 'border-transparent text-slate-500'
            }`}
          >
            <GitCompare className="w-3.5 h-3.5" /> Compare Import Versions
          </button>
          <button
            type="button"
            onClick={() => setTab('audit')}
            className={`px-3 py-2 font-semibold border-b-2 inline-flex items-center gap-1.5 ${
              tab === 'audit' ? 'border-teal-600 text-teal-700' : 'border-transparent text-slate-500'
            }`}
          >
            <History className="w-3.5 h-3.5" /> Audit Log
          </button>
        </div>

        <div className="p-6 overflow-y-auto flex-1 text-xs space-y-4">
          {tab === 'thresholds' && (
            <>
              {!isAdmin && (
                <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-900">
                  Read-only mode for role <strong>{currentRole}</strong>. Switch role to <strong>Administrator</strong> to persist changes.
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-3 rounded-lg border border-slate-200">
                  <label className="block font-semibold text-slate-700 mb-1">Canonical Delivery Source</label>
                  <select
                    disabled={!isAdmin}
                    value={form.canonical_source}
                    onChange={(e) => setForm({ ...form, canonical_source: e.target.value as GovernanceSettings['canonical_source'] })}
                    className="w-full h-8 px-2 border border-slate-300 rounded"
                  >
                    <option value="warehouse_tabs">Warehouse Tabs (828 rows / Native WH)</option>
                    <option value="overall">Overall Sheet (827 rows / Master)</option>
                  </select>
                </div>
                <div className="p-3 rounded-lg border border-slate-200">
                  <label className="block font-semibold text-slate-700 mb-1">Date Merge Resolution Rule</label>
                  <select
                    disabled={!isAdmin}
                    value={form.date_mode}
                    onChange={(e) => setForm({ ...form, date_mode: e.target.value as GovernanceSettings['date_mode'] })}
                    className="w-full h-8 px-2 border border-slate-300 rounded"
                  >
                    <option value="strict_raw">Strict Raw Cells (Flag merged blanks)</option>
                    <option value="approved_merge">Approved Excel Unmerge Rule</option>
                  </select>
                </div>
              </div>

              <label className="flex items-start gap-2.5 p-3.5 rounded-lg border border-slate-200 bg-slate-50 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!isAdmin}
                  checked={form.net_weight_unit_confirmed}
                  onChange={(e) => setForm({ ...form, net_weight_unit_confirmed: e.target.checked })}
                  className="mt-0.5 rounded border-slate-300 text-teal-600"
                />
                <div>
                  <div className="font-bold text-slate-800">Business Owner Sign-off: Delivery NET WEIGHT = MT</div>
                  <div className="text-[11px] text-slate-500">
                    Section 18 Decision #1: Confirm numeric NET WEIGHT unit in delivery sheets before displaying permanently as MT.
                  </div>
                </div>
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">Arrival Variance Threshold (MT)</label>
                  <input
                    type="number"
                    step="0.5"
                    disabled={!isAdmin}
                    value={form.arrival_variance_mt_threshold}
                    onChange={(e) => setForm({ ...form, arrival_variance_mt_threshold: Number(e.target.value) })}
                    className="w-full h-8 px-2 border border-slate-300 rounded font-mono-num"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">Arrival Variance (%)</label>
                  <input
                    type="number"
                    step="0.05"
                    disabled={!isAdmin}
                    value={form.arrival_variance_pct_threshold}
                    onChange={(e) => setForm({ ...form, arrival_variance_pct_threshold: Number(e.target.value) })}
                    className="w-full h-8 px-2 border border-slate-300 rounded font-mono-num"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">BL Variance Threshold (MT)</label>
                  <input
                    type="number"
                    step="5"
                    disabled={!isAdmin}
                    value={form.bl_variance_mt_threshold}
                    onChange={(e) => setForm({ ...form, bl_variance_mt_threshold: Number(e.target.value) })}
                    className="w-full h-8 px-2 border border-slate-300 rounded font-mono-num"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">Top-N Customer Concentration</label>
                  <input
                    type="number"
                    disabled={!isAdmin}
                    value={form.customer_concentration_top_n}
                    onChange={(e) => setForm({ ...form, customer_concentration_top_n: Number(e.target.value) })}
                    className="w-full h-8 px-2 border border-slate-300 rounded font-mono-num"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">Concentration Trigger (%)</label>
                  <input
                    type="number"
                    step="1"
                    disabled={!isAdmin}
                    value={form.customer_concentration_pct}
                    onChange={(e) => setForm({ ...form, customer_concentration_pct: Number(e.target.value) })}
                    className="w-full h-8 px-2 border border-slate-300 rounded font-mono-num"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">High-Volume Truck Trips</label>
                  <input
                    type="number"
                    disabled={!isAdmin}
                    value={form.high_volume_truck_min_trips}
                    onChange={(e) => setForm({ ...form, high_volume_truck_min_trips: Number(e.target.value) })}
                    className="w-full h-8 px-2 border border-slate-300 rounded font-mono-num"
                  />
                </div>
              </div>

              {isAdmin && (
                <div className="pt-2 flex justify-end">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={handleSave}
                    className="px-4 py-2 rounded-lg bg-teal-600 text-white font-semibold hover:bg-teal-700 inline-flex items-center gap-1.5"
                  >
                    <Save className="w-3.5 h-3.5" />
                    {saving ? 'Saving...' : 'Save & Log Governance Settings'}
                  </button>
                </div>
              )}
            </>
          )}

          {tab === 'compare' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-end gap-3">
                <div className="flex-1 min-w-[200px]">
                  <label className="block font-semibold text-slate-600 mb-1">Version A (Baseline)</label>
                  <select
                    value={verA}
                    onChange={(e) => setVerA(e.target.value)}
                    className="w-full h-8 px-2 border border-slate-300 rounded"
                  >
                    {versions.map((v) => (
                      <option key={v.file_id} value={v.file_id}>
                        v{v.version_no} — {v.filename} ({fmtTimestamp(v.upload_time)})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex-1 min-w-[200px]">
                  <label className="block font-semibold text-slate-600 mb-1">Version B (Comparison)</label>
                  <select
                    value={verB}
                    onChange={(e) => setVerB(e.target.value)}
                    className="w-full h-8 px-2 border border-slate-300 rounded"
                  >
                    {versions.map((v) => (
                      <option key={v.file_id} value={v.file_id}>
                        v{v.version_no} — {v.filename} ({fmtTimestamp(v.upload_time)})
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  type="button"
                  onClick={handleCompare}
                  className="h-8 px-4 rounded-lg bg-[#0F2744] text-white font-semibold hover:bg-[#16365c]"
                >
                  Compare
                </button>
              </div>

              {cmpResult && (
                <div className="border border-slate-200 rounded-xl overflow-hidden">
                  <table className="w-full text-left border-collapse">
                    <thead className="bg-slate-100 text-slate-700">
                      <tr>
                        <th className="px-3 py-2">Metric</th>
                        <th className="px-3 py-2 text-right">v{cmpResult.version_a.version_no}</th>
                        <th className="px-3 py-2 text-right">v{cmpResult.version_b.version_no}</th>
                        <th className="px-3 py-2 text-right">Delta (B - A)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 font-mono-num">
                      {Object.keys(cmpResult.version_a.metrics).map((k) => (
                        <tr key={k}>
                          <td className="px-3 py-2 font-sans font-medium text-slate-700">{k}</td>
                          <td className="px-3 py-2 text-right">{fmtNum(cmpResult.version_a.metrics[k], 2)}</td>
                          <td className="px-3 py-2 text-right">{fmtNum(cmpResult.version_b.metrics[k], 2)}</td>
                          <td className="px-3 py-2 text-right font-semibold">
                            {fmtNum(cmpResult.deltas_b_minus_a[k], 2)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {tab === 'audit' && (
            <div className="border border-slate-200 rounded-xl overflow-hidden divide-y divide-slate-100">
              {auditRows.length === 0 ? (
                <div className="p-6 text-center text-slate-400">No audit events recorded yet.</div>
              ) : (
                auditRows.map((a) => (
                  <div key={a.log_id} className="p-3 flex flex-col gap-1">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-[#0F2744]">{a.action}</span>
                      <span className="font-mono-num text-[11px] text-slate-400">{fmtTimestamp(a.event_time)}</span>
                    </div>
                    <div className="text-[11px] text-slate-500">Actor: {a.actor}</div>
                    <pre className="text-[10px] bg-slate-50 p-2 rounded border border-slate-200 overflow-x-auto">
                      {JSON.stringify(a.details, null, 2)}
                    </pre>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
