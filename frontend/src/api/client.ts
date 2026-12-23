import type {
  ArrivalEntryInput,
  CanonicalSourceMode,
  CarryForwardPreview,
  DashboardFilters,
  DashboardOverview,
  DateResolutionMode,
  DeliveryEntryInput,
  DeliveryTransaction,
  GovernanceSettings,
  IssueResolveInput,
  PendingEntriesQueue,
  SalesDispatchOverview,
  StockCompanyName,
  StockEntryInput,
  StockMonthlyPoint,
  StockMovementRow,
  StockMovementsSummary,
  UserRole,
  WarehouseDisplayName,
  WarehouseStockBucket,
} from '../types/dashboard';

function toQueryString(params: Record<string, unknown>): string {
  const sp = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') {
      sp.set(k, String(v));
    }
  });
  const s = sp.toString();
  return s ? `?${s}` : '';
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try {
      const body = await res.json();
      if (body?.detail) msg = body.detail;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  return res.json() as Promise<T>;
}

export function fetchDashboardOverview(filters: DashboardFilters): Promise<DashboardOverview> {
  return fetchJson(`/api/dashboard/overview${toQueryString(filters as Record<string, unknown>)}`);
}

export function fetchDeliveries(
  filters: DashboardFilters,
  opts: {
    page?: number;
    page_size?: number;
    sort_by?: string;
    sort_dir?: 'asc' | 'desc';
    include_non_canonical?: boolean;
  } = {}
): Promise<{
  total: number;
  page: number;
  page_size: number;
  canonical_source: CanonicalSourceMode;
  date_mode: DateResolutionMode;
  rows: DeliveryTransaction[];
}> {
  return fetchJson(
    `/api/deliveries${toQueryString({
      ...(filters as Record<string, unknown>),
      ...opts,
    })}`
  );
}

export function fetchStockMovements(params: {
  file_id?: string;
  sheet?: string;
  voucher_type?: string;
  product_name?: string;
  warehouse?: string;
  search?: string;
  page?: number;
  page_size?: number;
}): Promise<{
  total: number;
  page: number;
  page_size: number;
  rows: StockMovementRow[];
  summary?: StockMovementsSummary;
  warehouse_summary?: WarehouseStockBucket[];
  monthly_series?: StockMonthlyPoint[];
}> {
  return fetchJson(`/api/stock/movements${toQueryString(params)}`);
}

