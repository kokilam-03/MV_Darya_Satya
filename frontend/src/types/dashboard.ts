export type CanonicalSourceMode = 'warehouse_tabs' | 'overall';
export type DateResolutionMode = 'strict_raw' | 'approved_merge';
export type UserRole = 'Management' | 'Operations' | 'Accounts / Stock' | 'Administrator';

export type PageId =
  | 'home'
  | 'arrivals_stock'
  | 'deliveries_buyers'
  | 'sales_approvals'
  | 'master_data';

export interface DashboardFilters {
  file_id?: string;
  date_from?: string;
  date_to?: string;
  warehouse?: string;
  party?: string;
  truck?: string;
  source_sheet?: string;
  canonical_source?: CanonicalSourceMode;
  date_mode?: DateResolutionMode;
  include_undated?: boolean;
  search?: string;
}

export interface GovernanceSettings {
  canonical_source: CanonicalSourceMode;
  date_mode: DateResolutionMode;
  net_weight_unit_confirmed: boolean;
  confirmed_unit_label: string;
  include_undated_when_filtered: boolean;
  arrival_variance_mt_threshold: number;
  arrival_variance_pct_threshold: number;
  bl_variance_mt_threshold: number;
  customer_concentration_top_n: number;
  customer_concentration_pct: number;
  high_volume_truck_min_trips: number;
  stock_mismatch_tolerance: number;
  updated_by: string;
}

export interface ImportVersion {
  file_id: string;
  version_no: number;
  filename: string;
  upload_time: string;
  uploader: string;
  status: string;
  is_active: number;
  rows_read: number;
  rows_accepted: number;
  rows_flagged: number;
  rows_rejected: number;
  canonical_source: CanonicalSourceMode;
  date_mode: DateResolutionMode;
  net_weight_unit_confirmed: number;
  notes?: string;
}

export interface KpiItem {
  key: string;
  label: string;
  value: number | null;
  unit: string;
  unit_detail: string;
  context: string;
  tooltip: string;
  status: 'neutral' | 'success' | 'warning' | 'critical';
}

export interface ArrivalRow {
  arrival_id: string;
  source_sheet: string;
  source_row: number;
  period_raw: string;
  period_start: string | null;
  period_end: string | null;
  warehouse_id: string;
  warehouse_raw: string;
  godown_qty: number;
  surveyor_qty: number;
  linked_delivery_qty: number | null;
  linked_formula: string | null;
  recomputed_linked_qty: number | null;
  bl_qty: number | null;
  bl_split_note: string | null;
  godown_vs_surveyor: number;
  godown_vs_linked: number | null;
  quantity_unit: string;
  validation_status: string;
  notes: string | null;
  entry_source?: 'EXCEL_IMPORT' | 'MANUAL_DASHBOARD' | 'DASHBOARD_OVERRIDE';
  approval_status?: 'APPROVED' | 'PENDING_APPROVAL' | 'REJECTED';
  raw_snapshot_json?: string | null;
  carried_from_file_id?: string | null;
}

export interface DeliveryTrendPoint {
  date?: string;
  week_start?: string;
  month?: string;
  delivery_count: number;
  bags: number;
  net_weight: number;
}

export interface WarehouseBreakdown {
  warehouse_id: string;
  delivery_count: number;
  bags: number;
  net_weight: number;
  avg_load: number;
  dated_count: number;
}

export interface SheetParity {
  source_sheet: string;
  row_count: number;
  bags: number;
  net_weight: number;
}

export interface FooterSummary {
  footer_id: string;
  source_sheet: string;
  source_row: number;
  metric_label: string;
  raw_value: string;
  numeric_value: number | null;
  reported_unit: string | null;
  expected_unit: string | null;
  is_unit_conflict: number;
  note: string | null;
}

export interface CustomerRank {
  rank: number;
  party: string;
  delivery_count: number;
  bags: number;
  net_weight: number;
  avg_load: number;
  unique_trucks: number;
  share_pct: number;
  cumulative_pct: number;
}

export interface TruckRank {
  rank: number;
  truck: string;
  trip_count: number;
  bags: number;
  net_weight: number;
  avg_load: number;
  unique_parties: number;
  is_batch_dispatch: boolean;
  share_pct: number;
}

