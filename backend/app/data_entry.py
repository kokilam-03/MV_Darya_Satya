from __future__ import annotations

import datetime as dt
import json
import re
import sqlite3
import uuid
from typing import Any, Optional

from .analytics import resolve_active_file
from .models import (
    ArrivalEntryInput,
    DeliveryEntryInput,
    DraftApprovalAction,
    IssueResolveInput,
    StockEntryInput,
)
from .sales_dispatch import (
    rematch_pending_sales_dispatch,
    sync_delivery_to_sales_dispatch,
)

WH_INFO: dict[str, dict[str, str]] = {
    "NEW SRS 3": {"sheet": "New SRS -3", "raw": "New SRS -3", "display": "New SRS - 3"},
    "NEW SRS 1A": {"sheet": "New SRS -1A", "raw": "New SRS -1A", "display": "New SRS - 1A"},
    "OLD SRS 1A": {"sheet": "Old SRS -1A", "raw": "Old SRS -1A", "display": "Old SRS - 1A"},
}

STOCK_COMPANY_SHEET: dict[str, str] = {
    "SRS": "SRS stock summary",
    "Shadiram": "Shadiram stock summary",
}

PUBLISH_ROLES = {"Administrator", "Accounts / Stock"}
FINANCIAL_ROLES = {"Administrator", "Accounts / Stock", "Management"}


def _now_iso() -> str:
    return dt.datetime.now(dt.timezone.utc).isoformat()


def _collapse_upper(val: str) -> str:
    return " ".join(val.strip().upper().split())


def _normalize_date(raw: Optional[str]) -> str:
    s = (raw or "").strip()
    if not s:
        raise ValueError("Date is required.")
    m_iso = re.match(r"^(\d{4})-(\d{1,2})-(\d{1,2})$", s)
    if m_iso:
        y, m, d = int(m_iso.group(1)), int(m_iso.group(2)), int(m_iso.group(3))
    else:
        m_dmy = re.match(r"^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$", s)
        if not m_dmy:
            raise ValueError(f"Invalid date '{s}'. Use YYYY-MM-DD or DD-MM-YYYY format.")
        d, m, y = int(m_dmy.group(1)), int(m_dmy.group(2)), int(m_dmy.group(3))
    if y < 2020 or y > 2035:
        raise ValueError(f"Year {y} is outside the permitted operational range (2020–2035).")
    try:
        parsed = dt.date(y, m, d)
    except ValueError as exc:
        raise ValueError(f"Invalid calendar date '{s}': {exc}")
    return parsed.strftime("%Y-%m-%d")


