import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileSpreadsheet,
  Loader2,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import { commitImport, inspectExcelFile, validateImport } from '../api/client';
import type { CanonicalSourceMode, DateResolutionMode } from '../types/dashboard';

interface UploadWizardModalProps {
  open: boolean;
  onClose: () => void;
  onCommitted: () => void;
  currentRole: string;
}

export const UploadWizardModal: React.FC<UploadWizardModalProps> = ({
  open,
  onClose,
  onCommitted,
  currentRole,
}) => {
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [stagingId, setStagingId] = useState<string>('');
  const [inspection, setInspection] = useState<Awaited<ReturnType<typeof inspectExcelFile>>['inspection'] | null>(null);
  const [mappings, setMappings] = useState<Record<string, { header_row: number; mappings: Record<string, string> }>>({});

  const [canonicalSource, setCanonicalSource] = useState<CanonicalSourceMode>('warehouse_tabs');
  const [dateMode, setDateMode] = useState<DateResolutionMode>('strict_raw');
  const [unitConfirmed, setUnitConfirmed] = useState<boolean>(false);
  const [notes, setNotes] = useState<string>('Approved via Upload & Mapping Wizard');

  const [validation, setValidation] = useState<Awaited<ReturnType<typeof validateImport>> | null>(null);

  if (!open) return null;

  const resetWizard = () => {
    setStep(1);
    setError(null);
    setStagingId('');
    setInspection(null);
    setMappings({});
    setValidation(null);
  };

  const handleFileSelect = async (file: File) => {
    setError(null);
    setLoading(true);
    try {
      const res = await inspectExcelFile(file);
      setStagingId(res.staging_id);
      setInspection(res.inspection);
      const initMaps: Record<string, { header_row: number; mappings: Record<string, string> }> = {};
      res.inspection.sheets.forEach((s) => {
        initMaps[s.sheet_name] = {
          header_row: s.header_row,
          mappings: { ...s.proposed_mapping },
        };
      });
      setMappings(initMaps);
      setStep(2);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to inspect workbook.');
    } finally {
      setLoading(false);
    }
  };

  const handleRunValidation = async () => {
    setError(null);
    setLoading(true);
    try {
      const overrideList = Object.entries(mappings).map(([sheet_name, val]) => ({
        sheet_name,
        header_row: val.header_row,
        mappings: val.mappings,
      }));
      const res = await validateImport({
        staging_id: stagingId,
        canonical_source: canonicalSource,
        date_mode: dateMode,
        net_weight_unit_confirmed: unitConfirmed,
        column_mappings: overrideList,
        uploader: currentRole,
      });
      setValidation(res);
      setStep(4);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Validation failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleCommit = async () => {
    setError(null);
    setLoading(true);
    try {
      const overrideList = Object.entries(mappings).map(([sheet_name, val]) => ({
        sheet_name,
        header_row: val.header_row,
        mappings: val.mappings,
      }));
      await commitImport({
        staging_id: stagingId,
        canonical_source: canonicalSource,
        date_mode: dateMode,
        net_weight_unit_confirmed: unitConfirmed,
        column_mappings: overrideList,
        uploader: currentRole,
        notes,
      });
      resetWizard();
      onCommitted();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Commit failed; active dataset preserved.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-[1px]">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 bg-[#0F2744] text-white flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <FileSpreadsheet className="w-5 h-5 text-teal-300" />
            <div>
              <h2 className="text-sm font-bold">Workbook Upload, Mapping &amp; Validation Wizard</h2>
              <p className="text-[11px] text-slate-300">
                Non-destructive staged processing • Never overwrites source file • Atomic commit with rollback
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              resetWizard();
              onClose();
            }}
            className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-300 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Stepper */}
        <div className="px-6 py-3 bg-slate-50 border-b border-slate-200 flex items-center gap-4 text-xs">
          {[
            { id: 1, label: '1. Upload .xlsx' },
            { id: 2, label: '2. Detect Sheets & Map Columns' },
            { id: 3, label: '3. Governance Rules' },
            { id: 4, label: '4. Validation Report & Approve' },
          ].map((s) => (
            <div
              key={s.id}
              className={`flex items-center gap-1.5 font-semibold ${
                step === s.id
                  ? 'text-teal-700'
                  : step > s.id
                  ? 'text-emerald-700'
                  : 'text-slate-400'
              }`}
            >
              <span
                className={`w-5 h-5 rounded-full inline-flex items-center justify-center text-[10px] ${
                  step === s.id
                    ? 'bg-teal-600 text-white'
                    : step > s.id
                    ? 'bg-emerald-600 text-white'
                    : 'bg-slate-200 text-slate-500'
                }`}
              >
                {s.id}
              </span>
              <span className="hidden sm:inline">{s.label}</span>
            </div>
          ))}
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto flex-1 space-y-4 text-xs">
          {error && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {step === 1 && (
            <div className="border-2 border-dashed border-slate-300 rounded-xl p-10 text-center bg-slate-50/70">
              <Upload className="w-10 h-10 text-teal-600 mx-auto mb-3" />
              <h3 className="text-sm font-bold text-[#0F2744] mb-1">Select MV DARYA SATYA Excel Workbook (.xlsx)</h3>
              <p className="text-slate-500 mb-5 max-w-md mx-auto">
                Accepts standard <code>.xlsx</code> up to 25 MB. Macro-enabled files (<code>.xlsm</code>) and embedded scripts are blocked automatically.
              </p>
              <label className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0F2744] text-white font-semibold cursor-pointer hover:bg-[#16365c]">
                {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
                <span>{loading ? 'Inspecting workbook...' : 'Choose .xlsx Workbook'}</span>
                <input
                  type="file"
                  accept=".xlsx"
                  disabled={loading}
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleFileSelect(f);
                  }}
                />
              </label>
            </div>
          )}

          {step === 2 && inspection && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-lg p-3">
                <div>
                  <span className="font-bold text-[#0F2744]">{inspection.filename}</span>
                  <span className="text-slate-500 ml-2">
                    ({(inspection.file_size_bytes / 1024).toFixed(1)} KB • {inspection.sheet_count} worksheets)
                  </span>
                </div>
                {inspection.recognized_all_seven ? (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold">
                    <CheckCircle2 className="w-3.5 h-3.5" /> All 7 Expected Sheets Recognized
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 font-semibold">
                    <AlertTriangle className="w-3.5 h-3.5" /> Missing: {inspection.missing_expected_sheets.join(', ')}
                  </span>
                )}
              </div>

              <div className="space-y-3">
                {inspection.sheets.map((sh) => (
                  <div key={sh.sheet_name} className="border border-slate-200 rounded-xl overflow-hidden">
                    <div className="px-4 py-2.5 bg-slate-100 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-[#0F2744]">{sh.sheet_name}</span>
                        <span className="px-2 py-0.5 rounded bg-white border border-slate-300 text-[10px] font-semibold">
                          {sh.role}
                        </span>
                        <span className="text-slate-500 font-mono-num">
                          {sh.dimensions} • Header Row {sh.header_row} • {sh.merged_range_count} merges
                        </span>
                      </div>
                      {sh.missing_expected_columns.length > 0 && (
                        <span className="text-amber-800 font-semibold">
                          Missing columns: {sh.missing_expected_columns.join(', ')}
                        </span>
                      )}
                    </div>

                    {Object.keys(mappings[sh.sheet_name]?.mappings || {}).length > 0 && (
                      <div className="p-3 bg-white grid grid-cols-2 sm:grid-cols-3 gap-2 border-b border-slate-100">
                        {Object.entries(mappings[sh.sheet_name].mappings).map(([field, colHdr]) => (
                          <div key={field} className="flex flex-col gap-0.5">
                            <label className="text-[10px] uppercase text-slate-400 font-semibold">{field}</label>
                            <select
                              value={colHdr}
                              onChange={(e) => {
                                const val = e.target.value;
                                setMappings((prev) => ({
                                  ...prev,
                                  [sh.sheet_name]: {
                                    ...prev[sh.sheet_name],
                                    mappings: { ...prev[sh.sheet_name].mappings, [field]: val },
                                  },
                                }));
                              }}
                              className="h-7 px-2 border border-slate-300 rounded text-[11px] bg-slate-50"
                            >
                              {sh.detected_headers.map((dh) => (
                                <option key={dh.col_idx} value={dh.raw_header}>
                                  {dh.col_letter}: {dh.raw_header}
                                </option>
                              ))}
                            </select>
                          </div>
                        ))}
                      </div>
                    )}

                    {sh.preview_rows.length > 0 && (
                      <div className="overflow-x-auto max-h-36">
                        <table className="w-full text-[11px] border-collapse">
                          <tbody>
                            {sh.preview_rows.slice(0, 4).map((r, ri) => (
                              <tr key={ri} className="border-t border-slate-100">
                                {r.slice(0, 8).map((cell, ci) => (
                                  <td key={ci} className="px-2.5 py-1 whitespace-nowrap text-slate-600">
                                    {cell === null || cell === undefined ? <span className="text-slate-300">null</span> : String(cell)}
                                  </td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-4">
              <div className="p-4 rounded-xl border border-teal-200 bg-teal-50/50 space-y-3">
                <div className="flex items-center gap-2 font-bold text-[#0F2744]">
                  <ShieldCheck className="w-4 h-4 text-teal-600" />
                  Confirm Business Governance Rules (Section 8.2 &amp; 18)
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="bg-white p-3.5 rounded-lg border border-slate-200">
                    <label className="block font-bold text-slate-800 mb-1">1. Canonical Delivery Dataset</label>
                    <p className="text-[11px] text-slate-500 mb-2">
                      Prevents double-counting Overall and warehouse tabs together.
                    </p>
                    <select
                      value={canonicalSource}
                      onChange={(e) => setCanonicalSource(e.target.value as CanonicalSourceMode)}
                      className="w-full h-8 px-2 border border-slate-300 rounded text-xs"
                    >
                      <option value="warehouse_tabs">Warehouse Tabs Combined (Native WH assignment)</option>
                      <option value="overall">Overall Sheet (Master Register)</option>
                    </select>
                  </div>

                  <div className="bg-white p-3.5 rounded-lg border border-slate-200">
                    <label className="block font-bold text-slate-800 mb-1">2. Merged Date Cell Rule</label>
                    <p className="text-[11px] text-slate-500 mb-2">
                      Excel uses vertical date merges; blank sub-rows are never filled silently without approval.
                    </p>
                    <select
                      value={dateMode}
                      onChange={(e) => setDateMode(e.target.value as DateResolutionMode)}
                      className="w-full h-8 px-2 border border-slate-300 rounded text-xs"
                    >
                      <option value="strict_raw">Strict Raw Cells (Flag merged blanks as undated)</option>
                      <option value="approved_merge">Approved Rule: Propagate Vertically Merged Excel Dates</option>
                    </select>
                  </div>
                </div>

                <label className="flex items-start gap-2.5 bg-white p-3.5 rounded-lg border border-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={unitConfirmed}
                    onChange={(e) => setUnitConfirmed(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300 text-teal-600"
                  />
                  <div>
                    <div className="font-bold text-slate-800">
                      Confirm Delivery NET WEIGHT Unit = Metric Tonnes (MT)
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Leave unchecked if awaiting business-owner sign-off (displays as Unconfirmed Numeric rather than assuming MT).
                    </div>
                  </div>
                </label>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">Audit Approval Note</label>
                  <input
                    type="text"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    className="w-full h-8 px-3 border border-slate-300 rounded bg-white"
                  />
                </div>
              </div>
            </div>
          )}

          {step === 4 && validation && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                  <div className="text-[10px] uppercase text-slate-400 font-semibold">Rows Read</div>
                  <div className="text-xl font-bold font-mono-num text-[#0F2744]">{validation.rows_read}</div>
                </div>
                <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200">
                  <div className="text-[10px] uppercase text-emerald-700 font-semibold">Accepted</div>
                  <div className="text-xl font-bold font-mono-num text-emerald-800">{validation.rows_accepted}</div>
                </div>
                <div className="p-3 rounded-lg bg-amber-50 border border-amber-200">
                  <div className="text-[10px] uppercase text-amber-800 font-semibold">Flagged (Warnings)</div>
                  <div className="text-xl font-bold font-mono-num text-amber-900">{validation.rows_flagged}</div>
                </div>
                <div className="p-3 rounded-lg bg-rose-50 border border-rose-200">
                  <div className="text-[10px] uppercase text-rose-700 font-semibold">Rejected</div>
                  <div className="text-xl font-bold font-mono-num text-rose-800">{validation.rows_rejected}</div>
                </div>
              </div>

              {validation.carry_forward_preview?.has_previous && (
                <div className="p-3.5 rounded-xl border border-teal-200 bg-teal-50/70 text-teal-950 space-y-1">
                  <div className="font-bold">
                    Dashboard Manual Entries Carry-Forward (from v{validation.carry_forward_preview.previous_version_no})
                  </div>
                  <div className="text-[11px] text-teal-900">
                    When committed,{' '}
                    <strong>{validation.carry_forward_preview.carry_arrivals} Arrival</strong>,{' '}
                    <strong>{validation.carry_forward_preview.carry_stock} Stock</strong>, and{' '}
                    <strong>{validation.carry_forward_preview.carry_deliveries} Delivery</strong>{' '}
                    manual entries will automatically carry forward into this workbook version (
                    <strong>{validation.carry_forward_preview.overlaps_in_new_excel}</strong> already present in Excel will not duplicate).
                  </div>
                </div>
              )}

              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-4 py-2.5 bg-slate-100 font-bold text-[#0F2744]">
                  Validation Findings ({validation.issues.length} shown)
                </div>
                <div className="max-h-60 overflow-y-auto divide-y divide-slate-100">
                  {validation.issues.map((iss) => (
                    <div key={iss.issue_id} className="px-4 py-2 flex items-start gap-3">
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-bold shrink-0 ${
                          iss.severity === 'CRITICAL'
                            ? 'bg-rose-100 text-rose-800'
                            : iss.severity === 'WARNING'
                            ? 'bg-amber-100 text-amber-900'
                            : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {iss.severity}
                      </span>
                      <div className="flex-1">
                        <div className="font-semibold text-slate-800">
                          {iss.source_sheet} (Row {iss.source_row}) • {iss.category}
                        </div>
                        <div className="text-slate-600">{iss.message}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-between">
          <button
            type="button"
            onClick={() => {
              if (step > 1) setStep((step - 1) as 1 | 2 | 3);
              else {
                resetWizard();
                onClose();
              }
            }}
            className="px-4 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium hover:bg-slate-100"
          >
            {step === 1 ? 'Cancel' : 'Back'}
          </button>

          <div className="flex items-center gap-2">
            {step === 2 && (
              <button
                type="button"
                onClick={() => setStep(3)}
                className="px-4 py-1.5 rounded-lg bg-[#0F2744] text-white text-xs font-semibold hover:bg-[#16365c]"
              >
                Continue to Governance Rules
              </button>
            )}
            {step === 3 && (
              <button
                type="button"
                disabled={loading}
                onClick={handleRunValidation}
                className="px-4 py-1.5 rounded-lg bg-teal-600 text-white text-xs font-semibold hover:bg-teal-700 inline-flex items-center gap-1.5"
              >
                {loading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Run Staged Validation
              </button>
            )}
            {step === 4 && validation && (
              <button
                type="button"
                disabled={loading || !validation.can_commit}
                onClick={handleCommit}
                className="px-4 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 disabled:opacity-40 inline-flex items-center gap-1.5"
              >
                {loading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Approve &amp; Commit Import Version
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