export interface StockRegister {
  source_sheet: string;
  company_name: string;
  quantity_unit: string;
  value_currency: string;
  opening_date: string | null;
  opening_qty: number;
  opening_value_inr: number;
  inward_qty: number;
  inward_value_inr: number;
  outward_qty: number;
  outward_value_inr: number;
  net_movement_qty: number;
  recomputed_closing_qty: number;
  reported_closing_qty: number | null;
  reported_closing_value_inr: number | null;
  manual_inward_qty?: number;
  manual_outward_qty?: number;
  manual_net_value_inr?: number;
  closing_diff_qty: number;
  reconciled: boolean;
  transaction_count: number;
  filtered_transaction_count: number;
  filtered_inward_qty: number;
  filtered_inward_value_inr: number;
  filtered_outward_qty: number;
  filtered_outward_value_inr: number;
  voucher_breakdown: Array<{
    voucher_type: string;
    count: number;
    inward_qty: number;
    inward_value: number;
    outward_qty: number;
    outward_value: number;
  }>;
}

export interface PurchaseLedger {
  source_sheet: string;
  company_name: string;
  total_qty: number;
  total_value_inr: number;
  footer_total_qty: number | null;
  footer_total_value_inr: number | null;
  rows: Array<{
    movement_id: string;
    source_row: number;
    movement_date: string | null;
    particulars: string;
    voucher_type: string;
    voucher_no: string;
    inward_qty: number | null;
    inward_value: number | null;
  }>;
}

export interface InsightItem {
  id: string;
  rule: string;
  severity: 'info' | 'warning' | 'critical' | 'success';
  triggered: boolean;
  title: string;
  message: string;
  metric_value: string;
  calculation_basis: string;
  threshold: string;
  source_ref: string;
  drill_category: string;
}

export interface ValidationIssue {
  issue_id: string;
  source_sheet: string;
  source_row: number;
  severity: 'CRITICAL' | 'WARNING' | 'INFO';
  category: string;
  field_name: string;
  raw_value: string | null;
  message: string;
  affected_qty: number;
  affected_bags: number;
  rule_code: string;
  resolution_status?: 'OPEN' | 'RESOLVED';
  resolved_by?: string | null;
  resolved_at?: string | null;
  resolution_note?: string | null;
}

export interface DashboardOverview {
  empty: boolean;
  import_meta: {
    file_id: string;
    version_no: number;
    filename: string;
    upload_time: string;
    uploader: string;
    status: string;
    rows_read: number;
    rows_accepted: number;
    rows_flagged: number;
    rows_rejected: number;
    canonical_source: CanonicalSourceMode;
    date_mode: DateResolutionMode;
    net_weight_unit_confirmed: boolean;
    unit_display: string;
    sheets_detected: string[];
  };
  governance: GovernanceSettings;
  versions: ImportVersion[];
  filter_options: {
    warehouses: string[];
    parties: string[];
    trucks: string[];
    source_sheets: string[];
    months?: string[];
    min_date: string | null;
    max_date: string | null;
  };
  date_coverage: {
    total_filtered_rows: number;
    dated_rows: number;
    undated_rows: number;
    undated_weight: number;
    undated_bags: number;
    date_mode: DateResolutionMode;
  };
  kpis: KpiItem[];
  delivery_trends: {
    daily: DeliveryTrendPoint[];
    weekly: DeliveryTrendPoint[];
    monthly: DeliveryTrendPoint[];
  };
  warehouse_performance: {
    breakdown: WarehouseBreakdown[];
    sheet_parity: SheetParity[];
    footers: FooterSummary[];
  };
  arrival_reconciliation: {
    rows: ArrivalRow[];
    all_rows: ArrivalRow[];
    total_godown_mt: number;
    total_surveyor_mt: number;
    total_linked_mt: number;
    bl_qty_mt: number | null;
    bl_split_note: string | null;
    arrival_vs_surveyor_mt: number;
    arrival_vs_bl_mt: number | null;
    surveyor_vs_bl_mt: number | null;
    linked_variance_mt: number;
  };
  top_customers: CustomerRank[];
  top_trucks: TruckRank[];
  stock_summary: {
    purchase_ledgers: PurchaseLedger[];
    all_purchases?: Array<{
      movement_id: string;
      source_sheet: string;
      company_name: string;
      company_short: string;
      movement_date: string | null;
      particulars: string;
      voucher_no: string;
      product_name: string | null;
      warehouse_id: string | null;
      inward_qty: number | null;
      inward_value: number | null;
      rate_per_mt: number | null;
      notes: string | null;
    }>;
    product_options?: string[];
    registers: StockRegister[];
    monthly_series: Array<{
      month: string;
      inward_qty: number;
      outward_qty: number;
      inward_value: number;
      outward_value: number;
    }>;
  };
  insights: InsightItem[];
  data_quality: {
    total_issues: number;
    resolved_count?: number;
    by_severity: Record<string, number>;
    by_category: Record<string, number>;
    issues: ValidationIssue[];
    resolved_issues?: ValidationIssue[];
  };
  pending_drafts_count?: number;
}

