from __future__ import annotations

import datetime as dt
import json
import os
import shutil
import uuid
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, File, HTTPException, Query, Response, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles

from .analytics import (
    compare_imports,
    export_deliveries_csv,
    export_deliveries_xlsx,
    get_dashboard_overview,
    get_stock_movements,
    get_transactions,
    resolve_active_file,
)
from .data_entry import (
    approve_draft_entity,
    create_arrival_entry,
    create_delivery_entry,
    create_stock_entry,
    delete_or_revert_arrival,
    delete_or_revert_delivery,
    delete_or_revert_stock,
    list_pending_entries,
    preview_carry_forward,
    reject_draft_entity,
    reopen_validation_issue,
    resolve_validation_issue,
    update_arrival_entry,
    update_delivery_entry,
    update_stock_entry,
)
from .db import (
    DB_PATH,
    UPLOAD_DIR,
    db_session,
    get_governance_settings,
    init_db,
    save_governance_settings,
)
from .excel_etl import (
    commit_parsed_workbook,
    inspect_workbook,
    parse_and_validate_workbook,
)
from .models import (
    ApproveAllocationRequest,
    ArrivalEntryInput,
    BulkApproveSuggestionsRequest,
    CanonicalSourceMode,
    CommitImportRequest,
    DashboardFilterParams,
    DateResolutionMode,
    DeliveryEntryInput,
    DraftApprovalAction,
    EditAllocationRequest,
    GovernanceSettings,
    IssueResolveInput,
    RejectAllocationRequest,
    StockEntryInput,
    ValidateImportRequest,
)
from .sales_dispatch import (
    approve_review,
    bulk_approve_suggestions,
    edit_review,
    get_sales_dispatch_overview,
    reject_review,
    rematch_pending_sales_dispatch,
)
from .warehouse_plan import (
    create_dispatch,
    create_order,
    create_shipment,
    overview as warehouse_overview,
    preview_dispatch,
)

WORKSPACE_ROOT = Path(__file__).resolve().parent.parent.parent
DEFAULT_WORKBOOK_NAME = "NEW SRS & OLD SRS ARRIVAL STATEMENT - MV DARYA SATYA.xlsx"
MAX_UPLOAD_BYTES = 25 * 1024 * 1024  # 25 MB


def _seed_default_workbook_if_empty() -> None:
    # Excel source workbooks are intentionally not seeded. Synthetic data is seeded in db.init_db.
    return None


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    _seed_default_workbook_if_empty()
    yield