def _ensure_dim_date(conn: sqlite3.Connection, date_key: str) -> None:
    d = dt.datetime.strptime(date_key, "%Y-%m-%d").date()
    week_start = (d - dt.timedelta(days=d.weekday())).strftime("%Y-%m-%d")
    qtr = f"Q{((d.month - 1) // 3) + 1} {d.year}"
    conn.execute(
        """
        INSERT OR IGNORE INTO dim_date (date_key, day, month, month_label, quarter, year, week_start)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        (date_key, d.day, d.month, d.strftime("%b %Y"), qtr, d.year, week_start),
    )


def _ensure_dim_party(conn: sqlite3.Connection, file_id: str, raw_name: str) -> str:
    canon = _collapse_upper(raw_name)
    if not canon:
        raise ValueError("Customer / party name cannot be blank.")
    conn.execute(
        """
        INSERT OR IGNORE INTO dim_party (party_id, file_id, canonical_name, raw_aliases_json, active_status)
        VALUES (?, ?, ?, ?, 1)
        """,
        (f"{file_id}::P::{canon}", file_id, canon, json.dumps([raw_name.strip()])),
    )
    return canon


def _ensure_dim_truck(conn: sqlite3.Connection, file_id: str, raw_plate: str) -> str:
    canon = _collapse_upper(raw_plate)
    if not canon:
        raise ValueError("Truck number cannot be blank.")
    conn.execute(
        """
        INSERT OR IGNORE INTO dim_truck (truck_id, file_id, canonical_plate, raw_aliases_json, active_status)
        VALUES (?, ?, ?, ?, 1)
        """,
        (f"{file_id}::T::{canon}", file_id, canon, json.dumps([raw_plate.strip()])),
    )
    return canon


def _resolve_publish_mode(actor_role: str, save_as_draft: bool) -> str:
    if actor_role == "Management":
        raise ValueError(
            "Management role is read-only. Switch to Administrator, Accounts / Stock, or Operations to enter data."
        )
    if actor_role not in PUBLISH_ROLES:
        return "PENDING_APPROVAL"
    return "PENDING_APPROVAL" if save_as_draft else "APPROVED"


def _require_approver(actor_role: str) -> None:
    if actor_role not in PUBLISH_ROLES:
        raise ValueError("Only Administrator or Accounts / Stock roles can approve or reject entries.")


def _log_audit(
    conn: sqlite3.Connection,
    file_id: Optional[str],
    actor: str,
    action: str,
    details: dict[str, Any],
) -> None:
    conn.execute(
        """
        INSERT INTO audit_log (log_id, file_id, event_time, actor, action, details_json)
        VALUES (?, ?, ?, ?, ?, ?)
        """,
        (str(uuid.uuid4()), file_id, _now_iso(), actor, action, json.dumps(details)),
    )


def _next_manual_source_row(conn: sqlite3.Connection, table: str, file_id: str, sheet: str) -> int:
    row = conn.execute(
        f"SELECT COALESCE(MAX(source_row), 0) AS mx FROM {table} WHERE file_id = ? AND source_sheet = ?",
        (file_id, sheet),
    ).fetchone()
    return max(1000, int(row["mx"]) + 1)


def _next_serial_no(conn: sqlite3.Connection, file_id: str) -> int:
    row = conn.execute(
        "SELECT COALESCE(MAX(serial_no), 0) AS mx FROM fact_delivery WHERE file_id = ?",
        (file_id,),
    ).fetchone()
    return int(row["mx"] or 0) + 1


# ---------------------------------------------------------------------------
# PORT ARRIVALS CRUD & OVERRIDES
# ---------------------------------------------------------------------------


def _recompute_warehouse_linked_qty(conn: sqlite3.Connection, file_id: str, warehouse_id: str) -> float:
    row = conn.execute(
        """
        SELECT COALESCE(SUM(net_weight), 0.0) AS s
        FROM fact_delivery
        WHERE file_id = ? AND warehouse_id = ? AND is_canonical_wh = 1
          AND validation_status != 'REJECTED' AND is_voided = 0 AND approval_status = 'APPROVED'
        """,
        (file_id, warehouse_id),
    ).fetchone()
    return round(float(row["s"] or 0.0), 4)


def create_arrival_entry(conn: sqlite3.Connection, req: ArrivalEntryInput) -> dict[str, Any]:
    audit = resolve_active_file(conn, req.file_id)
    if not audit:
        raise ValueError("No active workbook dataset found.")
    fid = audit["file_id"]
    status = _resolve_publish_mode(req.actor_role, req.save_as_draft)
    now_iso = _now_iso()

    godown = round(float(req.godown_qty), 4)
    surveyor = round(float(req.surveyor_qty), 4) if req.surveyor_qty is not None else godown
    bl_q = round(float(req.bl_qty), 4) if req.bl_qty is not None else None
    linked_q = _recompute_warehouse_linked_qty(conn, fid, req.warehouse_id)
    gd_vs_sv = round(godown - surveyor, 4)
    gd_vs_lk = round(godown - linked_q, 4)

    arrival_id = str(uuid.uuid4())
    src_row = _next_manual_source_row(conn, "fact_arrival", fid, "Manual Entries")

    conn.execute(
        """
        INSERT INTO fact_arrival (
            arrival_id, file_id, source_sheet, source_row, period_raw, period_start, period_end,
            warehouse_id, warehouse_raw, godown_qty, surveyor_qty, linked_delivery_qty,
            linked_formula, recomputed_linked_qty, bl_qty, bl_split_note,
            godown_vs_surveyor, godown_vs_linked, quantity_unit, validation_status, notes,
            entry_source, approval_status, is_voided, created_by, created_at, approved_by, approved_at
        ) VALUES (?, ?, 'Manual Entries', ?, ?, NULL, NULL, ?, ?, ?, ?, ?, 'Dashboard Manual Entry', ?, ?, ?, ?, ?, 'MT', 'ACCEPTED', ?, 'MANUAL_DASHBOARD', ?, 0, ?, ?, ?, ?)
        """,
        (
            arrival_id, fid, src_row, req.period_raw.strip(), req.warehouse_id,
            WH_INFO[req.warehouse_id]["raw"], godown, surveyor, linked_q, linked_q,
            bl_q, None, gd_vs_sv, gd_vs_lk, req.notes, status, req.actor, now_iso,
            req.actor if status == "APPROVED" else None,
            now_iso if status == "APPROVED" else None,
        ),
    )
    _log_audit(
        conn, fid, req.actor, "ARRIVAL_CREATED",
        {"arrival_id": arrival_id, "warehouse_id": req.warehouse_id, "godown_qty": godown, "approval_status": status},
    )
    return {"arrival_id": arrival_id, "approval_status": status, "entry_source": "MANUAL_DASHBOARD"}


def _apply_arrival_update(
    conn: sqlite3.Connection,
    row: sqlite3.Row,
    payload: dict[str, Any],
    actor: str,
) -> dict[str, Any]:
    fid = row["file_id"]
    now_iso = _now_iso()
    raw_snap = row["raw_snapshot_json"]
    next_source = row["entry_source"]
    if row["entry_source"] == "EXCEL_IMPORT" and not raw_snap:
        raw_snap = json.dumps({
            "period_raw": row["period_raw"],
            "warehouse_id": row["warehouse_id"],
            "godown_qty": row["godown_qty"],
            "surveyor_qty": row["surveyor_qty"],
            "bl_qty": row["bl_qty"],
            "notes": row["notes"],
        })
        next_source = "DASHBOARD_OVERRIDE"

    wh_id = payload["warehouse_id"]
    godown = round(float(payload["godown_qty"]), 4)
    surveyor = round(float(payload["surveyor_qty"]), 4) if payload.get("surveyor_qty") is not None else godown
    bl_q = round(float(payload["bl_qty"]), 4) if payload.get("bl_qty") is not None else row["bl_qty"]
    linked_q = row["linked_delivery_qty"]
    if linked_q is None:
        linked_q = _recompute_warehouse_linked_qty(conn, fid, wh_id)
    gd_vs_sv = round(godown - surveyor, 4)
    gd_vs_lk = round(godown - float(linked_q), 4) if linked_q is not None else None

    conn.execute(
        """
        UPDATE fact_arrival
        SET period_raw = ?, warehouse_id = ?, warehouse_raw = ?, godown_qty = ?,
            surveyor_qty = ?, bl_qty = ?, godown_vs_surveyor = ?, godown_vs_linked = ?,
            notes = ?, entry_source = ?, approval_status = 'APPROVED',
            raw_snapshot_json = ?, approved_by = ?, approved_at = ?
        WHERE arrival_id = ?
        """,
        (
            payload["period_raw"].strip(), wh_id, WH_INFO[wh_id]["raw"], godown,
            surveyor, bl_q, gd_vs_sv, gd_vs_lk, payload.get("notes"),
            next_source, raw_snap, actor, now_iso, row["arrival_id"],
        ),
    )
    _log_audit(
        conn, fid, actor, "ARRIVAL_UPDATED",
        {"arrival_id": row["arrival_id"], "entry_source": next_source, "godown_qty": godown, "surveyor_qty": surveyor},
    )
    return {"arrival_id": row["arrival_id"], "approval_status": "APPROVED", "entry_source": next_source}


def update_arrival_entry(conn: sqlite3.Connection, arrival_id: str, req: ArrivalEntryInput) -> dict[str, Any]:
    row = conn.execute("SELECT * FROM fact_arrival WHERE arrival_id = ? AND is_voided = 0", (arrival_id,)).fetchone()
    if not row:
        raise ValueError("Arrival record not found.")
    next_status = _resolve_publish_mode(req.actor_role, req.save_as_draft)
    payload = {
        "warehouse_id": req.warehouse_id,
        "period_raw": req.period_raw,
        "godown_qty": req.godown_qty,
        "surveyor_qty": req.surveyor_qty,
        "bl_qty": req.bl_qty,
        "notes": req.notes,
    }
    if next_status == "PENDING_APPROVAL":
        if row["approval_status"] == "PENDING_APPROVAL" and row["entry_source"] == "MANUAL_DASHBOARD":
            godown = round(float(req.godown_qty), 4)
            surveyor = round(float(req.surveyor_qty), 4) if req.surveyor_qty is not None else godown
            conn.execute(
                """
                UPDATE fact_arrival
                SET period_raw = ?, warehouse_id = ?, warehouse_raw = ?, godown_qty = ?,
                    surveyor_qty = ?, bl_qty = ?, godown_vs_surveyor = ?, notes = ?
                WHERE arrival_id = ?
                """,
                (
                    req.period_raw.strip(), req.warehouse_id, WH_INFO[req.warehouse_id]["raw"],
                    godown, surveyor, req.bl_qty, round(godown - surveyor, 4), req.notes, arrival_id,
                ),
            )
            return {"arrival_id": arrival_id, "approval_status": "PENDING_APPROVAL", "entry_source": "MANUAL_DASHBOARD"}
        edit_id = str(uuid.uuid4())
        conn.execute(
            """
            INSERT INTO pending_record_edit (
                edit_id, file_id, entity_type, target_id, action, payload_json,
                original_snapshot_json, status, submitted_by, submitted_role, submitted_at, notes
            ) VALUES (?, ?, 'arrival', ?, 'UPDATE', ?, ?, 'PENDING_APPROVAL', ?, ?, ?, ?)
            """,
            (
                edit_id, row["file_id"], arrival_id, json.dumps(payload),
                json.dumps({"godown_qty": row["godown_qty"], "surveyor_qty": row["surveyor_qty"], "period_raw": row["period_raw"]}),
                req.actor, req.actor_role, _now_iso(), req.notes,
            ),
        )
        _log_audit(conn, row["file_id"], req.actor, "DRAFT_EDIT_SUBMITTED", {"entity": "arrival", "target_id": arrival_id, "edit_id": edit_id})
        return {"arrival_id": arrival_id, "edit_id": edit_id, "approval_status": "PENDING_APPROVAL", "mode": "DRAFT_EDIT"}

    return _apply_arrival_update(conn, row, payload, req.actor)


def delete_or_revert_arrival(conn: sqlite3.Connection, arrival_id: str, actor: str, actor_role: str) -> dict[str, Any]:
    row = conn.execute("SELECT * FROM fact_arrival WHERE arrival_id = ? AND is_voided = 0", (arrival_id,)).fetchone()
    if not row:
        raise ValueError("Arrival record not found.")
    if row["approval_status"] != "PENDING_APPROVAL":
        _require_approver(actor_role)

    if row["raw_snapshot_json"]:
        snap = json.loads(row["raw_snapshot_json"])
        gd = snap["godown_qty"]
        sv = snap["surveyor_qty"]
        linked = row["linked_delivery_qty"]
        conn.execute(
            """
            UPDATE fact_arrival
            SET period_raw = ?, warehouse_id = ?, warehouse_raw = ?, godown_qty = ?,
                surveyor_qty = ?, bl_qty = ?, godown_vs_surveyor = ?, godown_vs_linked = ?,
                notes = ?, entry_source = 'EXCEL_IMPORT', raw_snapshot_json = NULL
            WHERE arrival_id = ?
            """,
            (
                snap["period_raw"], snap["warehouse_id"], WH_INFO.get(snap["warehouse_id"], {}).get("raw", snap["warehouse_id"]),
                gd, sv, snap["bl_qty"],
                round((gd or 0.0) - (sv or 0.0), 4),
                round((gd or 0.0) - (linked or 0.0), 4) if linked is not None else None,
                snap["notes"], arrival_id,
            ),
        )
        _log_audit(conn, row["file_id"], actor, "ARRIVAL_OVERRIDE_REVERTED", {"arrival_id": arrival_id})
        return {"status": "REVERTED_TO_EXCEL", "arrival_id": arrival_id}

    if row["entry_source"] == "EXCEL_IMPORT":
        raise ValueError("Original Excel baseline rows cannot be deleted; edit to override or revert edits instead.")

    conn.execute("UPDATE fact_arrival SET is_voided = 1 WHERE arrival_id = ?", (arrival_id,))
    _log_audit(conn, row["file_id"], actor, "ARRIVAL_VOIDED", {"arrival_id": arrival_id})
    return {"status": "VOIDED", "arrival_id": arrival_id}


# ---------------------------------------------------------------------------
# COMPANY STOCK MOVEMENTS CRUD & OVERRIDES
# ---------------------------------------------------------------------------


def _resolve_stock_qty_and_val(req: StockEntryInput) -> tuple[float, Optional[float]]:
    if req.actor_role == "Operations" and (req.rate is not None or req.total_value is not None):
        raise ValueError("Operations role cannot enter financial INR rates or values.")
    qty = round(float(req.qty), 3)
    val: Optional[float] = None
    if req.total_value is not None:
        val = round(float(req.total_value), 2)
    elif req.rate is not None:
        val = round(qty * float(req.rate), 2)
    return qty, val


def _company_display_name(conn: sqlite3.Connection, file_id: str, sheet_name: str, company: str) -> str:
    row = conn.execute(
        "SELECT company_name FROM fact_stock_movement WHERE file_id = ? AND source_sheet = ? LIMIT 1",
        (file_id, sheet_name),
    ).fetchone()
    return row["company_name"] if row else company


def create_stock_entry(conn: sqlite3.Connection, req: StockEntryInput) -> dict[str, Any]:
    audit = resolve_active_file(conn, req.file_id)
    if not audit:
        raise ValueError("No active workbook dataset found.")
    fid = audit["file_id"]
    status = _resolve_publish_mode(req.actor_role, req.save_as_draft)
    m_date = _normalize_date(req.movement_date)
    _ensure_dim_date(conn, m_date)
    qty, val = _resolve_stock_qty_and_val(req)
    now_iso = _now_iso()

    sheet = STOCK_COMPANY_SHEET[req.stock_company]
    comp_name = _company_display_name(conn, fid, sheet, req.stock_company)
    v_no = (req.voucher_no or "").strip() or f"MAN-{dt.datetime.now().strftime('%m%d%H%M')}"
    part = _collapse_upper(req.particulars)
    prod = (req.product_name or "Yellow Peas").strip() or "Yellow Peas"
    wh_disp = WH_INFO[req.warehouse_id]["display"] if req.warehouse_id else None

    if req.movement_type == "OUTWARD":
        scope_clauses = ["file_id = ?", "source_sheet = ?", "section_type = 'STOCK_REGISTER'",
                         "row_role = 'TRANSACTION'", "is_voided = 0", "approval_status != 'REJECTED'"]
        scope_params: list[Any] = [fid, sheet]
        if wh_disp:
            wh_meta = WH_INFO[req.warehouse_id]
            warehouse_variants = list(dict.fromkeys([
                req.warehouse_id,
                wh_meta["raw"],
                wh_disp,
            ]))
            scope_clauses.append(
                f"warehouse_id IN ({','.join('?' for _ in warehouse_variants)})"
            )
            scope_params.extend(warehouse_variants)
        balance = conn.execute(
            f"""
            SELECT COALESCE(SUM(COALESCE(inward_qty,0)),0)
                   - COALESCE(SUM(COALESCE(outward_qty,0)),0) AS available
            FROM fact_stock_movement
            WHERE {' AND '.join(scope_clauses)}
            """,
            scope_params,
        ).fetchone()["available"]
        if qty > float(balance or 0):
            raise ValueError(
                f"Stock Out not allowed: only {float(balance or 0):,.2f} MT is available "
                f"for {req.stock_company}" + (f" in {wh_disp}" if wh_disp else "") + "."
            )

    created_ids: list[str] = []

    if req.movement_type == "TRANSFER":
        target_comp = req.target_company or ("Shadiram" if req.stock_company == "SRS" else "SRS")
        target_sheet = STOCK_COMPANY_SHEET[target_comp]
        target_comp_name = _company_display_name(conn, fid, target_sheet, target_comp)
        vtype = (req.voucher_type or "").strip() or "Stock Journal"

        out_id = str(uuid.uuid4())
        in_id = str(uuid.uuid4())
        conn.execute(
            """
            INSERT INTO fact_stock_movement (
                movement_id, file_id, source_sheet, source_row, section_type, company_name,
                movement_date, particulars_raw, particulars, voucher_type, voucher_no, row_role,
                inward_qty, inward_value, outward_qty, outward_value, closing_qty, closing_value,
                quantity_unit, value_currency, product_name, validation_status, validation_flags_json,
                warehouse_id, entry_source, approval_status, is_voided, notes,
                created_by, created_at, approved_by, approved_at
            ) VALUES (?, ?, ?, ?, 'STOCK_REGISTER', ?, ?, ?, ?, ?, ?, 'TRANSACTION', NULL, NULL, ?, ?, NULL, NULL, 'MT', 'INR', ?, 'ACCEPTED', '[]', ?, 'MANUAL_DASHBOARD', ?, 0, ?, ?, ?, ?, ?)
            """,
            (
                out_id, fid, sheet, _next_manual_source_row(conn, "fact_stock_movement", fid, sheet),
                comp_name, m_date, req.particulars.strip(), f"TRANSFER TO {target_comp}: {part}", vtype, v_no,
                qty, val, prod, wh_disp, status, req.notes, req.actor, now_iso,
                req.actor if status == "APPROVED" else None, now_iso if status == "APPROVED" else None,
            ),
        )
        conn.execute(
            """
            INSERT INTO fact_stock_movement (
                movement_id, file_id, source_sheet, source_row, section_type, company_name,
                movement_date, particulars_raw, particulars, voucher_type, voucher_no, row_role,
                inward_qty, inward_value, outward_qty, outward_value, closing_qty, closing_value,
                quantity_unit, value_currency, product_name, validation_status, validation_flags_json,
                warehouse_id, entry_source, approval_status, is_voided, notes,
                created_by, created_at, approved_by, approved_at
            ) VALUES (?, ?, ?, ?, 'STOCK_REGISTER', ?, ?, ?, ?, ?, ?, 'TRANSACTION', ?, ?, NULL, NULL, NULL, NULL, 'MT', 'INR', ?, 'ACCEPTED', '[]', ?, 'MANUAL_DASHBOARD', ?, 0, ?, ?, ?, ?, ?)
            """,
            (
                in_id, fid, target_sheet, _next_manual_source_row(conn, "fact_stock_movement", fid, target_sheet),
                target_comp_name, m_date, req.particulars.strip(), f"TRANSFER FROM {req.stock_company}: {part}", vtype, v_no,
                qty, val, prod, wh_disp, status, req.notes, req.actor, now_iso,
                req.actor if status == "APPROVED" else None, now_iso if status == "APPROVED" else None,
            ),
        )
        created_ids.extend([out_id, in_id])
    else:
        is_in = req.movement_type == "INWARD"
        vtype = (req.voucher_type or "").strip() or ("Purchase" if is_in else "Sales")
        mov_id = str(uuid.uuid4())
        conn.execute(
            """
            INSERT INTO fact_stock_movement (
                movement_id, file_id, source_sheet, source_row, section_type, company_name,
                movement_date, particulars_raw, particulars, voucher_type, voucher_no, row_role,
                inward_qty, inward_value, outward_qty, outward_value, closing_qty, closing_value,
                quantity_unit, value_currency, product_name, validation_status, validation_flags_json,
                warehouse_id, entry_source, approval_status, is_voided, notes,
                created_by, created_at, approved_by, approved_at
            ) VALUES (?, ?, ?, ?, 'STOCK_REGISTER', ?, ?, ?, ?, ?, ?, 'TRANSACTION', ?, ?, ?, ?, NULL, NULL, 'MT', 'INR', ?, 'ACCEPTED', '[]', ?, 'MANUAL_DASHBOARD', ?, 0, ?, ?, ?, ?, ?)
            """,
            (
                mov_id, fid, sheet, _next_manual_source_row(conn, "fact_stock_movement", fid, sheet),
                comp_name, m_date, req.particulars.strip(), part, vtype, v_no,
                qty if is_in else None, val if is_in else None,
                None if is_in else qty, None if is_in else val,
                prod, wh_disp, status, req.notes, req.actor, now_iso,
                req.actor if status == "APPROVED" else None, now_iso if status == "APPROVED" else None,
            ),
        )
        created_ids.append(mov_id)

    rematched = 0
    if status == "APPROVED" and req.movement_type in ("OUTWARD", "TRANSFER"):
        rematched = rematch_pending_sales_dispatch(conn, fid)

    _log_audit(
        conn, fid, req.actor, "STOCK_ENTRY_CREATED",
        {
            "movement_ids": created_ids,
            "stock_company": req.stock_company,
            "movement_type": req.movement_type,
            "qty": qty,
            "value": val,
            "approval_status": status,
            "sales_rematched": rematched,
        },
    )
    if req.movement_type == "OUTWARD":
        movement_id = created_ids[0] if created_ids else None
        request_id = str(uuid.uuid4())
        request_no = f"SO-{dt.datetime.now().strftime('%Y%m%d-%H%M%S')}"
        conn.execute(
            """
            INSERT INTO stock_dispatch_requests
            (request_id, file_id, stock_movement_id, request_no, company_name,
             customer_name, product_name, warehouse_id, requested_qty, status,
             created_by, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING_APPROVAL', ?, ?)
            """,
            (
                request_id, fid, movement_id, request_no, req.stock_company,
                part, prod, wh_disp, qty, req.actor, now_iso,
            ),
        )
    return {
        "movement_ids": created_ids,
        "approval_status": status,
        "entry_source": "MANUAL_DASHBOARD",
        "sales_rematched": rematched,
        "dispatch_request_created": req.movement_type == "OUTWARD",
    }


def _apply_stock_update(
    conn: sqlite3.Connection,
    row: sqlite3.Row,
    payload: dict[str, Any],
    actor: str,
) -> dict[str, Any]:
    fid = row["file_id"]
    now_iso = _now_iso()
    raw_snap = row["raw_snapshot_json"]
    next_source = row["entry_source"]
    if row["entry_source"] == "EXCEL_IMPORT" and not raw_snap:
        raw_snap = json.dumps({
            "movement_date": row["movement_date"],
            "particulars": row["particulars"],
            "particulars_raw": row["particulars_raw"],
            "voucher_type": row["voucher_type"],
            "voucher_no": row["voucher_no"],
            "inward_qty": row["inward_qty"],
            "inward_value": row["inward_value"],
            "outward_qty": row["outward_qty"],
            "outward_value": row["outward_value"],
            "product_name": row["product_name"],
            "warehouse_id": row["warehouse_id"],
            "notes": row["notes"],
        })
        next_source = "DASHBOARD_OVERRIDE"

    m_date = _normalize_date(payload["movement_date"])
    _ensure_dim_date(conn, m_date)
    is_in = payload["movement_type"] == "INWARD"
    qty = round(float(payload["qty"]), 3)
    val = round(float(payload["total_value"]), 2) if payload.get("total_value") is not None else None
    prod = (payload.get("product_name") or row["product_name"] or "Yellow Peas").strip()
    if "warehouse_id" in payload:
        wh_raw = payload.get("warehouse_id")
        wh_disp = WH_INFO[wh_raw]["display"] if wh_raw else None
    else:
        wh_disp = row["warehouse_id"]
    part = _collapse_upper(payload["particulars"])
    vtype = (payload.get("voucher_type") or row["voucher_type"] or ("Purchase" if is_in else "Sales")).strip()
    vno = (payload.get("voucher_no") or row["voucher_no"] or "").strip()

    conn.execute(
        """
        UPDATE fact_stock_movement
        SET movement_date = ?, particulars_raw = ?, particulars = ?, voucher_type = ?, voucher_no = ?,
            inward_qty = ?, inward_value = ?, outward_qty = ?, outward_value = ?,
            product_name = ?, warehouse_id = ?, notes = ?, entry_source = ?, approval_status = 'APPROVED',
            raw_snapshot_json = ?, approved_by = ?, approved_at = ?
        WHERE movement_id = ?
        """,
        (
            m_date, payload["particulars"].strip(), part, vtype, vno,
            qty if is_in else None, val if is_in else None,
            None if is_in else qty, None if is_in else val,
            prod, wh_disp, payload.get("notes"), next_source, raw_snap, actor, now_iso, row["movement_id"],
        ),
    )
    rematched = rematch_pending_sales_dispatch(conn, fid) if not is_in else 0
    _log_audit(
        conn, fid, actor, "STOCK_ENTRY_UPDATED",
        {"movement_id": row["movement_id"], "entry_source": next_source, "qty": qty, "value": val, "sales_rematched": rematched},
    )
    return {
        "movement_id": row["movement_id"],
        "approval_status": "APPROVED",
        "entry_source": next_source,
        "sales_rematched": rematched,
    }


def update_stock_entry(conn: sqlite3.Connection, movement_id: str, req: StockEntryInput) -> dict[str, Any]:
    row = conn.execute(
        "SELECT * FROM fact_stock_movement WHERE movement_id = ? AND is_voided = 0",
        (movement_id,),
    ).fetchone()
    if not row:
        raise ValueError("Stock movement record not found.")
    if row["row_role"] != "TRANSACTION":
        raise ValueError("Opening balance and Excel subtotal footer rows cannot be edited directly.")
    if req.movement_type == "TRANSFER":
        raise ValueError("Please edit individual ledger lines rather than changing a single row into a transfer.")

    next_status = _resolve_publish_mode(req.actor_role, req.save_as_draft)
    qty, val = _resolve_stock_qty_and_val(req)
    payload = {
        "movement_type": req.movement_type,
        "movement_date": _normalize_date(req.movement_date),
        "product_name": (req.product_name or row["product_name"] or "Yellow Peas").strip(),
        "voucher_type": req.voucher_type,
        "voucher_no": req.voucher_no,
        "particulars": req.particulars,
        "warehouse_id": req.warehouse_id,
        "qty": qty,
        "total_value": val,
        "notes": req.notes,
    }

    if next_status == "PENDING_APPROVAL":
        if row["approval_status"] == "PENDING_APPROVAL" and row["entry_source"] == "MANUAL_DASHBOARD":
            is_in = req.movement_type == "INWARD"
            conn.execute(
                """
                UPDATE fact_stock_movement
                SET movement_date = ?, particulars_raw = ?, particulars = ?, voucher_type = ?, voucher_no = ?,
                    inward_qty = ?, inward_value = ?, outward_qty = ?, outward_value = ?,
                    product_name = ?, warehouse_id = ?, notes = ?
                WHERE movement_id = ?
                """,
                (
                    payload["movement_date"], req.particulars.strip(), _collapse_upper(req.particulars),
                    req.voucher_type or row["voucher_type"], req.voucher_no or row["voucher_no"],
                    qty if is_in else None, val if is_in else None,
                    None if is_in else qty, None if is_in else val,
                    payload["product_name"],
                    WH_INFO[req.warehouse_id]["display"] if req.warehouse_id else None,
                    req.notes, movement_id,
                ),
            )
            return {"movement_id": movement_id, "approval_status": "PENDING_APPROVAL", "entry_source": "MANUAL_DASHBOARD"}

        edit_id = str(uuid.uuid4())
        conn.execute(
            """
            INSERT INTO pending_record_edit (
                edit_id, file_id, entity_type, target_id, action, payload_json,
                original_snapshot_json, status, submitted_by, submitted_role, submitted_at, notes
            ) VALUES (?, ?, 'stock', ?, 'UPDATE', ?, ?, 'PENDING_APPROVAL', ?, ?, ?, ?)
            """,
            (
                edit_id, row["file_id"], movement_id, json.dumps(payload),
                json.dumps({"particulars": row["particulars"], "inward_qty": row["inward_qty"], "outward_qty": row["outward_qty"]}),
                req.actor, req.actor_role, _now_iso(), req.notes,
            ),
        )
        _log_audit(conn, row["file_id"], req.actor, "DRAFT_EDIT_SUBMITTED", {"entity": "stock", "target_id": movement_id, "edit_id": edit_id})
        return {"movement_id": movement_id, "edit_id": edit_id, "approval_status": "PENDING_APPROVAL", "mode": "DRAFT_EDIT"}

    return _apply_stock_update(conn, row, payload, req.actor)


def delete_or_revert_stock(conn: sqlite3.Connection, movement_id: str, actor: str, actor_role: str) -> dict[str, Any]:
    row = conn.execute("SELECT * FROM fact_stock_movement WHERE movement_id = ? AND is_voided = 0", (movement_id,)).fetchone()
    if not row:
        raise ValueError("Stock movement record not found.")
    if row["approval_status"] != "PENDING_APPROVAL":
        _require_approver(actor_role)

    if row["raw_snapshot_json"]:
        snap = json.loads(row["raw_snapshot_json"])
        conn.execute(
            """
            UPDATE fact_stock_movement
            SET movement_date = ?, particulars = ?, particulars_raw = ?, voucher_type = ?, voucher_no = ?,
                inward_qty = ?, inward_value = ?, outward_qty = ?, outward_value = ?,
                product_name = ?, warehouse_id = ?, notes = ?, entry_source = 'EXCEL_IMPORT', raw_snapshot_json = NULL
            WHERE movement_id = ?
            """,
            (
                snap["movement_date"], snap["particulars"], snap["particulars_raw"],
                snap["voucher_type"], snap["voucher_no"], snap["inward_qty"], snap["inward_value"],
                snap["outward_qty"], snap["outward_value"], snap.get("product_name"), snap["warehouse_id"], snap["notes"], movement_id,
            ),
        )
        _log_audit(conn, row["file_id"], actor, "STOCK_OVERRIDE_REVERTED", {"movement_id": movement_id})
        return {"status": "REVERTED_TO_EXCEL", "movement_id": movement_id}

    if row["entry_source"] == "EXCEL_IMPORT":
        raise ValueError("Original Excel baseline rows cannot be deleted; edit to override or revert edits instead.")

    conn.execute("UPDATE fact_stock_movement SET is_voided = 1 WHERE movement_id = ?", (movement_id,))
    _log_audit(conn, row["file_id"], actor, "STOCK_ENTRY_VOIDED", {"movement_id": movement_id})
    return {"status": "VOIDED", "movement_id": movement_id}


# ---------------------------------------------------------------------------
# TRUCK DELIVERIES CRUD & OVERRIDES
# ---------------------------------------------------------------------------


def create_delivery_entry(conn: sqlite3.Connection, req: DeliveryEntryInput) -> dict[str, Any]:
    audit = resolve_active_file(conn, req.file_id)
    if not audit:
        raise ValueError("No active workbook dataset found.")
    fid = audit["file_id"]
    if req.actor_role == "Operations" and req.rate is not None:
        raise ValueError("Operations role cannot enter financial INR rates.")
    status = _resolve_publish_mode(req.actor_role, req.save_as_draft)
    d_date = _normalize_date(req.delivery_date)
    _ensure_dim_date(conn, d_date)
    party_canon = _ensure_dim_party(conn, fid, req.party_name)
    truck_canon = _ensure_dim_truck(conn, fid, req.truck_no)

    wh_meta = WH_INFO[req.warehouse_id]
    net_wt = round(float(req.net_weight), 4)
    bags = int(req.bag_count)
    now_iso = _now_iso()
    delivery_id = str(uuid.uuid4())
    src_row = _next_manual_source_row(conn, "fact_delivery", fid, wh_meta["sheet"])
    sno = _next_serial_no(conn, fid)

    sig = f"{d_date}|{truck_canon}|{party_canon}|{bags}|{net_wt:.3f}"
    rate_val = round(float(req.rate), 4) if req.rate is not None else None
    val_amt = round(net_wt * rate_val, 2) if (req.sales_company and rate_val is not None) else None

    conn.execute(
        """
        INSERT INTO fact_delivery (
            delivery_id, file_id, source_sheet, source_row, serial_no,
            raw_date, merged_cell_date, effective_date_strict, effective_date_merged, date_status,
            truck_no_raw, truck_canonical, party_name_raw, party_canonical,
            warehouse_raw, warehouse_id, inferred_wh_crossref,
            bag_count, net_weight, net_weight_unit, sales_in_company, value_amount,
            is_canonical_wh, is_canonical_overall, duplicate_sig_strict, duplicate_sig_merged,
            validation_status, validation_flags_json,
            entry_source, approval_status, is_voided, notes,
            created_by, created_at, approved_by, approved_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'MANUAL_ENTRY', ?, ?, ?, ?, ?, ?, NULL, ?, ?, 'MT', ?, ?, 1, 1, ?, ?, 'ACCEPTED', '[]', 'MANUAL_DASHBOARD', ?, 0, ?, ?, ?, ?, ?)
        """,
        (
            delivery_id, fid, wh_meta["sheet"], src_row, sno,
            d_date, d_date, d_date, d_date,
            req.truck_no.strip(), truck_canon, req.party_name.strip(), party_canon,
            wh_meta["raw"], req.warehouse_id, bags, net_wt,
            req.sales_company, val_amt, sig, sig, status, req.notes,
            req.actor, now_iso,
            req.actor if status == "APPROVED" else None,
            now_iso if status == "APPROVED" else None,
        ),
    )

    review_id: Optional[str] = None
    if status == "APPROVED":
        review_id = sync_delivery_to_sales_dispatch(
            conn, delivery_id,
            sales_company=req.sales_company, rate=rate_val,
            approve_now=bool(req.sales_company and rate_val is not None),
            actor=req.actor, notes=req.notes,
        )

    _log_audit(
        conn, fid, req.actor, "DELIVERY_CREATED",
        {
            "delivery_id": delivery_id,
            "date": d_date,
            "warehouse_id": req.warehouse_id,
            "party": party_canon,
            "net_weight": net_wt,
            "approval_status": status,
            "linked_review_id": review_id,
        },
    )
    return {
        "delivery_id": delivery_id,
        "approval_status": status,
        "entry_source": "MANUAL_DASHBOARD",
        "linked_review_id": review_id,
    }


def _apply_delivery_update(
    conn: sqlite3.Connection,
    row: sqlite3.Row,
    payload: dict[str, Any],
    actor: str,
) -> dict[str, Any]:
    fid = row["file_id"]
    now_iso = _now_iso()
    raw_snap = row["raw_snapshot_json"]
    next_source = row["entry_source"]
    if row["entry_source"] == "EXCEL_IMPORT" and not raw_snap:
        raw_snap = json.dumps({
            "effective_date_strict": row["effective_date_strict"],
            "effective_date_merged": row["effective_date_merged"],
            "date_status": row["date_status"],
            "warehouse_id": row["warehouse_id"],
            "warehouse_raw": row["warehouse_raw"],
            "party_canonical": row["party_canonical"],
            "party_name_raw": row["party_name_raw"],
            "truck_canonical": row["truck_canonical"],
            "truck_no_raw": row["truck_no_raw"],
            "bag_count": row["bag_count"],
            "net_weight": row["net_weight"],
            "sales_in_company": row["sales_in_company"],
            "value_amount": row["value_amount"],
            "notes": row["notes"],
        })
        next_source = "DASHBOARD_OVERRIDE"

    d_date = _normalize_date(payload["delivery_date"])
    _ensure_dim_date(conn, d_date)
    party_canon = _ensure_dim_party(conn, fid, payload["party_name"])
    truck_canon = _ensure_dim_truck(conn, fid, payload["truck_no"])
    wh_id = payload["warehouse_id"]
    bags = int(payload["bag_count"])
    net_wt = round(float(payload["net_weight"]), 4)
    sig = f"{d_date}|{truck_canon}|{party_canon}|{bags}|{net_wt:.3f}"
    sales_comp = payload.get("sales_company")
    rate_val = float(payload["rate"]) if payload.get("rate") is not None else None
    val_amt = round(net_wt * rate_val, 2) if (sales_comp and rate_val is not None) else row["value_amount"]

    conn.execute(
        """
        UPDATE fact_delivery
        SET effective_date_strict = ?, effective_date_merged = ?, date_status = 'DASHBOARD_EDITED',
            warehouse_id = ?, warehouse_raw = ?, party_name_raw = ?, party_canonical = ?,
            truck_no_raw = ?, truck_canonical = ?, bag_count = ?, net_weight = ?,
            sales_in_company = COALESCE(?, sales_in_company), value_amount = ?,
            duplicate_sig_strict = ?, duplicate_sig_merged = ?,
            notes = ?, entry_source = ?, approval_status = 'APPROVED',
            raw_snapshot_json = ?, approved_by = ?, approved_at = ?
        WHERE delivery_id = ?
        """,
        (
            d_date, d_date, wh_id, WH_INFO[wh_id]["raw"],
            payload["party_name"].strip(), party_canon,
            payload["truck_no"].strip(), truck_canon,
            bags, net_wt, sales_comp, val_amt, sig, sig,
            payload.get("notes"), next_source, raw_snap, actor, now_iso, row["delivery_id"],
        ),
    )

    if int(row["is_canonical_overall"] or 0) == 1:
        sync_delivery_to_sales_dispatch(
            conn, row["delivery_id"],
            sales_company=sales_comp, rate=rate_val,
            approve_now=bool(sales_comp and rate_val is not None),
            actor=actor, notes=payload.get("notes"),
        )

    _log_audit(
        conn, fid, actor, "DELIVERY_UPDATED",
        {"delivery_id": row["delivery_id"], "entry_source": next_source, "date": d_date, "net_weight": net_wt},
    )
    return {"delivery_id": row["delivery_id"], "approval_status": "APPROVED", "entry_source": next_source}


def update_delivery_entry(conn: sqlite3.Connection, delivery_id: str, req: DeliveryEntryInput) -> dict[str, Any]:
    row = conn.execute("SELECT * FROM fact_delivery WHERE delivery_id = ? AND is_voided = 0", (delivery_id,)).fetchone()
    if not row:
        raise ValueError("Delivery record not found.")
    if req.actor_role == "Operations" and req.rate is not None:
        raise ValueError("Operations role cannot enter financial INR rates.")
    next_status = _resolve_publish_mode(req.actor_role, req.save_as_draft)
    payload = {
        "delivery_date": _normalize_date(req.delivery_date),
        "warehouse_id": req.warehouse_id,
        "party_name": req.party_name,
        "truck_no": req.truck_no,
        "bag_count": int(req.bag_count),
        "net_weight": round(float(req.net_weight), 4),
        "sales_company": req.sales_company,
        "rate": req.rate,
        "notes": req.notes,
    }

    if next_status == "PENDING_APPROVAL":
        if row["approval_status"] == "PENDING_APPROVAL" and row["entry_source"] == "MANUAL_DASHBOARD":
            d_date = payload["delivery_date"]
            party_canon = _ensure_dim_party(conn, row["file_id"], req.party_name)
            truck_canon = _ensure_dim_truck(conn, row["file_id"], req.truck_no)
            conn.execute(
                """
                UPDATE fact_delivery
                SET effective_date_strict = ?, effective_date_merged = ?, raw_date = ?, merged_cell_date = ?,
                    warehouse_id = ?, warehouse_raw = ?, party_name_raw = ?, party_canonical = ?,
                    truck_no_raw = ?, truck_canonical = ?, bag_count = ?, net_weight = ?,
                    sales_in_company = ?, notes = ?
                WHERE delivery_id = ?
                """,
                (
                    d_date, d_date, d_date, d_date, req.warehouse_id, WH_INFO[req.warehouse_id]["raw"],
                    req.party_name.strip(), party_canon, req.truck_no.strip(), truck_canon,
                    payload["bag_count"], payload["net_weight"], req.sales_company, req.notes, delivery_id,
                ),
            )
            return {"delivery_id": delivery_id, "approval_status": "PENDING_APPROVAL", "entry_source": "MANUAL_DASHBOARD"}

        edit_id = str(uuid.uuid4())
        conn.execute(
            """
            INSERT INTO pending_record_edit (
                edit_id, file_id, entity_type, target_id, action, payload_json,
                original_snapshot_json, status, submitted_by, submitted_role, submitted_at, notes
            ) VALUES (?, ?, 'delivery', ?, 'UPDATE', ?, ?, 'PENDING_APPROVAL', ?, ?, ?, ?)
            """,
            (
                edit_id, row["file_id"], delivery_id, json.dumps(payload),
                json.dumps({"party": row["party_canonical"], "truck": row["truck_canonical"], "net_weight": row["net_weight"], "bag_count": row["bag_count"]}),
                req.actor, req.actor_role, _now_iso(), req.notes,
            ),
        )
        _log_audit(conn, row["file_id"], req.actor, "DRAFT_EDIT_SUBMITTED", {"entity": "delivery", "target_id": delivery_id, "edit_id": edit_id})
        return {"delivery_id": delivery_id, "edit_id": edit_id, "approval_status": "PENDING_APPROVAL", "mode": "DRAFT_EDIT"}

    return _apply_delivery_update(conn, row, payload, req.actor)


def delete_or_revert_delivery(conn: sqlite3.Connection, delivery_id: str, actor: str, actor_role: str) -> dict[str, Any]:
    row = conn.execute("SELECT * FROM fact_delivery WHERE delivery_id = ? AND is_voided = 0", (delivery_id,)).fetchone()
    if not row:
        raise ValueError("Delivery record not found.")
    if row["approval_status"] != "PENDING_APPROVAL":
        _require_approver(actor_role)

    if row["raw_snapshot_json"]:
        snap = json.loads(row["raw_snapshot_json"])
        conn.execute(
            """
            UPDATE fact_delivery
            SET effective_date_strict = ?, effective_date_merged = ?, date_status = ?,
                warehouse_id = ?, warehouse_raw = ?, party_canonical = ?, party_name_raw = ?,
                truck_canonical = ?, truck_no_raw = ?, bag_count = ?, net_weight = ?,
                sales_in_company = ?, value_amount = ?, notes = ?,
                entry_source = 'EXCEL_IMPORT', raw_snapshot_json = NULL
            WHERE delivery_id = ?
            """,
            (
                snap["effective_date_strict"], snap["effective_date_merged"], snap["date_status"],
                snap["warehouse_id"], snap["warehouse_raw"], snap["party_canonical"], snap["party_name_raw"],
                snap["truck_canonical"], snap["truck_no_raw"], snap["bag_count"], snap["net_weight"],
                snap["sales_in_company"], snap["value_amount"], snap["notes"], delivery_id,
            ),
        )
        _log_audit(conn, row["file_id"], actor, "DELIVERY_OVERRIDE_REVERTED", {"delivery_id": delivery_id})
        return {"status": "REVERTED_TO_EXCEL", "delivery_id": delivery_id}

    if row["entry_source"] == "EXCEL_IMPORT":
        raise ValueError("Original Excel baseline rows cannot be deleted; edit to override or revert edits instead.")

    conn.execute("UPDATE fact_delivery SET is_voided = 1 WHERE delivery_id = ?", (delivery_id,))
    if row["linked_review_id"]:
        conn.execute("DELETE FROM sales_dispatch_allocation WHERE review_id = ?", (row["linked_review_id"],))
        conn.execute("DELETE FROM sales_dispatch_review WHERE review_id = ?", (row["linked_review_id"],))
    _log_audit(conn, row["file_id"], actor, "DELIVERY_VOIDED", {"delivery_id": delivery_id})
    return {"status": "VOIDED", "delivery_id": delivery_id}


# ---------------------------------------------------------------------------
# PENDING DRAFTS QUEUE & APPROVALS
# ---------------------------------------------------------------------------


def list_pending_entries(conn: sqlite3.Connection, file_id: Optional[str] = None) -> dict[str, Any]:
    audit = resolve_active_file(conn, file_id)
    if not audit:
        return {"total": 0, "new_drafts": [], "pending_edits": []}
    fid = audit["file_id"]

    new_arrivals = [
        {**dict(r), "entity_type": "arrival", "target_id": r["arrival_id"]}
        for r in conn.execute(
            "SELECT * FROM fact_arrival WHERE file_id = ? AND is_voided = 0 AND approval_status = 'PENDING_APPROVAL'",
            (fid,),
        ).fetchall()
    ]
    new_stock = [
        {**dict(r), "entity_type": "stock", "target_id": r["movement_id"]}
        for r in conn.execute(
            "SELECT * FROM fact_stock_movement WHERE file_id = ? AND is_voided = 0 AND approval_status = 'PENDING_APPROVAL'",
            (fid,),
        ).fetchall()
    ]
    new_deliveries = [
        {**dict(r), "entity_type": "delivery", "target_id": r["delivery_id"]}
        for r in conn.execute(
            "SELECT * FROM fact_delivery WHERE file_id = ? AND is_voided = 0 AND approval_status = 'PENDING_APPROVAL'",
            (fid,),
        ).fetchall()
    ]
    pending_edits = [
        {
            **dict(r),
            "payload": json.loads(r["payload_json"]),
            "original_snapshot": json.loads(r["original_snapshot_json"]) if r["original_snapshot_json"] else None,
        }
        for r in conn.execute(
            "SELECT * FROM pending_record_edit WHERE file_id = ? AND status = 'PENDING_APPROVAL' ORDER BY submitted_at DESC",
            (fid,),
        ).fetchall()
    ]
    all_drafts = new_arrivals + new_stock + new_deliveries
    return {
        "file_id": fid,
        "total": len(all_drafts) + len(pending_edits),
        "new_drafts": all_drafts,
        "pending_edits": pending_edits,
    }


def approve_draft_entity(
    conn: sqlite3.Connection,
    entity_type: str,
    target_id: str,
    req: DraftApprovalAction,
) -> dict[str, Any]:
    _require_approver(req.actor_role)
    now_iso = _now_iso()

    if entity_type == "edit":
        ed = conn.execute(
            "SELECT * FROM pending_record_edit WHERE edit_id = ? AND status = 'PENDING_APPROVAL'",
            (target_id,),
        ).fetchone()
        if not ed:
            raise ValueError("Pending draft edit not found.")
        payload = json.loads(ed["payload_json"])
        etype = ed["entity_type"]
        tid = ed["target_id"]
        if etype == "arrival":
            row = conn.execute("SELECT * FROM fact_arrival WHERE arrival_id = ?", (tid,)).fetchone()
            res = _apply_arrival_update(conn, row, payload, req.actor)
        elif etype == "stock":
            row = conn.execute("SELECT * FROM fact_stock_movement WHERE movement_id = ?", (tid,)).fetchone()
            res = _apply_stock_update(conn, row, payload, req.actor)
        elif etype == "delivery":
            row = conn.execute("SELECT * FROM fact_delivery WHERE delivery_id = ?", (tid,)).fetchone()
            res = _apply_delivery_update(conn, row, payload, req.actor)
        else:
            raise ValueError(f"Unsupported edit type '{etype}'.")

        conn.execute(
            "UPDATE pending_record_edit SET status = 'APPROVED', reviewed_by = ?, reviewed_at = ?, notes = COALESCE(?, notes) WHERE edit_id = ?",
            (req.actor, now_iso, req.notes, target_id),
        )
        return {"status": "APPROVED", "edit_id": target_id, "result": res}

    if entity_type == "arrival":
        row = conn.execute("SELECT * FROM fact_arrival WHERE arrival_id = ?", (target_id,)).fetchone()
        if not row:
            raise ValueError("Arrival draft not found.")
        conn.execute(
            "UPDATE fact_arrival SET approval_status = 'APPROVED', approved_by = ?, approved_at = ? WHERE arrival_id = ?",
            (req.actor, now_iso, target_id),
        )
        _log_audit(conn, row["file_id"], req.actor, "ARRIVAL_DRAFT_APPROVED", {"arrival_id": target_id})
        return {"status": "APPROVED", "arrival_id": target_id}

    if entity_type == "stock":
        row = conn.execute("SELECT * FROM fact_stock_movement WHERE movement_id = ?", (target_id,)).fetchone()
        if not row:
            raise ValueError("Stock draft not found.")
        conn.execute(
            "UPDATE fact_stock_movement SET approval_status = 'APPROVED', approved_by = ?, approved_at = ? WHERE movement_id = ?",
            (req.actor, now_iso, target_id),
        )
        rematched = rematch_pending_sales_dispatch(conn, row["file_id"]) if float(row["outward_qty"] or 0) > 0 else 0
        _log_audit(conn, row["file_id"], req.actor, "STOCK_DRAFT_APPROVED", {"movement_id": target_id, "sales_rematched": rematched})
        return {"status": "APPROVED", "movement_id": target_id, "sales_rematched": rematched}

    if entity_type == "delivery":
        row = conn.execute("SELECT * FROM fact_delivery WHERE delivery_id = ?", (target_id,)).fetchone()
        if not row:
            raise ValueError("Delivery draft not found.")
        conn.execute(
            "UPDATE fact_delivery SET approval_status = 'APPROVED', approved_by = ?, approved_at = ? WHERE delivery_id = ?",
            (req.actor, now_iso, target_id),
        )
        rid = sync_delivery_to_sales_dispatch(conn, target_id, sales_company=row["sales_in_company"], actor=req.actor)
        _log_audit(conn, row["file_id"], req.actor, "DELIVERY_DRAFT_APPROVED", {"delivery_id": target_id, "linked_review_id": rid})
        return {"status": "APPROVED", "delivery_id": target_id, "linked_review_id": rid}

    raise ValueError(f"Unknown entity type '{entity_type}'.")


def reject_draft_entity(
    conn: sqlite3.Connection,
    entity_type: str,
    target_id: str,
    req: DraftApprovalAction,
) -> dict[str, Any]:
    _require_approver(req.actor_role)
    now_iso = _now_iso()

    if entity_type == "edit":
        ed = conn.execute("SELECT * FROM pending_record_edit WHERE edit_id = ?", (target_id,)).fetchone()
        if not ed:
            raise ValueError("Pending draft edit not found.")
        conn.execute(
            "UPDATE pending_record_edit SET status = 'REJECTED', reviewed_by = ?, reviewed_at = ?, notes = COALESCE(?, notes) WHERE edit_id = ?",
            (req.actor, now_iso, req.notes, target_id),
        )
        _log_audit(conn, ed["file_id"], req.actor, "DRAFT_EDIT_REJECTED", {"edit_id": target_id, "entity": ed["entity_type"]})
        return {"status": "REJECTED", "edit_id": target_id}

    table_col = {
        "arrival": ("fact_arrival", "arrival_id"),
        "stock": ("fact_stock_movement", "movement_id"),
        "delivery": ("fact_delivery", "delivery_id"),
    }.get(entity_type)
    if not table_col:
        raise ValueError(f"Unknown entity type '{entity_type}'.")
    table, id_col = table_col
    row = conn.execute(f"SELECT file_id FROM {table} WHERE {id_col} = ?", (target_id,)).fetchone()
    if not row:
        raise ValueError("Draft entry not found.")
    conn.execute(
        f"UPDATE {table} SET approval_status = 'REJECTED', approved_by = ?, approved_at = ? WHERE {id_col} = ?",
        (req.actor, now_iso, target_id),
    )
    _log_audit(conn, row["file_id"], req.actor, f"{entity_type.upper()}_DRAFT_REJECTED", {id_col: target_id, "notes": req.notes})
    return {"status": "REJECTED", id_col: target_id}


# ---------------------------------------------------------------------------
# ISSUES & AUDIT INLINE RESOLUTION
# ---------------------------------------------------------------------------


def resolve_validation_issue(conn: sqlite3.Connection, issue_id: str, req: IssueResolveInput) -> dict[str, Any]:
    _require_approver(req.actor_role)
    iss = conn.execute("SELECT * FROM validation_issue WHERE issue_id = ?", (issue_id,)).fetchone()
    if not iss:
        raise ValueError("Issue record not found.")

    fid = iss["file_id"]
    now_iso = _now_iso()
    updated_records = 0

    if iss["source_sheet"] in ("SRS stock summary", "Shadiram stock summary", "SRS July"):
        stk = conn.execute(
            "SELECT * FROM fact_stock_movement WHERE file_id = ? AND source_sheet = ? AND source_row = ? AND is_voided = 0 LIMIT 1",
            (fid, iss["source_sheet"], iss["source_row"]),
        ).fetchone()
        if stk and req.corrected_particulars:
            snap = stk["raw_snapshot_json"] or json.dumps({
                "movement_date": stk["movement_date"], "particulars": stk["particulars"],
                "particulars_raw": stk["particulars_raw"], "voucher_type": stk["voucher_type"],
                "voucher_no": stk["voucher_no"], "inward_qty": stk["inward_qty"],
                "inward_value": stk["inward_value"], "outward_qty": stk["outward_qty"],
                "outward_value": stk["outward_value"], "warehouse_id": stk["warehouse_id"], "notes": stk["notes"],
            })
            next_src = "DASHBOARD_OVERRIDE" if stk["entry_source"] == "EXCEL_IMPORT" else stk["entry_source"]
            conn.execute(
                """
                UPDATE fact_stock_movement
                SET particulars = ?, particulars_raw = ?, entry_source = ?, raw_snapshot_json = ?,
                    approved_by = ?, approved_at = ?
                WHERE movement_id = ?
                """,
                (_collapse_upper(req.corrected_particulars), req.corrected_particulars.strip(), next_src, snap, req.actor, now_iso, stk["movement_id"]),
            )
            updated_records += 1
    else:
        drow = conn.execute(
            "SELECT * FROM fact_delivery WHERE file_id = ? AND source_sheet = ? AND source_row = ? AND is_voided = 0 LIMIT 1",
            (fid, iss["source_sheet"], iss["source_row"]),
        ).fetchone()
        if drow and (req.corrected_date or req.corrected_warehouse or req.corrected_bags is not None or req.corrected_net_weight is not None):
            targets = [drow]
            if req.apply_cross_sheet:
                mirrored = conn.execute(
                    """
                    SELECT * FROM fact_delivery
                    WHERE file_id = ? AND is_voided = 0 AND delivery_id != ?
                      AND truck_canonical = ? AND party_canonical = ?
                      AND ABS(COALESCE(net_weight, 0) - ?) <= 0.01
                      AND COALESCE(raw_date, '') = COALESCE(?, '')
                    """,
                    (
                        fid, drow["delivery_id"], drow["truck_canonical"], drow["party_canonical"],
                        float(drow["net_weight"] or 0.0), drow["raw_date"],
                    ),
                ).fetchall()
                targets.extend(mirrored)

            new_date = _normalize_date(req.corrected_date) if req.corrected_date else None
            if new_date:
                _ensure_dim_date(conn, new_date)

            for tr in targets:
                snap = tr["raw_snapshot_json"] or json.dumps({
                    "effective_date_strict": tr["effective_date_strict"], "effective_date_merged": tr["effective_date_merged"],
                    "date_status": tr["date_status"], "warehouse_id": tr["warehouse_id"], "warehouse_raw": tr["warehouse_raw"],
                    "party_canonical": tr["party_canonical"], "party_name_raw": tr["party_name_raw"],
                    "truck_canonical": tr["truck_canonical"], "truck_no_raw": tr["truck_no_raw"],
                    "bag_count": tr["bag_count"], "net_weight": tr["net_weight"],
                    "sales_in_company": tr["sales_in_company"], "value_amount": tr["value_amount"], "notes": tr["notes"],
                })
                next_src = "DASHBOARD_OVERRIDE" if tr["entry_source"] == "EXCEL_IMPORT" else tr["entry_source"]
                wh_val = req.corrected_warehouse or tr["warehouse_id"]
                wh_raw = WH_INFO[wh_val]["raw"] if wh_val in WH_INFO else tr["warehouse_raw"]
                d_strict = new_date or tr["effective_date_strict"]
                d_merged = new_date or tr["effective_date_merged"]
                d_stat = "MANUALLY_FIXED" if new_date else tr["date_status"]
                bags_val = req.corrected_bags if req.corrected_bags is not None else tr["bag_count"]
                wt_val = round(float(req.corrected_net_weight), 4) if req.corrected_net_weight is not None else tr["net_weight"]
                conn.execute(
                    """
                    UPDATE fact_delivery
                    SET effective_date_strict = ?, effective_date_merged = ?, date_status = ?,
                        warehouse_id = ?, warehouse_raw = ?, bag_count = ?, net_weight = ?,
                        entry_source = ?, raw_snapshot_json = ?, approved_by = ?, approved_at = ?
                    WHERE delivery_id = ?
                    """,
                    (
                        d_strict, d_merged, d_stat, wh_val, wh_raw, bags_val, wt_val,
                        next_src, snap, req.actor, now_iso, tr["delivery_id"],
                    ),
                )
                updated_records += 1

    conn.execute(
        """
        UPDATE validation_issue
        SET resolution_status = 'RESOLVED', resolved_by = ?, resolved_at = ?, resolution_note = ?
        WHERE issue_id = ?
        """,
        (req.actor, now_iso, req.notes or "Resolved in dashboard", issue_id),
    )

    rematched = rematch_pending_sales_dispatch(conn, fid)
    _log_audit(
        conn, fid, req.actor, "ISSUE_RESOLVED",
        {"issue_id": issue_id, "category": iss["category"], "updated_records": updated_records, "sales_rematched": rematched},
    )
    return {"status": "RESOLVED", "issue_id": issue_id, "updated_records": updated_records, "sales_rematched": rematched}


def reopen_validation_issue(conn: sqlite3.Connection, issue_id: str, actor: str, actor_role: str) -> dict[str, Any]:
    _require_approver(actor_role)
    iss = conn.execute("SELECT file_id FROM validation_issue WHERE issue_id = ?", (issue_id,)).fetchone()
    if not iss:
        raise ValueError("Issue record not found.")
    conn.execute(
        "UPDATE validation_issue SET resolution_status = 'OPEN', resolved_by = NULL, resolved_at = NULL WHERE issue_id = ?",
        (issue_id,),
    )
    _log_audit(conn, iss["file_id"], actor, "ISSUE_REOPENED", {"issue_id": issue_id})
    return {"status": "OPEN", "issue_id": issue_id}


# ---------------------------------------------------------------------------
# UPLOAD CARRY-FORWARD ACROSS WORKBOOK VERSIONS (RULE 3)
# ---------------------------------------------------------------------------


def _stock_sig(row: dict[str, Any]) -> tuple[Any, ...]:
    qty = float(row["inward_qty"] or 0.0) if row["inward_qty"] else float(row["outward_qty"] or 0.0)
    return (
        row["source_sheet"],
        row["movement_date"] or "",
        (row["voucher_no"] or "").strip().upper(),
        round(qty, 3),
    )


def _delivery_sig(row: dict[str, Any]) -> tuple[Any, ...]:
    return (
        row["effective_date_merged"] or "",
        row["truck_canonical"] or "",
        row["party_canonical"] or "",
        row["bag_count"],
        round(float(row["net_weight"] or 0.0), 3),
    )


def _arrival_sig(row: dict[str, Any]) -> tuple[Any, ...]:
    return (
        row["warehouse_id"],
        row["period_raw"] or "",
        round(float(row["godown_qty"] or 0.0), 2),
    )


def preview_carry_forward(conn: sqlite3.Connection, new_parsed: dict[str, Any]) -> dict[str, Any]:
    active = resolve_active_file(conn)
    if not active:
        return {"has_previous": False, "carry_arrivals": 0, "carry_stock": 0, "carry_deliveries": 0, "overlaps_in_new_excel": 0, "previous_overrides": 0}
    prev_fid = active["file_id"]

    new_arr_sigs = {_arrival_sig(a) for a in new_parsed["arrivals"]}
    new_stk_sigs = {_stock_sig(s) for s in new_parsed["stock_movements"]}
    new_del_sigs = {_delivery_sig(d) for d in new_parsed["deliveries"]}

    man_arr = conn.execute(
        "SELECT * FROM fact_arrival WHERE file_id = ? AND entry_source = 'MANUAL_DASHBOARD' AND is_voided = 0 AND approval_status != 'REJECTED'",
        (prev_fid,),
    ).fetchall()
    man_stk = conn.execute(
        "SELECT * FROM fact_stock_movement WHERE file_id = ? AND entry_source = 'MANUAL_DASHBOARD' AND is_voided = 0 AND approval_status != 'REJECTED'",
        (prev_fid,),
    ).fetchall()
    man_del = conn.execute(
        "SELECT * FROM fact_delivery WHERE file_id = ? AND entry_source = 'MANUAL_DASHBOARD' AND is_voided = 0 AND approval_status != 'REJECTED'",
        (prev_fid,),
    ).fetchall()

    overlaps = 0
    c_arr = 0
    for r in man_arr:
        if _arrival_sig(dict(r)) in new_arr_sigs:
            overlaps += 1
        else:
            c_arr += 1

    c_stk = 0
    for r in man_stk:
        if _stock_sig(dict(r)) in new_stk_sigs:
            overlaps += 1
        else:
            c_stk += 1

    c_del = 0
    for r in man_del:
        if _delivery_sig(dict(r)) in new_del_sigs:
            overlaps += 1
        else:
            c_del += 1

    ov_cnt = 0
    for tbl in ("fact_arrival", "fact_stock_movement", "fact_delivery"):
        ov_cnt += int(
            conn.execute(
                f"SELECT COUNT(*) AS c FROM {tbl} WHERE file_id = ? AND entry_source = 'DASHBOARD_OVERRIDE' AND is_voided = 0",
                (prev_fid,),
            ).fetchone()["c"]
        )

    return {
        "has_previous": True,
        "previous_version_no": active["version_no"],
        "carry_arrivals": c_arr,
        "carry_stock": c_stk,
        "carry_deliveries": c_del,
        "overlaps_in_new_excel": overlaps,
        "previous_overrides": ov_cnt,
    }


def apply_carry_forward(
    conn: sqlite3.Connection,
    prev_file_id: str,
    new_file_id: str,
    new_parsed: dict[str, Any],
    actor: str = "Administrator",
) -> dict[str, int]:
    new_arr_sigs = {_arrival_sig(a) for a in new_parsed["arrivals"]}
    new_stk_sigs = {_stock_sig(s) for s in new_parsed["stock_movements"]}
    new_del_sigs = {_delivery_sig(d) for d in new_parsed["deliveries"]}

    stats = {"carried_arrivals": 0, "carried_stock": 0, "carried_deliveries": 0, "matched_in_new_excel": 0}

    # 1. Arrivals
    for r in conn.execute(
        "SELECT * FROM fact_arrival WHERE file_id = ? AND entry_source = 'MANUAL_DASHBOARD' AND is_voided = 0 AND approval_status != 'REJECTED'",
        (prev_file_id,),
    ).fetchall():
        if _arrival_sig(dict(r)) in new_arr_sigs:
            stats["matched_in_new_excel"] += 1
            continue
        conn.execute(
            """
            INSERT INTO fact_arrival (
                arrival_id, file_id, source_sheet, source_row, period_raw, period_start, period_end,
                warehouse_id, warehouse_raw, godown_qty, surveyor_qty, linked_delivery_qty,
                linked_formula, recomputed_linked_qty, bl_qty, bl_split_note,
                godown_vs_surveyor, godown_vs_linked, quantity_unit, validation_status, notes,
                entry_source, approval_status, is_voided, carried_from_file_id,
                created_by, created_at, approved_by, approved_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'MANUAL_DASHBOARD', ?, 0, ?, ?, ?, ?, ?)
            """,
            (
                str(uuid.uuid4()), new_file_id, r["source_sheet"], r["source_row"],
                r["period_raw"], r["period_start"], r["period_end"],
                r["warehouse_id"], r["warehouse_raw"], r["godown_qty"], r["surveyor_qty"],
                r["linked_delivery_qty"], r["linked_formula"], r["recomputed_linked_qty"],
                r["bl_qty"], r["bl_split_note"], r["godown_vs_surveyor"], r["godown_vs_linked"],
                r["quantity_unit"], r["validation_status"], r["notes"], r["approval_status"],
                prev_file_id, r["created_by"], r["created_at"], r["approved_by"], r["approved_at"],
            ),
        )
        stats["carried_arrivals"] += 1

    # 2. Stock Movements
    for r in conn.execute(
        "SELECT * FROM fact_stock_movement WHERE file_id = ? AND entry_source = 'MANUAL_DASHBOARD' AND is_voided = 0 AND approval_status != 'REJECTED'",
        (prev_file_id,),
    ).fetchall():
        if _stock_sig(dict(r)) in new_stk_sigs:
            stats["matched_in_new_excel"] += 1
            continue
        if r["movement_date"]:
            _ensure_dim_date(conn, r["movement_date"])
        conn.execute(
            """
            INSERT INTO fact_stock_movement (
                movement_id, file_id, source_sheet, source_row, section_type, company_name,
                movement_date, particulars_raw, particulars, voucher_type, voucher_no, row_role,
                inward_qty, inward_value, outward_qty, outward_value, closing_qty, closing_value,
                quantity_unit, value_currency, product_name, validation_status, validation_flags_json,
                warehouse_id, entry_source, approval_status, is_voided, carried_from_file_id, notes,
                created_by, created_at, approved_by, approved_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'MANUAL_DASHBOARD', ?, 0, ?, ?, ?, ?, ?, ?)
            """,
            (
                str(uuid.uuid4()), new_file_id, r["source_sheet"], r["source_row"],
                r["section_type"], r["company_name"], r["movement_date"],
                r["particulars_raw"], r["particulars"], r["voucher_type"], r["voucher_no"],
                r["row_role"], r["inward_qty"], r["inward_value"], r["outward_qty"],
                r["outward_value"], r["closing_qty"], r["closing_value"], r["quantity_unit"],
                r["value_currency"], r["product_name"], r["validation_status"], r["validation_flags_json"],
                r["warehouse_id"], r["approval_status"], prev_file_id, r["notes"],
                r["created_by"], r["created_at"], r["approved_by"], r["approved_at"],
            ),
        )
        stats["carried_stock"] += 1

    # 3. Deliveries (+ any manual sales allocations)
    carried_del_map: list[tuple[str, str]] = []
    for r in conn.execute(
        "SELECT * FROM fact_delivery WHERE file_id = ? AND entry_source = 'MANUAL_DASHBOARD' AND is_voided = 0 AND approval_status != 'REJECTED'",
        (prev_file_id,),
    ).fetchall():
        if _delivery_sig(dict(r)) in new_del_sigs:
            stats["matched_in_new_excel"] += 1
            continue
        new_del_id = str(uuid.uuid4())
        if r["effective_date_merged"]:
            _ensure_dim_date(conn, r["effective_date_merged"])
        if r["party_canonical"]:
            _ensure_dim_party(conn, new_file_id, r["party_name_raw"] or r["party_canonical"])
        if r["truck_canonical"]:
            _ensure_dim_truck(conn, new_file_id, r["truck_no_raw"] or r["truck_canonical"])
        conn.execute(
            """
            INSERT INTO fact_delivery (
                delivery_id, file_id, source_sheet, source_row, serial_no,
                raw_date, merged_cell_date, effective_date_strict, effective_date_merged, date_status,
                truck_no_raw, truck_canonical, party_name_raw, party_canonical,
                warehouse_raw, warehouse_id, inferred_wh_crossref,
                bag_count, net_weight, net_weight_unit, sales_in_company, value_amount,
                is_canonical_wh, is_canonical_overall, duplicate_sig_strict, duplicate_sig_merged,
                validation_status, validation_flags_json,
                entry_source, approval_status, is_voided, carried_from_file_id, notes,
                created_by, created_at, approved_by, approved_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'MANUAL_DASHBOARD', ?, 0, ?, ?, ?, ?, ?, ?)
            """,
            (
                new_del_id, new_file_id, r["source_sheet"], r["source_row"], r["serial_no"],
                r["raw_date"], r["merged_cell_date"], r["effective_date_strict"], r["effective_date_merged"],
                r["date_status"], r["truck_no_raw"], r["truck_canonical"],
                r["party_name_raw"], r["party_canonical"], r["warehouse_raw"], r["warehouse_id"],
                r["inferred_wh_crossref"], r["bag_count"], r["net_weight"], r["net_weight_unit"],
                r["sales_in_company"], r["value_amount"], r["is_canonical_wh"], r["is_canonical_overall"],
                r["duplicate_sig_strict"], r["duplicate_sig_merged"],
                r["validation_status"], r["validation_flags_json"],
                r["approval_status"], prev_file_id, r["notes"],
                r["created_by"], r["created_at"], r["approved_by"], r["approved_at"],
            ),
        )
        carried_del_map.append((r["delivery_id"], new_del_id))
        stats["carried_deliveries"] += 1

    # Sync carried deliveries into Sales & Dispatch cleanly (including any split allocations)
    for old_del_id, new_del_id in carried_del_map:
        old_rev = conn.execute(
            "SELECT * FROM sales_dispatch_review WHERE overall_delivery_id = ?",
            (old_del_id,),
        ).fetchone()
        if old_rev and old_rev["match_status"] in ("APPROVED", "SUGGESTED"):
            allocs = conn.execute(
                "SELECT * FROM sales_dispatch_allocation WHERE review_id = ? ORDER BY line_no",
                (old_rev["review_id"],),
            ).fetchall()
            if allocs:
                new_rid = sync_delivery_to_sales_dispatch(
                    conn, new_del_id,
                    sales_company=allocs[0]["stock_company"],
                    rate=allocs[0]["rate"],
                    approve_now=(old_rev["match_status"] == "APPROVED"),
                    actor=old_rev["reviewed_by"] or actor,
                    notes=old_rev["review_notes"],
                )
                if new_rid and len(allocs) > 1:
                    conn.execute("DELETE FROM sales_dispatch_allocation WHERE review_id = ?", (new_rid,))
                    total_qty = round(sum(float(a["allocated_qty"] or 0.0) for a in allocs), 4)
                    total_val = round(sum(float(a["line_value"] or 0.0) for a in allocs), 2)
                    for a in allocs:
                        conn.execute(
                            """
                            INSERT INTO sales_dispatch_allocation (
                                allocation_id, review_id, file_id, overall_delivery_id, line_no,
                                stock_company, warehouse_name, allocated_qty, rate, line_value,
                                stock_movement_id, voucher_no, voucher_type, source_mode
                            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                            """,
                            (
                                str(uuid.uuid4()), new_rid, new_file_id, new_del_id, a["line_no"],
                                a["stock_company"], a["warehouse_name"], a["allocated_qty"],
                                a["rate"], a["line_value"], a["stock_movement_id"],
                                a["voucher_no"], a["voucher_type"], a["source_mode"],
                            ),
                        )
                    conn.execute(
                        "UPDATE sales_dispatch_review SET total_allocated_qty = ?, total_value = ? WHERE review_id = ?",
                        (total_qty, total_val, new_rid),
                    )
                continue
        sync_delivery_to_sales_dispatch(conn, new_del_id)

    if any(stats.values()):
        _log_audit(conn, new_file_id, actor, "MANUAL_ENTRIES_CARRIED_FORWARD", {"from_file_id": prev_file_id, **stats})

    return stats
