from __future__ import annotations

from typing import Any, Literal, Optional
from pydantic import BaseModel, Field


CanonicalSourceMode = Literal["warehouse_tabs", "overall"]
DateResolutionMode = Literal["strict_raw", "approved_merge"]
UserRole = Literal["Management", "Operations", "Accounts / Stock", "Administrator"]


class GovernanceSettings(BaseModel):
    canonical_source: CanonicalSourceMode = "warehouse_tabs"
    date_mode: DateResolutionMode = "strict_raw"
    net_weight_unit_confirmed: bool = False
    confirmed_unit_label: str = "MT"
    include_undated_when_filtered: bool = False
    arrival_variance_mt_threshold: float = 5.0
    arrival_variance_pct_threshold: float = 0.25
    bl_variance_mt_threshold: float = 50.0
    customer_concentration_top_n: int = 5
    customer_concentration_pct: float = 65.0
    high_volume_truck_min_trips: int = 15
    stock_mismatch_tolerance: float = 0.01
    updated_by: str = "Administrator"


class ColumnMappingOverride(BaseModel):
    sheet_name: str
    header_row: int
    mappings: dict[str, str]  # canonical_field -> excel_column_header


class ValidateImportRequest(BaseModel):
    staging_id: str
    canonical_source: CanonicalSourceMode = "warehouse_tabs"
    date_mode: DateResolutionMode = "strict_raw"
    net_weight_unit_confirmed: bool = False
    column_mappings: list[ColumnMappingOverride] = Field(default_factory=list)
    uploader: str = "Administrator"


class CommitImportRequest(BaseModel):
    staging_id: str
    canonical_source: CanonicalSourceMode = "warehouse_tabs"
    date_mode: DateResolutionMode = "strict_raw"
    net_weight_unit_confirmed: bool = False
    column_mappings: list[ColumnMappingOverride] = Field(default_factory=list)
    uploader: str = "Administrator"
    notes: str = "Approved via Upload & Mapping Wizard"


class DashboardFilterParams(BaseModel):
    file_id: Optional[str] = None
    date_from: Optional[str] = None
    date_to: Optional[str] = None
    warehouse: Optional[str] = None
    party: Optional[str] = None
    truck: Optional[str] = None
    source_sheet: Optional[str] = None
    canonical_source: Optional[CanonicalSourceMode] = None
    date_mode: Optional[DateResolutionMode] = None
    include_undated: bool = False
    search: Optional[str] = None


StockCompanyName = Literal["SRS", "Shadiram"]
WarehouseDisplayName = Literal["New SRS - 3", "New SRS - 1A", "Old SRS - 1A"]


class AllocationLineInput(BaseModel):
    stock_company: StockCompanyName
    warehouse_name: WarehouseDisplayName
    allocated_qty: float = Field(..., gt=0)
    rate: Optional[float] = Field(None, ge=0)
    stock_movement_id: Optional[str] = None
    voucher_no: Optional[str] = None
    voucher_type: Optional[str] = None


class ApproveAllocationRequest(BaseModel):
    actor: str = "User"
    notes: Optional[str] = None


class EditAllocationRequest(BaseModel):
    lines: list[AllocationLineInput] = Field(..., min_length=1)
    approve_now: bool = True
    actor: str = "User"
    notes: Optional[str] = None


class RejectAllocationRequest(BaseModel):
    actor: str = "User"
    notes: str = "Rejected by user for manual review"


class BulkApproveSuggestionsRequest(BaseModel):
    file_id: Optional[str] = None
    review_ids: Optional[list[str]] = None
    actor: str = "User"


StockMovementKind = Literal["INWARD", "OUTWARD", "TRANSFER"]
CanonicalWarehouseId = Literal["NEW SRS 3", "NEW SRS 1A", "OLD SRS 1A"]


class ArrivalEntryInput(BaseModel):
    file_id: Optional[str] = None
    warehouse_id: CanonicalWarehouseId
    period_raw: str = Field(..., min_length=1)
    godown_qty: float = Field(..., ge=0)
    surveyor_qty: Optional[float] = Field(None, ge=0)
    bl_qty: Optional[float] = Field(None, ge=0)
    notes: Optional[str] = None
    save_as_draft: bool = False
    actor: str = "Administrator"
    actor_role: UserRole = "Administrator"


class StockEntryInput(BaseModel):
    file_id: Optional[str] = None
    stock_company: StockCompanyName = "SRS"
    movement_type: StockMovementKind = "INWARD"
    target_company: Optional[StockCompanyName] = None
    movement_date: str = Field(..., min_length=8)
    product_name: Optional[str] = "Yellow Peas"
    voucher_type: Optional[str] = None
    voucher_no: Optional[str] = None
    particulars: str = Field(..., min_length=1)
    warehouse_id: Optional[CanonicalWarehouseId] = None
    qty: float = Field(..., gt=0)
    rate: Optional[float] = Field(None, ge=0)
    total_value: Optional[float] = Field(None, ge=0)
    notes: Optional[str] = None
    dispatch_request: bool = True
    save_as_draft: bool = False
    actor: str = "Administrator"
    actor_role: UserRole = "Administrator"


class DeliveryEntryInput(BaseModel):
    file_id: Optional[str] = None
    delivery_date: str = Field(..., min_length=8)
    warehouse_id: CanonicalWarehouseId
    party_name: str = Field(..., min_length=1)
    truck_no: str = Field(..., min_length=2)
    bag_count: int = Field(..., ge=0)
    net_weight: float = Field(..., gt=0)
    sales_company: Optional[StockCompanyName] = None
    rate: Optional[float] = Field(None, ge=0)
    notes: Optional[str] = None
    save_as_draft: bool = False
    actor: str = "Administrator"
    actor_role: UserRole = "Administrator"


class IssueResolveInput(BaseModel):
    corrected_date: Optional[str] = None
    corrected_particulars: Optional[str] = None
    corrected_warehouse: Optional[CanonicalWarehouseId] = None
    corrected_bags: Optional[int] = Field(None, ge=0)
    corrected_net_weight: Optional[float] = Field(None, gt=0)
    apply_cross_sheet: bool = True
    notes: Optional[str] = None
    actor: str = "Administrator"
    actor_role: UserRole = "Administrator"


class DraftApprovalAction(BaseModel):
    actor: str = "Administrator"
    actor_role: UserRole = "Administrator"
    notes: Optional[str] = None