app = FastAPI(
    title="MV DARYA SATYA — Yellow Peas Intelligence API",
    version="1.0.0",
    description="Enterprise Arrival, Delivery, Stock & Data Quality Intelligence Backend",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def _filter_params_from_query(
    file_id: Optional[str] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    warehouse: Optional[str] = None,
    party: Optional[str] = None,
    truck: Optional[str] = None,
    source_sheet: Optional[str] = None,
    canonical_source: Optional[CanonicalSourceMode] = None,
    date_mode: Optional[DateResolutionMode] = None,
    include_undated: bool = False,
    search: Optional[str] = None,
) -> DashboardFilterParams:
    return DashboardFilterParams(
        file_id=file_id or None,
        date_from=date_from or None,
        date_to=date_to or None,
        warehouse=warehouse or None,
        party=party or None,
        truck=truck or None,
        source_sheet=source_sheet or None,
        canonical_source=canonical_source,
        date_mode=date_mode,
        include_undated=include_undated,
        search=search or None,
    )


@app.get("/api/health")
def health_check():
    with db_session() as conn:
        active = conn.execute(
            "SELECT file_id, version_no, filename, upload_time FROM import_audit WHERE is_active = 1 LIMIT 1"
        ).fetchone()
    return {
        "status": "ok",
        "db_path": str(DB_PATH),
        "active_import": dict(active) if active else None,
    }


@app.get("/api/warehouse-plan/overview")
def api_warehouse_plan_overview():
    with db_session() as conn:
        return warehouse_overview(conn)


@app.post("/api/warehouse-plan/shipments")
def api_create_warehouse_shipment(payload: dict):
    with db_session() as conn:
        return create_shipment(conn, payload)


@app.post("/api/warehouse-plan/orders")
def api_create_warehouse_order(payload: dict):
    with db_session() as conn:
        return create_order(conn, payload)


@app.post("/api/warehouse-plan/dispatches")
def api_create_warehouse_dispatch(payload: dict):
    with db_session() as conn:
        return create_dispatch(conn, payload)


@app.post("/api/warehouse-plan/dispatch-preview")
def api_preview_warehouse_dispatch(payload: dict):
    with db_session() as conn:
        return preview_dispatch(conn, payload)


@app.post("/api/master-data/{kind}")
def api_create_master_data(kind: str, payload: dict):
    import uuid as uuid_module

    allowed = {"products", "warehouses", "suppliers", "companies", "customers"}
    if kind not in allowed:
        raise HTTPException(status_code=404, detail="Unknown master-data type.")
    with db_session() as conn:
        try:
            if kind == "products":
                code = str(payload.get("code", "")).strip()
                name = str(payload.get("name", "")).strip()
                if not code or not name:
                    raise HTTPException(status_code=400, detail="Product code and name are required.")
                conn.execute(
                    """
                    INSERT INTO wm_products
                    (product_id, code, name, category, hsn_code, gst_rate, price, low_stock)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (str(uuid_module.uuid4()), code, name, payload.get("category") or "",
                     payload.get("hsn_code") or "", float(payload.get("gst_rate") or 0),
                     float(payload.get("price") or 0), float(payload.get("low_stock") or 0)),
                )
            elif kind == "warehouses":
                code = str(payload.get("code", "")).strip()
                name = str(payload.get("name", "")).strip()
                if not code or not name:
                    raise HTTPException(status_code=400, detail="Warehouse code and name are required.")
                conn.execute(
                    "INSERT INTO wm_warehouses (warehouse_id, code, name) VALUES (?, ?, ?)",
                    (str(uuid_module.uuid4()), code, name),
                )
            elif kind == "suppliers":
                name = str(payload.get("name", "")).strip()
                if not name:
                    raise HTTPException(status_code=400, detail="Supplier name is required.")
                conn.execute(
                    """
                    INSERT INTO wm_suppliers (supplier_id, name, address, gstin)
                    VALUES (?, ?, ?, ?)
                    """,
                    (str(uuid_module.uuid4()), name, payload.get("address") or "",
                     payload.get("gstin") or ""),
                )
            elif kind == "companies":
                code = str(payload.get("code", "")).strip()
                name = str(payload.get("name", "")).strip()
                if not code or not name:
                    raise HTTPException(status_code=400, detail="Company code and name are required.")
                invoice_series = str(payload.get("invoice_series", "")).strip() or code
                conn.execute(
                    """
                    INSERT INTO wm_companies
                    (company_id, code, name, address, gstin, invoice_series)
                    VALUES (?, ?, ?, ?, ?, ?)
                    """,
                    (str(uuid_module.uuid4()), code, name, payload.get("address") or "",
                     payload.get("gstin") or "", invoice_series),
                )
            else:
                code = str(payload.get("code", "")).strip()
                name = str(payload.get("name", "")).strip()
                if not code or not name:
                    raise HTTPException(status_code=400, detail="Customer code and name are required.")
                conn.execute(
                    """
                    INSERT INTO wm_customers
                    (customer_id, code, name, address, gstin)
                    VALUES (?, ?, ?, ?, ?)
                    """,
                    (str(uuid_module.uuid4()), code, name, payload.get("address") or "",
                     payload.get("gstin") or ""),
                )
        except HTTPException:
            raise
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"Unable to save {kind[:-1]}: {exc}")
    return {"status": "created"}


@app.put("/api/master-data/{kind}/{record_id}")
def api_update_master_data(kind: str, record_id: str, payload: dict):
    tables = {
        "products": ("wm_products", "product_id", {
            "code": "code", "name": "name", "category": "category",
            "hsn_code": "hsn_code", "gst_rate": "gst_rate",
            "price": "price", "low_stock": "low_stock",
        }),
        "warehouses": ("wm_warehouses", "warehouse_id", {"code": "code", "name": "name"}),
        "suppliers": ("wm_suppliers", "supplier_id", {"name": "name", "address": "address", "gstin": "gstin"}),
        "companies": ("wm_companies", "company_id", {
            "code": "code", "name": "name", "address": "address",
            "gstin": "gstin", "invoice_series": "invoice_series",
        }),
        "customers": ("wm_customers", "customer_id", {
            "code": "code", "name": "name", "address": "address", "gstin": "gstin",
        }),
    }
    if kind not in tables:
        raise HTTPException(status_code=404, detail="Unknown master-data type.")
    table, id_column, fields = tables[kind]
    updates = []
    params = []
    for request_field, db_field in fields.items():
        if request_field not in payload:
            continue
        value = payload[request_field]
        if request_field in {"gst_rate", "price", "low_stock"}:
            value = float(value or 0)
        elif isinstance(value, str):
            value = value.strip()
        updates.append(f"{db_field} = ?")
        params.append(value)
    if not updates:
        raise HTTPException(status_code=400, detail="No editable fields supplied.")
    params.append(record_id)
    with db_session() as conn:
        cur = conn.execute(
            f"UPDATE {table} SET {', '.join(updates)} WHERE {id_column} = ?",
            params,
        )
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Record not found.")
    return {"status": "updated"}


@app.get("/api/dashboard/overview")
def api_dashboard_overview(
    file_id: Optional[str] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    warehouse: Optional[str] = None,
    party: Optional[str] = None,
    truck: Optional[str] = None,
    source_sheet: Optional[str] = None,
    canonical_source: Optional[CanonicalSourceMode] = None,
    date_mode: Optional[DateResolutionMode] = None,
    include_undated: bool = False,
    search: Optional[str] = None,
):
    filters = _filter_params_from_query(
        file_id=file_id,
        date_from=date_from,
        date_to=date_to,
        warehouse=warehouse,
        party=party,
        truck=truck,
        source_sheet=source_sheet,
        canonical_source=canonical_source,
        date_mode=date_mode,
        include_undated=include_undated,
        search=search,
    )
    with db_session() as conn:
        return get_dashboard_overview(conn, filters)


@app.get("/api/deliveries")
def api_deliveries(
    file_id: Optional[str] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    warehouse: Optional[str] = None,
    party: Optional[str] = None,
    truck: Optional[str] = None,
    source_sheet: Optional[str] = None,
    canonical_source: Optional[CanonicalSourceMode] = None,
    date_mode: Optional[DateResolutionMode] = None,
    include_undated: bool = False,
    search: Optional[str] = None,
    include_non_canonical: bool = False,
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=500),
    sort_by: str = "source_row",
    sort_dir: str = "asc",
):
    filters = _filter_params_from_query(
        file_id=file_id,
        date_from=date_from,
        date_to=date_to,
        warehouse=warehouse,
        party=party,
        truck=truck,
        source_sheet=source_sheet,
        canonical_source=canonical_source,
        date_mode=date_mode,
        include_undated=include_undated,
        search=search,
    )
    with db_session() as conn:
        return get_transactions(
            conn,
            filters,
            page=page,
            page_size=page_size,
            sort_by=sort_by,
            sort_dir=sort_dir,
            include_non_canonical=include_non_canonical,
        )


@app.get("/api/stock/movements")
def api_stock_movements(
    file_id: Optional[str] = None,
    sheet: Optional[str] = None,
    voucher_type: Optional[str] = None,
    product_name: Optional[str] = None,
    warehouse: Optional[str] = None,
    search: Optional[str] = None,
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=500),
):
    with db_session() as conn:
        return get_stock_movements(
            conn,
            file_id=file_id,
            sheet=sheet,
            voucher_type=voucher_type,
            product_name=product_name,
            warehouse=warehouse,
            search=search,
            page=page,
            page_size=page_size,
        )


@app.get("/api/governance")
def api_get_governance():
    with db_session() as conn:
        return get_governance_settings(conn).model_dump()


@app.put("/api/governance")
def api_update_governance(payload: GovernanceSettings):
    with db_session() as conn:
        saved = save_governance_settings(conn, payload, actor=payload.updated_by)
        conn.execute(
            """
            INSERT INTO audit_log (log_id, file_id, event_time, actor, action, details_json)
            VALUES (?, NULL, ?, ?, 'GOVERNANCE_UPDATED', ?)
            """,
            (
                str(uuid.uuid4()),
                dt.datetime.now(dt.timezone.utc).isoformat(),
                payload.updated_by,
                saved.model_dump_json(),
            ),
        )
        return saved.model_dump()


@app.post("/api/imports/inspect")
async def api_inspect_import(file: UploadFile = File(...)):
    raise HTTPException(
        status_code=410,
        detail="Excel imports are disabled; this application uses synthetic data.",
    )
    if not file.filename:
        raise HTTPException(status_code=400, detail="Missing filename.")
    safe_name = Path(file.filename).name
    if Path(safe_name).suffix.lower() != ".xlsx":
        raise HTTPException(
            status_code=400,
            detail="Only standard .xlsx workbooks are permitted (macros/.xlsm/other formats are rejected).",
        )

    staging_id = str(uuid.uuid4())
    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    staged_path = UPLOAD_DIR / f"{staging_id}__{safe_name}"

    size = 0
    with staged_path.open("wb") as out:
        while chunk := await file.read(65536):
            size += len(chunk)
            if size > MAX_UPLOAD_BYTES:
                out.close()
                staged_path.unlink(missing_ok=True)
                raise HTTPException(status_code=413, detail="Workbook exceeds 25 MB upload limit.")
            out.write(chunk)

    try:
        inspection = inspect_workbook(staged_path)
    except Exception as exc:
        staged_path.unlink(missing_ok=True)
        raise HTTPException(status_code=400, detail=f"Invalid or unreadable Excel workbook: {exc}")

    return {"staging_id": staging_id, "inspection": inspection}


def _find_staged_file(staging_id: str) -> Path:
    matches = list(UPLOAD_DIR.glob(f"{staging_id}__*"))
    if not matches:
        raise HTTPException(status_code=404, detail="Staged upload expired or not found.")
    return matches[0]


@app.post("/api/imports/validate")
def api_validate_import(req: ValidateImportRequest):
    raise HTTPException(
        status_code=410,
        detail="Excel imports are disabled; this application uses synthetic data.",
    )
    staged_path = _find_staged_file(req.staging_id)
    try:
        parsed = parse_and_validate_workbook(
            staged_path,
            canonical_source=req.canonical_source,
            date_mode=req.date_mode,
            net_weight_unit_confirmed=req.net_weight_unit_confirmed,
            column_mappings=req.column_mappings,
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Validation error: {exc}")

    with db_session() as conn:
        carry_preview = preview_carry_forward(conn, parsed)

    return {
        "staging_id": req.staging_id,
        "can_commit": parsed["can_commit"],
        "rows_read": parsed["rows_read"],
        "rows_accepted": parsed["rows_accepted"],
        "rows_flagged": parsed["rows_flagged"],
        "rows_rejected": parsed["rows_rejected"],
        "summary": parsed["summary"],
        "issues": parsed["issues"][:100],
        "arrivals_preview": parsed["arrivals"],
        "footers_preview": parsed["footers"],
        "carry_forward_preview": carry_preview,
    }


@app.post("/api/imports/commit")
def api_commit_import(req: CommitImportRequest):
    raise HTTPException(
        status_code=410,
        detail="Excel imports are disabled; this application uses synthetic data.",
    )
    staged_path = _find_staged_file(req.staging_id)
    original_name = staged_path.name.split("__", 1)[1] if "__" in staged_path.name else staged_path.name
    try:
        parsed = parse_and_validate_workbook(
            staged_path,
            canonical_source=req.canonical_source,
            date_mode=req.date_mode,
            net_weight_unit_confirmed=req.net_weight_unit_confirmed,
            column_mappings=req.column_mappings,
        )
        result = commit_parsed_workbook(
            parsed,
            filename=original_name,
            uploader=req.uploader,
            notes=req.notes,
        )
        with db_session() as conn:
            curr = get_governance_settings(conn)
            curr.canonical_source = req.canonical_source
            curr.date_mode = req.date_mode
            curr.net_weight_unit_confirmed = req.net_weight_unit_confirmed
            curr.updated_by = req.uploader
            save_governance_settings(conn, curr, actor=req.uploader)
        return result
    except Exception as exc:
        raise HTTPException(
            status_code=400,
            detail=f"Import failed and rolled back cleanly; last approved dataset remains untouched. Reason: {exc}",
        )


@app.post("/api/imports/{file_id}/activate")
def api_activate_import(file_id: str, actor: str = "Administrator"):
    with db_session() as conn:
        row = conn.execute("SELECT * FROM import_audit WHERE file_id = ?", (file_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Import version not found.")
        conn.execute("UPDATE import_audit SET is_active = 0 WHERE is_active = 1")
        conn.execute("UPDATE import_audit SET is_active = 1 WHERE file_id = ?", (file_id,))
        conn.execute(
            """
            INSERT INTO audit_log (log_id, file_id, event_time, actor, action, details_json)
            VALUES (?, ?, ?, ?, 'VERSION_ACTIVATED', ?)
            """,
            (
                str(uuid.uuid4()),
                file_id,
                dt.datetime.now(dt.timezone.utc).isoformat(),
                actor,
                json.dumps({"version_no": row["version_no"], "filename": row["filename"]}),
            ),
        )
    return {"status": "activated", "file_id": file_id}


@app.get("/api/imports/compare")
def api_compare_imports(file_id_a: str, file_id_b: str):
    with db_session() as conn:
        try:
            return compare_imports(conn, file_id_a, file_id_b)
        except ValueError as exc:
            raise HTTPException(status_code=404, detail=str(exc))


@app.get("/api/audit-log")
def api_audit_log():
    with db_session() as conn:
        rows = conn.execute("SELECT * FROM audit_log ORDER BY event_time DESC LIMIT 100").fetchall()
        return [
            {**dict(r), "details": json.loads(r["details_json"])}
            for r in rows
        ]


@app.get("/api/export/csv")
def api_export_csv(
    file_id: Optional[str] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    warehouse: Optional[str] = None,
    party: Optional[str] = None,
    truck: Optional[str] = None,
    source_sheet: Optional[str] = None,
    canonical_source: Optional[CanonicalSourceMode] = None,
    date_mode: Optional[DateResolutionMode] = None,
    include_undated: bool = False,
    search: Optional[str] = None,
):
    filters = _filter_params_from_query(
        file_id=file_id,
        date_from=date_from,
        date_to=date_to,
        warehouse=warehouse,
        party=party,
        truck=truck,
        source_sheet=source_sheet,
        canonical_source=canonical_source,
        date_mode=date_mode,
        include_undated=include_undated,
        search=search,
    )
    with db_session() as conn:
        csv_text, fname = export_deliveries_csv(conn, filters)
    return Response(
        content=csv_text,
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{fname}"'},
    )


@app.get("/api/export/xlsx")
def api_export_xlsx(
    file_id: Optional[str] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    warehouse: Optional[str] = None,
    party: Optional[str] = None,
    truck: Optional[str] = None,
    source_sheet: Optional[str] = None,
    canonical_source: Optional[CanonicalSourceMode] = None,
    date_mode: Optional[DateResolutionMode] = None,
    include_undated: bool = False,
    search: Optional[str] = None,
):
    filters = _filter_params_from_query(
        file_id=file_id,
        date_from=date_from,
        date_to=date_to,
        warehouse=warehouse,
        party=party,
        truck=truck,
        source_sheet=source_sheet,
        canonical_source=canonical_source,
        date_mode=date_mode,
        include_undated=include_undated,
        search=search,
    )
    with db_session() as conn:
        xlsx_bytes, fname = export_deliveries_xlsx(conn, filters)
    return StreamingResponse(
        iter([xlsx_bytes]),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{fname}"'},
    )


@app.get("/api/sales-dispatch/overview")
def api_sales_dispatch_overview(
    file_id: Optional[str] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    company: Optional[str] = None,
    warehouse: Optional[str] = None,
    status: Optional[str] = None,
    pending_reason: Optional[str] = None,
    search: Optional[str] = None,
    page: int = Query(1, ge=1),
    page_size: int = Query(30, ge=1, le=500),
):
    with db_session() as conn:
        return get_sales_dispatch_overview(
            conn,
            file_id=file_id or None,
            date_from=date_from or None,
            date_to=date_to or None,
            company=company or None,
            warehouse=warehouse or None,
            status=status or None,
            pending_reason=pending_reason or None,
            search=search or None,
            page=page,
            page_size=page_size,
        )


@app.post("/api/sales-dispatch/{review_id}/approve")
def api_sales_dispatch_approve(review_id: str, payload: ApproveAllocationRequest):
    with db_session() as conn:
        try:
            return approve_review(conn, review_id, payload)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))


@app.put("/api/sales-dispatch/{review_id}/edit")
def api_sales_dispatch_edit(review_id: str, payload: EditAllocationRequest):
    with db_session() as conn:
        try:
            return edit_review(conn, review_id, payload)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/sales-dispatch/{review_id}/reject")
def api_sales_dispatch_reject(review_id: str, payload: RejectAllocationRequest):
    with db_session() as conn:
        try:
            return reject_review(conn, review_id, payload)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/sales-dispatch/bulk-approve")
def api_sales_dispatch_bulk_approve(payload: BulkApproveSuggestionsRequest):
    with db_session() as conn:
        try:
            return bulk_approve_suggestions(conn, payload)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))


@app.get("/api/sales-dispatch/phase2-preview")
def api_sales_dispatch_phase2_preview(file_id: Optional[str] = None):
    """Read-only preview of approved Overall rows prepared for Phase 2 Excel column update (never modifies Excel)."""
    with db_session() as conn:
        data = get_sales_dispatch_overview(conn, file_id=file_id or None, status="APPROVED", page=1, page_size=1000)
        if data.get("empty"):
            return {"approved_rows": [], "excel_write_enabled": False}
        ready = [
            {
                "overall_source_row": r["overall_source_row"],
                "serial_no": r["serial_no"],
                "Warehouse": r["warehouse_display"],
                "Sales in company": r["company_display"],
                "Value": r["total_value"],
            }
            for r in data["workspace"]["rows"]
        ]
        return {"approved_rows": ready, "excel_write_enabled": False}


@app.post("/api/sales-dispatch/rematch")
def api_sales_dispatch_rematch(file_id: Optional[str] = None):
    with db_session() as conn:
        active = resolve_active_file(conn, file_id)
        if not active:
            raise HTTPException(status_code=404, detail="No active dataset found.")
        matched = rematch_pending_sales_dispatch(conn, active["file_id"])
        return {"rematched": matched, "file_id": active["file_id"]}


# ---------------------------------------------------------------------------
# FULL DASHBOARD DATA-ENTRY, OVERRIDES, DRAFT APPROVALS & ISSUE FIXES
# ---------------------------------------------------------------------------


@app.post("/api/arrivals/entries")
def api_create_arrival(payload: ArrivalEntryInput):
    with db_session() as conn:
        try:
            return create_arrival_entry(conn, payload)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))


@app.put("/api/arrivals/entries/{arrival_id}")
def api_update_arrival(arrival_id: str, payload: ArrivalEntryInput):
    with db_session() as conn:
        try:
            return update_arrival_entry(conn, arrival_id, payload)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))


@app.delete("/api/arrivals/entries/{arrival_id}")
def api_delete_arrival(arrival_id: str, actor: str = "Administrator", actor_role: str = "Administrator"):
    with db_session() as conn:
        try:
            return delete_or_revert_arrival(conn, arrival_id, actor=actor, actor_role=actor_role)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/stock/entries")
def api_create_stock(payload: StockEntryInput):
    with db_session() as conn:
        try:
            return create_stock_entry(conn, payload)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))


@app.put("/api/stock/entries/{movement_id}")
def api_update_stock(movement_id: str, payload: StockEntryInput):
    with db_session() as conn:
        try:
            return update_stock_entry(conn, movement_id, payload)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))


@app.delete("/api/stock/entries/{movement_id}")
def api_delete_stock(movement_id: str, actor: str = "Administrator", actor_role: str = "Administrator"):
    with db_session() as conn:
        try:
            return delete_or_revert_stock(conn, movement_id, actor=actor, actor_role=actor_role)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))


@app.get("/api/dispatch-requests")
def api_dispatch_requests():
    with db_session() as conn:
        requests = [dict(r) for r in conn.execute(
            "SELECT * FROM stock_dispatch_requests ORDER BY created_at DESC"
        ).fetchall()]
        for request in requests:
            request["trucks"] = [dict(r) for r in conn.execute(
                "SELECT * FROM stock_dispatch_trucks WHERE request_id=? ORDER BY created_at",
                (request["request_id"],),
            ).fetchall()]
        return {"requests": requests}


@app.post("/api/dispatch-requests/{request_id}/approve")
def api_approve_dispatch_request(request_id: str, payload: dict):
    approved_qty = float(payload.get("approved_qty", 0))
    if approved_qty <= 0:
        raise HTTPException(status_code=400, detail="Approved quantity must be greater than zero.")
    with db_session() as conn:
        request = conn.execute(
            "SELECT * FROM stock_dispatch_requests WHERE request_id=?", (request_id,)
        ).fetchone()
        if not request:
            raise HTTPException(status_code=404, detail="Dispatch request not found.")
        if approved_qty > float(request["requested_qty"]):
            raise HTTPException(status_code=400, detail="Approved quantity cannot exceed requested quantity.")
        now = dt.datetime.now(dt.timezone.utc).isoformat()
        conn.execute(
            """
            UPDATE stock_dispatch_requests
            SET approved_qty=?, status='APPROVED', approved_by=?, approved_at=?
            WHERE request_id=?
            """,
            (approved_qty, payload.get("actor", "Administrator"), now, request_id),
        )
    return {"status": "APPROVED", "approved_qty": approved_qty}


@app.post("/api/dispatch-requests/{request_id}/reject")
def api_reject_dispatch_request(request_id: str, payload: dict):
    with db_session() as conn:
        request = conn.execute(
            "SELECT * FROM stock_dispatch_requests WHERE request_id=?", (request_id,)
        ).fetchone()
        if not request:
            raise HTTPException(status_code=404, detail="Dispatch request not found.")
        conn.execute(
            "UPDATE stock_dispatch_requests SET status='REJECTED', approved_qty=0, approved_by=?, approved_at=? WHERE request_id=?",
            (payload.get("actor", "Administrator"), dt.datetime.now(dt.timezone.utc).isoformat(), request_id),
        )
    return {"status": "REJECTED"}


@app.post("/api/dispatch-requests/{request_id}/trucks")
def api_add_dispatch_truck(request_id: str, payload: dict):
    truck_no = str(payload.get("truck_no", "")).strip()
    planned_qty = float(payload.get("planned_qty", 0))
    if not truck_no or planned_qty <= 0:
        raise HTTPException(status_code=400, detail="Truck number and positive planned quantity are required.")
    with db_session() as conn:
        request = conn.execute(
            "SELECT * FROM stock_dispatch_requests WHERE request_id=?", (request_id,)
        ).fetchone()
        if not request:
            raise HTTPException(status_code=404, detail="Dispatch request not found.")
        planned_total = conn.execute(
            "SELECT COALESCE(SUM(planned_qty),0) FROM stock_dispatch_trucks WHERE request_id=?",
            (request_id,),
        ).fetchone()[0]
        if float(planned_total) + planned_qty > float(request["approved_qty"] or request["requested_qty"]):
            raise HTTPException(status_code=400, detail="Truck quantities exceed approved quantity.")
        dispatch_id = str(uuid.uuid4())
        dispatch_no = f"DSP-{dt.datetime.now().strftime('%Y%m%d-%H%M%S')}"
        conn.execute(
            """
            INSERT INTO stock_dispatch_trucks
            (dispatch_id, request_id, dispatch_no, truck_no, planned_qty, loaded_qty,
             dispatch_date, dispatch_time, exit_time, driver_name, reference_no, status, created_at)
            VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, 'PLANNED', ?)
            """,
            (
                dispatch_id, request_id, dispatch_no, truck_no, planned_qty,
                payload.get("dispatch_date"), payload.get("dispatch_time"),
                payload.get("exit_time"), payload.get("driver_name"),
                payload.get("reference_no"), dt.datetime.now(dt.timezone.utc).isoformat(),
            ),
        )
    return {"dispatch_id": dispatch_id, "dispatch_no": dispatch_no}


@app.post("/api/dispatch-trucks/{dispatch_id}/load")
def api_confirm_dispatch_loading(dispatch_id: str, payload: dict):
    with db_session() as conn:
        dispatch = conn.execute(
            "SELECT * FROM stock_dispatch_trucks WHERE dispatch_id=?", (dispatch_id,)
        ).fetchone()
        if not dispatch:
            raise HTTPException(status_code=404, detail="Truck dispatch not found.")
        if dispatch["status"] == "LOADED":
            raise HTTPException(status_code=400, detail="Loading has already been confirmed.")
        loaded_qty = float(payload.get("loaded_qty") or dispatch["planned_qty"])
        if loaded_qty <= 0:
            raise HTTPException(status_code=400, detail="Loaded quantity must be greater than zero.")
        if loaded_qty > float(dispatch["planned_qty"]):
            raise HTTPException(status_code=400, detail="Loaded quantity cannot exceed planned quantity.")
        conn.execute(
            "UPDATE stock_dispatch_trucks SET loaded_qty=?, status='LOADED' WHERE dispatch_id=?",
            (loaded_qty, dispatch_id),
        )
        conn.execute(
            """
            UPDATE stock_dispatch_requests
            SET dispatched_qty = (
                SELECT COALESCE(SUM(loaded_qty),0)
                FROM stock_dispatch_trucks
                WHERE request_id=stock_dispatch_requests.request_id
            )
            WHERE request_id=?
            """,
            (dispatch["request_id"],),
        )
        request = conn.execute(
            "SELECT * FROM stock_dispatch_requests WHERE request_id=?",
            (dispatch["request_id"],),
        ).fetchone()
        warehouse_id = "NEW SRS 3"
        warehouse_text = str(request["warehouse_id"] or "")
        if "1A" in warehouse_text.upper():
            warehouse_id = "OLD SRS 1A" if "OLD" in warehouse_text.upper() else "NEW SRS 1A"
        sales_company = "Shadiram" if "SHAD" in str(request["company_name"]).upper() else "SRS"
        dispatch_date = str(dispatch["dispatch_date"] or dt.date.today().isoformat())
        create_delivery_entry(
            conn,
            DeliveryEntryInput(
                file_id=request["file_id"],
                delivery_date=dispatch_date,
                warehouse_id=warehouse_id,
                party_name=request["customer_name"],
                truck_no=dispatch["truck_no"],
                bag_count=0,
                net_weight=loaded_qty,
                sales_company=sales_company,
                notes=(
                    f"Created from approved Stock Out request {request['request_no']} / {dispatch['dispatch_no']}; "
                    f"Truck {dispatch['truck_no']}; Dispatch time {dispatch['dispatch_time'] or '-'}; "
                    f"Exit time {dispatch['exit_time'] or '-'}"
                ),
                actor="Administrator",
                actor_role="Administrator",
            ),
        )
    return {"status": "LOADED", "loaded_qty": loaded_qty}


@app.put("/api/dispatch-trucks/{dispatch_id}")
def api_update_dispatch_truck(dispatch_id: str, payload: dict):
    truck_no = str(payload.get("truck_no", "")).strip()
    planned_qty = float(payload.get("planned_qty", 0))
    if not truck_no or planned_qty <= 0:
        raise HTTPException(status_code=400, detail="Truck number and positive planned quantity are required.")
    with db_session() as conn:
        dispatch = conn.execute(
            "SELECT * FROM stock_dispatch_trucks WHERE dispatch_id=?", (dispatch_id,)
        ).fetchone()
        if not dispatch:
            raise HTTPException(status_code=404, detail="Truck dispatch not found.")
        request = conn.execute(
            "SELECT * FROM stock_dispatch_requests WHERE request_id=?",
            (dispatch["request_id"],),
        ).fetchone()
        if not request:
            raise HTTPException(status_code=404, detail="Dispatch request not found.")

        planned_total = conn.execute(
            """
            SELECT COALESCE(SUM(planned_qty),0)
            FROM stock_dispatch_trucks
            WHERE request_id=? AND dispatch_id != ?
            """,
            (dispatch["request_id"], dispatch_id),
        ).fetchone()[0]
        if float(planned_total) + planned_qty > float(request["approved_qty"] or request["requested_qty"]):
            raise HTTPException(status_code=400, detail="Truck quantities exceed approved quantity.")

        if dispatch["status"] == "LOADED":
            conn.execute(
                """
                UPDATE stock_dispatch_trucks
                SET truck_no=?, planned_qty=?, loaded_qty=?, dispatch_date=?,
                    dispatch_time=?, exit_time=?
                WHERE dispatch_id=?
                """,
                (
                    truck_no, planned_qty, planned_qty,
                    payload.get("dispatch_date") or dispatch["dispatch_date"],
                    payload.get("dispatch_time") or dispatch["dispatch_time"],
                    payload.get("exit_time") or dispatch["exit_time"],
                    dispatch_id,
                ),
            )
            conn.execute(
                """
                UPDATE stock_dispatch_requests
                SET dispatched_qty = (
                    SELECT COALESCE(SUM(loaded_qty),0)
                    FROM stock_dispatch_trucks
                    WHERE request_id=stock_dispatch_requests.request_id
                )
                WHERE request_id=?
                """,
                (dispatch["request_id"],),
            )
            truck_canonical = truck_no.upper()
            conn.execute(
                """
                INSERT OR IGNORE INTO dim_truck
                (truck_id, file_id, canonical_plate, raw_aliases_json, active_status)
                VALUES (?, ?, ?, '[]', 1)
                """,
                (str(uuid.uuid4()), request["file_id"], truck_canonical),
            )
            conn.execute(
                """
                UPDATE fact_delivery
                SET truck_no_raw=?, truck_canonical=?, net_weight=?,
                    effective_date_strict=COALESCE(?, effective_date_strict),
                    effective_date_merged=COALESCE(?, effective_date_merged),
                    raw_date=COALESCE(?, raw_date),
                    merged_cell_date=COALESCE(?, merged_cell_date),
                    notes=?
                WHERE file_id=? AND notes LIKE ?
                """,
                (
                    truck_no, truck_canonical, planned_qty,
                    payload.get("dispatch_date"), payload.get("dispatch_date"),
                    payload.get("dispatch_date"), payload.get("dispatch_date"),
                    (
                        f"Created from approved Stock Out request {request['request_no']} / "
                        f"{dispatch['dispatch_no']}; Truck {truck_no}; "
                        f"Dispatch time {payload.get('dispatch_time') or dispatch['dispatch_time'] or '-'}; "
                        f"Exit time {payload.get('exit_time') or dispatch['exit_time'] or '-'}"
                    ),
                    request["file_id"], f"%{dispatch['dispatch_no']}%",
                ),
            )
        else:
            conn.execute(
                """
                UPDATE stock_dispatch_trucks
                SET truck_no=?, planned_qty=?, dispatch_date=?, dispatch_time=?, exit_time=?
                WHERE dispatch_id=?
                """,
                (
                    truck_no, planned_qty, payload.get("dispatch_date") or dispatch["dispatch_date"],
                    payload.get("dispatch_time") or dispatch["dispatch_time"],
                    payload.get("exit_time") or dispatch["exit_time"],
                    dispatch_id,
                ),
            )
    return {"status": "UPDATED"}


@app.post("/api/deliveries/entries")
def api_create_delivery(payload: DeliveryEntryInput):
    with db_session() as conn:
        try:
            return create_delivery_entry(conn, payload)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))


@app.put("/api/deliveries/entries/{delivery_id}")
def api_update_delivery(delivery_id: str, payload: DeliveryEntryInput):
    with db_session() as conn:
        try:
            return update_delivery_entry(conn, delivery_id, payload)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))


@app.delete("/api/deliveries/entries/{delivery_id}")
def api_delete_delivery(delivery_id: str, actor: str = "Administrator", actor_role: str = "Administrator"):
    with db_session() as conn:
        try:
            return delete_or_revert_delivery(conn, delivery_id, actor=actor, actor_role=actor_role)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))


@app.get("/api/data-entry/pending")
def api_list_pending_entries(file_id: Optional[str] = None):
    with db_session() as conn:
        return list_pending_entries(conn, file_id=file_id or None)


@app.post("/api/data-entry/{entity_type}/{target_id}/approve")
def api_approve_draft(entity_type: str, target_id: str, payload: DraftApprovalAction):
    with db_session() as conn:
        try:
            return approve_draft_entity(conn, entity_type, target_id, payload)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/data-entry/{entity_type}/{target_id}/reject")
def api_reject_draft(entity_type: str, target_id: str, payload: DraftApprovalAction):
    with db_session() as conn:
        try:
            return reject_draft_entity(conn, entity_type, target_id, payload)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/issues/{issue_id}/resolve")
def api_resolve_issue(issue_id: str, payload: IssueResolveInput):
    with db_session() as conn:
        try:
            return resolve_validation_issue(conn, issue_id, payload)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/issues/{issue_id}/reopen")
def api_reopen_issue(issue_id: str, actor: str = "Administrator", actor_role: str = "Administrator"):
    with db_session() as conn:
        try:
            return reopen_validation_issue(conn, issue_id, actor=actor, actor_role=actor_role)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))


# Serve built frontend SPA when available
FRONTEND_DIST = WORKSPACE_ROOT / "frontend" / "dist"
if FRONTEND_DIST.exists():
    app.mount("/assets", StaticFiles(directory=str(FRONTEND_DIST / "assets")), name="assets")

    @app.get("/{full_path:path}")
    def serve_spa(full_path: str):
        if full_path.startswith("api/"):
            raise HTTPException(status_code=404, detail="API route not found")
        target = FRONTEND_DIST / full_path
        if full_path and target.exists() and target.is_file():
            return FileResponse(str(target))
        return FileResponse(str(FRONTEND_DIST / "index.html"))
