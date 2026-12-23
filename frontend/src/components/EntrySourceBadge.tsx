import React, { useState } from 'react';
import { Check, Clock, Loader2, X } from 'lucide-react';
import { approvePendingDraft, rejectPendingDraft } from '../api/client';
import type { PendingEntriesQueue, PendingRecordEdit, UserRole } from '../types/dashboard';

export const EntrySourceBadge: React.FC<{
  entrySource?: 'EXCEL_IMPORT' | 'MANUAL_DASHBOARD' | 'DASHBOARD_OVERRIDE' | string;
  approvalStatus?: string;
  pendingEdit?: PendingRecordEdit | null;
}> = ({ entrySource, approvalStatus, pendingEdit }) => {
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {entrySource === 'MANUAL_DASHBOARD' ? (
        <span className="px-1.5 py-0.5 rounded bg-teal-50 text-teal-800 border border-teal-200 text-[10px] font-semibold">
          Manual
        </span>
      ) : entrySource === 'DASHBOARD_OVERRIDE' ? (
        <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-semibold">
          Edited
        </span>
      ) : (
        <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200 text-[10px] font-medium">
          Excel
        </span>
      )}
      {approvalStatus === 'PENDING_APPROVAL' && (
        <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300 text-[10px] font-bold">
          Draft Pending
        </span>
      )}
      {pendingEdit && pendingEdit.status === 'PENDING_APPROVAL' && (
        <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-900 border border-amber-300 text-[10px] font-semibold">
          Edit Pending
        </span>
      )}
    </span>
  );
};

interface PendingDraftBannerProps {
  queue: PendingEntriesQueue | null;
  filterEntities: Array<'arrival' | 'stock' | 'delivery'>;
  role: UserRole;
  onChanged: () => void;
}

export const PendingDraftBanner: React.FC<PendingDraftBannerProps> = ({
  queue,
  filterEntities,
  role,
  onChanged,
}) => {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  if (!queue) return null;
  const drafts = queue.new_drafts.filter((d) => filterEntities.includes(d.entity_type));
  const edits = queue.pending_edits.filter((e) => filterEntities.includes(e.entity_type));
  const total = drafts.length + edits.length;
  if (total === 0) return null;

  const canApprove = role === 'Administrator' || role === 'Accounts / Stock';

  const handleAction = async (
    kind: 'arrival' | 'stock' | 'delivery' | 'edit',
    id: string,
    approve: boolean
  ) => {
    setBusyId(id);
    setErr(null);
    try {
      if (approve) {
        await approvePendingDraft(kind, id, role, role, 'Approved in dashboard review');
      } else {
        await rejectPendingDraft(kind, id, role, role, 'Rejected draft in review');
      }
      onChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Action failed.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 space-y-2.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-bold text-amber-950">
          <Clock className="w-4 h-4 text-amber-700" />
          <span>{total} Draft Entry / Edit Waiting for Approval</span>
        </div>
        {!canApprove && (
          <span className="text-[11px] text-amber-800">
            Switch Role to <strong>Administrator</strong> or <strong>Accounts / Stock</strong> to approve drafts.
          </span>
        )}
      </div>
      {err && <div className="text-rose-700 font-semibold">{err}</div>}
      <div className="space-y-1.5 max-h-52 overflow-y-auto">
        {drafts.map((d) => {
          const id = d.target_id;
          const desc =
            d.entity_type === 'arrival'
              ? `New Arrival: ${String(d.warehouse_id)} • ${String(d.period_raw || '')} • Godown ${String(d.godown_qty)} MT`
              : d.entity_type === 'stock'
              ? `New Stock (${String(d.source_sheet)}): ${String(d.particulars || '')} • ${String(d.inward_qty ?? d.outward_qty ?? 0)} MT`
              : `New Delivery: ${String(d.party_canonical)} (${String(d.truck_canonical)}) • ${String(d.net_weight)} MT`;
          return (
            <div
              key={id}
              className="flex flex-wrap items-center justify-between gap-2 bg-white border border-amber-200 rounded-lg px-3 py-2"
            >
              <div>
                <span className="font-semibold text-[#0F2744]">{desc}</span>
                <span className="text-[11px] text-slate-500 ml-2">by {String(d.created_by || 'Operations')}</span>
              </div>
              {canApprove && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={busyId === id}
                    onClick={() => handleAction(d.entity_type, id, true)}
                    className="h-7 px-2.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white font-semibold inline-flex items-center gap-1"
                  >
                    {busyId === id ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />}
                    Approve
                  </button>
                  <button
                    type="button"
                    disabled={busyId === id}
                    onClick={() => handleAction(d.entity_type, id, false)}
                    className="h-7 px-2.5 rounded-md border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 font-semibold inline-flex items-center gap-1"
                  >
                    <X className="w-3 h-3" />
                    Reject
                  </button>
                </div>
              )}
            </div>
          );
        })}

        {edits.map((e) => (
          <div
            key={e.edit_id}
            className="flex flex-wrap items-center justify-between gap-2 bg-white border border-amber-200 rounded-lg px-3 py-2"
          >
            <div>
              <span className="font-semibold text-[#0F2744] capitalize">
                Proposed {e.entity_type} Edit
              </span>
              <span className="text-slate-600 ml-2">
                {JSON.stringify(e.payload).slice(0, 120)}
              </span>
              <span className="text-[11px] text-slate-500 ml-2">by {e.submitted_by}</span>
            </div>
            {canApprove && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={busyId === e.edit_id}
                  onClick={() => handleAction('edit', e.edit_id, true)}
                  className="h-7 px-2.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white font-semibold inline-flex items-center gap-1"
                >
                  {busyId === e.edit_id ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />}
                  Approve Edit
                </button>
                <button
                  type="button"
                  disabled={busyId === e.edit_id}
                  onClick={() => handleAction('edit', e.edit_id, false)}
                  className="h-7 px-2.5 rounded-md border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 font-semibold inline-flex items-center gap-1"
                >
                  <X className="w-3 h-3" />
                  Reject
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
};