export interface DeliveryTransaction {
  delivery_id: string;
  source_sheet: string;
  source_row: number;
  serial_no: number | null;
  raw_date: string | null;
  merged_cell_date: string | null;
  effective_date: string | null;
  date_status: string;
  truck_no_raw: string;
  truck_canonical: string;
  party_name_raw: string;
  party_canonical: string;
  warehouse_raw: string | null;
  warehouse_id: string;
  inferred_wh_crossref: string | null;
  bag_count: number | null;
  net_weight: number | null;
  net_weight_unit: string;
  sales_in_company: string | null;
  value_amount: number | null;
  is_canonical_wh: number;
  is_canonical_overall: number;
  validation_status: string;
  validation_flags: string[];
  entry_source?: 'EXCEL_IMPORT' | 'MANUAL_DASHBOARD' | 'DASHBOARD_OVERRIDE';
  approval_status?: 'APPROVED' | 'PENDING_APPROVAL' | 'REJECTED';
  raw_snapshot_json?: string | null;
  carried_from_file_id?: string | null;
  notes?: string | null;
  pending_edit?: PendingRecordEdit | null;
}

export interface StockMovementRow {
  movement_id: string;
  source_sheet: string;
  source_row: number;
  section_type: string;
  company_name: string;
  movement_date: string | null;
  particulars_raw: string;
  particulars: string;
  voucher_type: string;
  voucher_no: string;
  row_role: string;
  inward_qty: number | null;
  inward_value: number | null;
  outward_qty: number | null;
  outward_value: number | null;
  closing_qty: number | null;
  closing_value: number | null;
  quantity_unit: string;
  value_currency: string;
  validation_status: string;
  validation_flags: string[];
  product_name?: string | null;
  rate_per_mt?: number | null;
  warehouse_id?: string | null;
  matched_warehouse?: string | null;
  effective_warehouse?: string | null;
  warehouse_source?: 'saved' | 'matched' | null;
  entry_source?: 'EXCEL_IMPORT' | 'MANUAL_DASHBOARD' | 'DASHBOARD_OVERRIDE';
  approval_status?: 'APPROVED' | 'PENDING_APPROVAL' | 'REJECTED';
  raw_snapshot_json?: string | null;
  carried_from_file_id?: string | null;
  notes?: string | null;
  pending_edit?: PendingRecordEdit | null;
}

export interface StockMovementsSummary {
  total_count: number;
  inward_qty: number;
  inward_value: number;
  outward_qty: number;
  outward_value: number;
  net_qty: number;
}

export interface StockMonthlyPoint {
  month: string;
  inward_qty: number;
  outward_qty: number;
  inward_value: number;
  outward_value: number;
}

export interface WarehouseStockBucket {
  warehouse: string;
  count: number;
  inward_qty: number;
  outward_qty: number;
  inward_value: number;
  outward_value: number;
}

export type StockCompanyName = 'SRS' | 'Shadiram';
export type WarehouseDisplayName = 'New SRS - 3' | 'New SRS - 1A' | 'Old SRS - 1A';
export type MatchStatus = 'SUGGESTED' | 'PENDING_REVIEW' | 'APPROVED' | 'REJECTED';

export interface AllocationLine {
  allocation_id: string;
  review_id: string;
  line_no: number;
  stock_company: StockCompanyName | null;
  warehouse_name: WarehouseDisplayName | null;
  allocated_qty: number;
  rate: number | null;
  line_value: number | null;
  stock_movement_id: string | null;
  voucher_no: string | null;
  voucher_type: string | null;
  source_mode: string;
}

export interface CandidateMatch {
  stock_movement_id: string;
  stock_company: StockCompanyName;
  source_sheet: string;
  source_row: number;
  movement_date: string | null;
  particulars: string;
  voucher_type: string;
  voucher_no: string;
  outward_qty: number;
  outward_value: number | null;
  rate: number | null;
  suggested_warehouse: WarehouseDisplayName | null;
  candidate_note: string;
}

export interface SalesDispatchReviewRow {
  review_id: string;
  overall_delivery_id: string;
  overall_source_row: number;
  serial_no: number | null;
  customer_name: string;
  date: string | null;
  raw_date_display: string;
  date_valid: boolean;
  truck_no: string;
  bag_count: number | null;
  total_quantity: number;
  match_status: MatchStatus;
  match_reason: string;
  match_explanation: string;
  matched_warehouse: WarehouseDisplayName | null;
  companies: string[];
  company_display: string;
  warehouses: string[];
  warehouse_display: string;
  is_split: boolean;
  total_allocated_qty: number;
  total_value: number | null;
  allocations: AllocationLine[];
  candidates: CandidateMatch[];
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_notes: string | null;
}