export function updateGovernance(payload: GovernanceSettings): Promise<GovernanceSettings> {
  return fetchJson('/api/governance', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export async function inspectExcelFile(file: File) {
  const fd = new FormData();
  fd.append('file', file);
  return fetchJson<{
    staging_id: string;
    inspection: {
      filename: string;
      file_size_bytes: number;
      file_hash: string;
      sheet_count: number;
      recognized_all_seven: boolean;
      missing_expected_sheets: string[];
      extra_sheets: string[];
      sheets: Array<{
        sheet_name: string;
        role: string;
        dimensions: string;
        header_row: number;
        merged_range_count: number;
        detected_headers: Array<{ col_idx: number; col_letter: string; raw_header: string; normalized: string }>;
        proposed_mapping: Record<string, string>;
        missing_expected_columns: string[];
        preview_rows: unknown[][];
      }>;
    };
  }>('/api/imports/inspect', {
    method: 'POST',
    body: fd,
  });
}

export function validateImport(payload: {
  staging_id: string;
  canonical_source: CanonicalSourceMode;
  date_mode: DateResolutionMode;
  net_weight_unit_confirmed: boolean;
  column_mappings: Array<{ sheet_name: string; header_row: number; mappings: Record<string, string> }>;
  uploader: string;
}) {
  return fetchJson<{
    staging_id: string;
    can_commit: boolean;
    rows_read: number;
    rows_accepted: number;
    rows_flagged: number;
    rows_rejected: number;
    summary: Record<string, unknown>;
    issues: Array<{
      issue_id: string;
      source_sheet: string;
      source_row: number;
      severity: string;
      category: string;
      message: string;
      rule_code: string;
    }>;
    carry_forward_preview?: CarryForwardPreview;
  }>('/api/imports/validate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export function commitImport(payload: {
  staging_id: string;
  canonical_source: CanonicalSourceMode;
  date_mode: DateResolutionMode;
  net_weight_unit_confirmed: boolean;
  column_mappings: Array<{ sheet_name: string; header_row: number; mappings: Record<string, string> }>;
  uploader: string;
  notes: string;
}) {
  return fetchJson('/api/imports/commit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export function activateImportVersion(fileId: string, actor = 'Administrator') {
  return fetchJson(`/api/imports/${fileId}/activate?actor=${encodeURIComponent(actor)}`, {
    method: 'POST',
  });
}

export function compareImports(fileIdA: string, fileIdB: string) {
  return fetchJson<{
    version_a: Record<string, unknown> & { version_no: number; filename: string; metrics: Record<string, number> };
    version_b: Record<string, unknown> & { version_no: number; filename: string; metrics: Record<string, number> };
    deltas_b_minus_a: Record<string, number | null>;
  }>(`/api/imports/compare${toQueryString({ file_id_a: fileIdA, file_id_b: fileIdB })}`);
}

export function fetchAuditLog() {
  return fetchJson<
    Array<{
      log_id: string;
      file_id: string | null;
      event_time: string;
      actor: string;
      action: string;
      details: Record<string, unknown>;
    }>
  >('/api/audit-log');
}

export function getExportUrl(kind: 'csv' | 'xlsx', filters: DashboardFilters): string {
  return `/api/export/${kind}${toQueryString(filters as Record<string, unknown>)}`;
}

export function fetchSalesDispatchOverview(params: {
  file_id?: string;
  date_from?: string;
  date_to?: string;
  company?: string;
  warehouse?: string;
  status?: string;
  pending_reason?: string;
  search?: string;
  page?: number;
  page_size?: number;
}): Promise<SalesDispatchOverview> {
  return fetchJson(`/api/sales-dispatch/overview${toQueryString(params)}`);
}

export function approveSalesDispatch(reviewId: string, actor = 'User', notes?: string) {
  return fetchJson<{ status: string; review_id: string }>(`/api/sales-dispatch/${reviewId}/approve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ actor, notes }),
  });
}

export function editSalesDispatch(
  reviewId: string,
  payload: {
    lines: Array<{
      stock_company: StockCompanyName;
      warehouse_name: WarehouseDisplayName;
      allocated_qty: number;
      rate: number | null;
      stock_movement_id?: string | null;
      voucher_no?: string | null;
      voucher_type?: string | null;
    }>;
    approve_now: boolean;
    actor: string;
    notes?: string;
  }
) {
  return fetchJson<{ status: string; review_id: string }>(`/api/sales-dispatch/${reviewId}/edit`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export function rejectSalesDispatch(reviewId: string, actor = 'User', notes = 'Rejected by user') {
  return fetchJson<{ status: string; review_id: string }>(`/api/sales-dispatch/${reviewId}/reject`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ actor, notes }),
  });
}

export function bulkApproveSalesDispatch(fileId?: string, actor = 'User') {
  return fetchJson<{ approved_count: number }>('/api/sales-dispatch/bulk-approve', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ file_id: fileId, actor }),
  });
}

// ---------------------------------------------------------------------------
// FULL DATA ENTRY, OVERRIDES, DRAFT APPROVALS & ISSUE RESOLUTION
// ---------------------------------------------------------------------------

export function createArrivalEntry(payload: ArrivalEntryInput) {
  return fetchJson<{ arrival_id: string; approval_status: string; entry_source: string }>(
    '/api/arrivals/entries',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }
  );
}

export function updateArrivalEntry(arrivalId: string, payload: ArrivalEntryInput) {
  return fetchJson<{ arrival_id: string; approval_status: string; entry_source: string; edit_id?: string }>(
    `/api/arrivals/entries/${arrivalId}`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }
  );
}

export function deleteOrRevertArrival(arrivalId: string, actor: string, actorRole: UserRole) {
  return fetchJson<{ status: string; arrival_id: string }>(
    `/api/arrivals/entries/${arrivalId}${toQueryString({ actor, actor_role: actorRole })}`,
    { method: 'DELETE' }
  );
}

export function createStockEntry(payload: StockEntryInput) {
  return fetchJson<{ movement_ids: string[]; approval_status: string; entry_source: string; sales_rematched: number; dispatch_request_created?: boolean }>(
    '/api/stock/entries',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }
  );
}

export function updateStockEntry(movementId: string, payload: StockEntryInput) {
  return fetchJson<{ movement_id: string; approval_status: string; entry_source: string; edit_id?: string; sales_rematched?: number }>(
    `/api/stock/entries/${movementId}`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }
  );
}

export function deleteOrRevertStock(movementId: string, actor: string, actorRole: UserRole) {
  return fetchJson<{ status: string; movement_id: string }>(
    `/api/stock/entries/${movementId}${toQueryString({ actor, actor_role: actorRole })}`,
    { method: 'DELETE' }
  );
}

export function createDeliveryEntry(payload: DeliveryEntryInput) {
  return fetchJson<{ delivery_id: string; approval_status: string; entry_source: string; linked_review_id?: string | null }>(
    '/api/deliveries/entries',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }
  );
}

export function updateDeliveryEntry(deliveryId: string, payload: DeliveryEntryInput) {
  return fetchJson<{ delivery_id: string; approval_status: string; entry_source: string; edit_id?: string }>(
    `/api/deliveries/entries/${deliveryId}`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }
  );
}

export function deleteOrRevertDelivery(deliveryId: string, actor: string, actorRole: UserRole) {
  return fetchJson<{ status: string; delivery_id: string }>(
    `/api/deliveries/entries/${deliveryId}${toQueryString({ actor, actor_role: actorRole })}`,
    { method: 'DELETE' }
  );
}

export function fetchPendingEntries(fileId?: string): Promise<PendingEntriesQueue> {
  return fetchJson(`/api/data-entry/pending${toQueryString({ file_id: fileId })}`);
}

export function approvePendingDraft(
  entityType: 'arrival' | 'stock' | 'delivery' | 'edit',
  targetId: string,
  actor: string,
  actorRole: UserRole,
  notes?: string
) {
  return fetchJson<{ status: string }>(`/api/data-entry/${entityType}/${targetId}/approve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ actor, actor_role: actorRole, notes }),
  });
}

export function rejectPendingDraft(
  entityType: 'arrival' | 'stock' | 'delivery' | 'edit',
  targetId: string,
  actor: string,
  actorRole: UserRole,
  notes?: string
) {
  return fetchJson<{ status: string }>(`/api/data-entry/${entityType}/${targetId}/reject`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ actor, actor_role: actorRole, notes }),
  });
}

export function resolveIssue(issueId: string, payload: IssueResolveInput) {
  return fetchJson<{ status: string; issue_id: string; updated_records: number; sales_rematched: number }>(
    `/api/issues/${issueId}/resolve`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }
  );
}

export function reopenIssue(issueId: string, actor: string, actorRole: UserRole) {
  return fetchJson<{ status: string; issue_id: string }>(
    `/api/issues/${issueId}/reopen${toQueryString({ actor, actor_role: actorRole })}`,
    { method: 'POST' }
  );
}