export interface CompanyStockDetail {
  company: StockCompanyName;
  source_sheet: string;
  opening_qty: number;
  inward_qty: number;
  outward_qty: number;
  outward_value: number;
  closing_qty: number;
  avg_outward_rate: number | null;
  sales_vouchers: number;
  stock_journal_out_qty: number;
  allocated_delivery_count: number;
  approved_allocated_qty: number;
  approved_allocated_value: number;
  suggested_allocated_qty: number;
  suggested_allocated_value: number;
}

export interface WarehouseDispatchDetail {
  warehouse_name: WarehouseDisplayName;
  source_sheet: string;
  tab_delivery_count: number;
  tab_total_bags: number;
  tab_total_quantity: number;
  allocated_deliveries: number;
  allocated_quantity: number;
  allocated_value: number;
  approved_quantity: number;
  approved_value: number;
  customers: Array<{
    customer: string;
    deliveries: number;
    bags: number;
    quantity: number;
  }>;
}

export interface SalesDispatchOverview {
  empty: boolean;
  file_id: string;
  filename: string;
  summary: {
    total_deliveries: number;
    total_quantity: number;
    suggested_count: number;
    suggested_qty: number;
    suggested_value: number;
    approved_count: number;
    approved_qty: number;
    approved_value: number;
    pending_count: number;
    pending_qty: number;
    rejected_count: number;
    split_deliveries_count: number;
  };
  workspace: {
    total: number;
    page: number;
    page_size: number;
    rows: SalesDispatchReviewRow[];
  };
  company_stock_details: CompanyStockDetail[];
  warehouse_dispatch: WarehouseDispatchDetail[];
  pending_allocations: {
    total: number;
    by_reason: Record<string, number>;
    rows: SalesDispatchReviewRow[];
  };
  phase2_ready: {
    approved_rows: number;
    total_overall_rows: number;
    excel_write_enabled: boolean;
    target_columns: string[];
  };
}

export type CanonicalWarehouseId = 'NEW SRS 3' | 'NEW SRS 1A' | 'OLD SRS 1A';
export type StockMovementKind = 'INWARD' | 'OUTWARD' | 'TRANSFER';

export interface PendingRecordEdit {
  edit_id: string;
  file_id: string;
  entity_type: 'arrival' | 'stock' | 'delivery';
  target_id: string;
  action: string;
  payload: Record<string, unknown>;
  original_snapshot?: Record<string, unknown> | null;
  status: string;
  submitted_by: string;
  submitted_role: string;
  submitted_at: string;
  notes?: string | null;
}

export interface PendingEntriesQueue {
  file_id?: string;
  total: number;
  new_drafts: Array<Record<string, unknown> & { entity_type: 'arrival' | 'stock' | 'delivery'; target_id: string }>;
  pending_edits: PendingRecordEdit[];
}

export interface CarryForwardPreview {
  has_previous: boolean;
  previous_version_no?: number;
  carry_arrivals: number;
  carry_stock: number;
  carry_deliveries: number;
  overlaps_in_new_excel: number;
  previous_overrides: number;
}

export interface ArrivalEntryInput {
  file_id?: string;
  warehouse_id: CanonicalWarehouseId;
  period_raw: string;
  godown_qty: number;
  surveyor_qty?: number | null;
  bl_qty?: number | null;
  notes?: string | null;
  dispatch_request?: boolean;
  save_as_draft?: boolean;
  actor: string;
  actor_role: UserRole;
}

export interface StockEntryInput {
  file_id?: string;
  stock_company: StockCompanyName;
  movement_type: StockMovementKind;
  target_company?: StockCompanyName | null;
  movement_date: string;
  product_name?: string | null;
  voucher_type?: string | null;
  voucher_no?: string | null;
  particulars: string;
  warehouse_id?: CanonicalWarehouseId | null;
  qty: number;
  rate?: number | null;
  total_value?: number | null;
  notes?: string | null;
  save_as_draft?: boolean;
  actor: string;
  actor_role: UserRole;
}

export interface DeliveryEntryInput {
  file_id?: string;
  delivery_date: string;
  warehouse_id: CanonicalWarehouseId;
  party_name: string;
  truck_no: string;
  bag_count: number;
  net_weight: number;
  sales_company?: StockCompanyName | null;
  rate?: number | null;
  notes?: string | null;
  save_as_draft?: boolean;
  actor: string;
  actor_role: UserRole;
}

export interface IssueResolveInput {
  corrected_date?: string | null;
  corrected_particulars?: string | null;
  corrected_warehouse?: CanonicalWarehouseId | null;
  corrected_bags?: number | null;
  corrected_net_weight?: number | null;
  apply_cross_sheet?: boolean;
  notes?: string | null;
  actor: string;
  actor_role: UserRole;
}
