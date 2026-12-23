from __future__ import annotations

import csv
import io
import json
import re
import sqlite3
from typing import Any, Optional

import openpyxl

from .db import get_governance_settings
from .models import DashboardFilterParams, GovernanceSettings


def resolve_active_file(conn: sqlite3.Connection, file_id: Optional[str] = None) -> Optional[sqlite3.Row]:
    if file_id:
        row = conn.execute("SELECT * FROM import_audit WHERE file_id = ?", (file_id,)).fetchone()
        if row:
            return row
    return conn.execute(
        "SELECT * FROM import_audit WHERE is_active = 1 ORDER BY version_no DESC LIMIT 1"
    ).fetchone()


def _effective_modes(
    settings: GovernanceSettings,
    filters: DashboardFilterParams,
) -> tuple[str, str]:
    canon = filters.canonical_source or settings.canonical_source
    dmode = filters.date_mode or settings.date_mode
    return canon, dmode


def _build_delivery_where(
    file_id: str,
    filters: DashboardFilterParams,
    settings: GovernanceSettings,
    ignore_date_filter: bool = False,
    alias: str = "",
) -> tuple[str, list[Any], str, str]:
    canon, dmode = _effective_modes(settings, filters)
    p = f"{alias}." if alias else ""
    raw_date_col = "effective_date_strict" if dmode == "strict_raw" else "effective_date_merged"
    date_col = f"{p}{raw_date_col}"
    canon_col = f"{p}{'is_canonical_wh' if canon == 'warehouse_tabs' else 'is_canonical_overall'}"

    clauses = [
        f"{p}file_id = ?",
        f"{canon_col} = 1",
        f"{p}validation_status != 'REJECTED'",
        f"{p}is_voided = 0",
        f"{p}approval_status = 'APPROVED'",
    ]
    params: list[Any] = [file_id]

    if not ignore_date_filter and (filters.date_from or filters.date_to):
        date_parts = []
        if filters.date_from:
            date_parts.append(f"{date_col} >= ?")
            params.append(filters.date_from)
        if filters.date_to:
            date_parts.append(f"{date_col} <= ?")
            params.append(filters.date_to)
        range_expr = " AND ".join(date_parts)
        if filters.include_undated:
            clauses.append(f"(({range_expr}) OR {date_col} IS NULL)")
        else:
            clauses.append(f"({date_col} IS NOT NULL AND {range_expr})")

    if filters.warehouse:
        clauses.append(f"{p}warehouse_id = ?")
        params.append(filters.warehouse)
    if filters.party:
        clauses.append(f"{p}party_canonical = ?")
        params.append(filters.party)
    if filters.truck:
        clauses.append(f"{p}truck_canonical = ?")
        params.append(filters.truck)
    if filters.source_sheet:
        clauses.append(f"{p}source_sheet = ?")
        params.append(filters.source_sheet)
    if filters.search:
        like = f"%{filters.search.strip()}%"
        clauses.append(
            f"({p}party_canonical LIKE ? OR {p}truck_canonical LIKE ? OR {p}source_sheet LIKE ? OR CAST({p}serial_no AS TEXT) LIKE ?)"
        )
        params.extend([like, like, like, like])

    return " AND ".join(clauses), params, raw_date_col, canon


def get_filter_options(
    conn: sqlite3.Connection,
    file_id: str,
    canonical_source: str,
    date_mode: str,
) -> dict[str, Any]:
    canon_col = "is_canonical_wh" if canonical_source == "warehouse_tabs" else "is_canonical_overall"
    date_col = "effective_date_strict" if date_mode == "strict_raw" else "effective_date_merged"

    whs = [
        r["warehouse_id"]
        for r in conn.execute(
            f"SELECT DISTINCT warehouse_id FROM fact_delivery WHERE file_id = ? AND {canon_col} = 1 AND is_voided = 0 AND approval_status = 'APPROVED' ORDER BY warehouse_id",
            (file_id,),
        ).fetchall()
    ]
    parties = [
        r["party_canonical"]
        for r in conn.execute(
            f"SELECT DISTINCT party_canonical FROM fact_delivery WHERE file_id = ? AND {canon_col} = 1 AND party_canonical != '' AND is_voided = 0 AND approval_status = 'APPROVED' ORDER BY party_canonical",
            (file_id,),
        ).fetchall()
    ]
    trucks = [
        r["truck_canonical"]
        for r in conn.execute(
            f"SELECT DISTINCT truck_canonical FROM fact_delivery WHERE file_id = ? AND {canon_col} = 1 AND truck_canonical != '' AND is_voided = 0 AND approval_status = 'APPROVED' ORDER BY truck_canonical",
            (file_id,),
        ).fetchall()
    ]
    sheets = [
        r["source_sheet"]
        for r in conn.execute(
            "SELECT DISTINCT source_sheet FROM fact_delivery WHERE file_id = ? AND is_voided = 0 ORDER BY source_sheet",
            (file_id,),
        ).fetchall()
    ]
    dr = conn.execute(
        f"SELECT MIN({date_col}) AS min_d, MAX({date_col}) AS max_d FROM fact_delivery WHERE file_id = ? AND {canon_col} = 1 AND is_voided = 0 AND approval_status = 'APPROVED' AND {date_col} IS NOT NULL",
        (file_id,),
    ).fetchone()
    months = [
        r["m"]
        for r in conn.execute(
            f"SELECT DISTINCT substr({date_col}, 1, 7) AS m FROM fact_delivery WHERE file_id = ? AND {canon_col} = 1 AND is_voided = 0 AND approval_status = 'APPROVED' AND {date_col} IS NOT NULL ORDER BY m",
            (file_id,),
        ).fetchall()
        if r["m"]
    ]

    return {
        "warehouses": whs,
        "parties": parties,
        "trucks": trucks,
        "source_sheets": sheets,
        "months": months,
        "min_date": dr["min_d"] if dr else None,
        "max_date": dr["max_d"] if dr else None,
    }


def _compute_stock_summary(conn: sqlite3.Connection, file_id: str, filters: DashboardFilterParams) -> dict[str, Any]:
    sheets = [
        r["source_sheet"]
        for r in conn.execute(
            "SELECT DISTINCT source_sheet FROM fact_stock_movement WHERE file_id = ? ORDER BY source_sheet",
            (file_id,),
        ).fetchall()
    ]
    registers = []
    purchase_ledgers = []
    monthly_stock: dict[str, dict[str, float]] = {}

    for sname in sheets:
        # Purchase Ledger section (e.g. SRS top table)
        pl_rows = conn.execute(
            """
            SELECT * FROM fact_stock_movement
            WHERE file_id = ? AND source_sheet = ? AND section_type = 'PURCHASE_LEDGER'
              AND is_voided = 0 AND approval_status = 'APPROVED'
            ORDER BY source_row
            """,
            (file_id, sname),
        ).fetchall()
        if pl_rows:
            txs = [dict(r) for r in pl_rows if r["row_role"] == "TRANSACTION"]
            footer = next((dict(r) for r in pl_rows if r["row_role"] == "SUBTOTAL_FOOTER"), None)
            purchase_ledgers.append(
                {
                    "source_sheet": sname,
                    "company_name": pl_rows[0]["company_name"],
                    "rows": txs,
                    "total_qty": round(sum(r["inward_qty"] or 0.0 for r in txs), 3),
                    "total_value_inr": round(sum(r["inward_value"] or 0.0 for r in txs), 2),
                    "footer_total_qty": footer["inward_qty"] if footer else None,
                    "footer_total_value_inr": footer["inward_value"] if footer else None,
                }
            )

        # Stock Item Register section
        reg_rows = conn.execute(
            """
            SELECT * FROM fact_stock_movement
            WHERE file_id = ? AND source_sheet = ? AND section_type = 'STOCK_REGISTER'
              AND is_voided = 0 AND approval_status = 'APPROVED'
            ORDER BY source_row
            """,
            (file_id, sname),
        ).fetchall()
        if not reg_rows:
            continue

        opening = next((dict(r) for r in reg_rows if r["row_role"] == "OPENING_BALANCE"), None)
        footer = next((dict(r) for r in reg_rows if r["row_role"] == "SUBTOTAL_FOOTER"), None)
        txs = [dict(r) for r in reg_rows if r["row_role"] == "TRANSACTION"]

        # Apply optional date/party filter to transactions view while preserving full register reconciliation
        filtered_txs = txs
        if filters.date_from:
            filtered_txs = [t for t in filtered_txs if (t["movement_date"] or "") >= filters.date_from]
        if filters.date_to:
            filtered_txs = [t for t in filtered_txs if (t["movement_date"] or "") <= filters.date_to]
        if filters.party:
            p_up = filters.party.upper()
            filtered_txs = [t for t in filtered_txs if p_up in (t["particulars"] or "").upper()]

        open_qty = float(opening["inward_qty"] or 0.0) if opening else 0.0
        open_val = float(opening["inward_value"] or 0.0) if opening else 0.0
        inward_tx_qty = sum(float(r["inward_qty"] or 0.0) for r in txs)
        inward_tx_val = sum(float(r["inward_value"] or 0.0) for r in txs)
        outward_tx_qty = sum(float(r["outward_qty"] or 0.0) for r in txs)
        outward_tx_val = sum(float(r["outward_value"] or 0.0) for r in txs)

        recomputed_closing_qty = round(open_qty + inward_tx_qty - outward_tx_qty, 3)
        reported_closing_qty = float(footer["closing_qty"]) if footer and footer["closing_qty"] is not None else None
        reported_closing_val = float(footer["closing_value"]) if footer and footer["closing_value"] is not None else None

        manual_txs = [r for r in txs if r["entry_source"] != "EXCEL_IMPORT"]
        manual_in_qty = round(sum(float(r["inward_qty"] or 0.0) for r in manual_txs), 3)
        manual_out_qty = round(sum(float(r["outward_qty"] or 0.0) for r in manual_txs), 3)
        manual_net_val = round(
            sum(float(r["inward_value"] or 0.0) - float(r["outward_value"] or 0.0) for r in manual_txs),
            2,
        )
        # Reconcile Excel baseline rows cleanly without flagging legitimate post-Excel dashboard entries as mismatches
        baseline_in = sum(
            float(json.loads(r["raw_snapshot_json"])["inward_qty"] or 0.0)
            if r["entry_source"] == "DASHBOARD_OVERRIDE" and r["raw_snapshot_json"]
            else float(r["inward_qty"] or 0.0)
            for r in txs if r["entry_source"] != "MANUAL_DASHBOARD"
        )
        baseline_out = sum(
            float(json.loads(r["raw_snapshot_json"])["outward_qty"] or 0.0)
            if r["entry_source"] == "DASHBOARD_OVERRIDE" and r["raw_snapshot_json"]
            else float(r["outward_qty"] or 0.0)
            for r in txs if r["entry_source"] != "MANUAL_DASHBOARD"
        )
        closing_diff = (
            round((open_qty + baseline_in - baseline_out) - reported_closing_qty, 3)
            if reported_closing_qty is not None
            else 0.0
        )

        # Filtered movement totals
        f_in_qty = round(sum(float(r["inward_qty"] or 0.0) for r in filtered_txs), 3)
        f_in_val = round(sum(float(r["inward_value"] or 0.0) for r in filtered_txs), 2)
        f_out_qty = round(sum(float(r["outward_qty"] or 0.0) for r in filtered_txs), 3)
        f_out_val = round(sum(float(r["outward_value"] or 0.0) for r in filtered_txs), 2)

        # Voucher breakdown
        v_break: dict[str, dict[str, Any]] = {}
        for r in filtered_txs:
            vt = r["voucher_type"] or "Other"
            b = v_break.setdefault(
                vt,
                {
                    "voucher_type": vt,
                    "count": 0,
                    "inward_qty": 0.0,
                    "inward_value": 0.0,
                    "outward_qty": 0.0,
                    "outward_value": 0.0,
                },
            )
            b["count"] += 1
            b["inward_qty"] = round(b["inward_qty"] + float(r["inward_qty"] or 0.0), 3)
            b["inward_value"] = round(b["inward_value"] + float(r["inward_value"] or 0.0), 2)
            b["outward_qty"] = round(b["outward_qty"] + float(r["outward_qty"] or 0.0), 3)
            b["outward_value"] = round(b["outward_value"] + float(r["outward_value"] or 0.0), 2)

        # Monthly movement accumulation
        for r in filtered_txs:
            mkey = (r["movement_date"] or "Unknown")[:7]
            if mkey not in monthly_stock:
                monthly_stock[mkey] = {"inward_qty": 0.0, "outward_qty": 0.0, "inward_value": 0.0, "outward_value": 0.0}
            monthly_stock[mkey]["inward_qty"] = round(
                monthly_stock[mkey]["inward_qty"] + float(r["inward_qty"] or 0.0), 3
            )
            monthly_stock[mkey]["outward_qty"] = round(
                monthly_stock[mkey]["outward_qty"] + float(r["outward_qty"] or 0.0), 3
            )
            monthly_stock[mkey]["inward_value"] = round(
                monthly_stock[mkey]["inward_value"] + float(r["inward_value"] or 0.0), 2
            )
            monthly_stock[mkey]["outward_value"] = round(
                monthly_stock[mkey]["outward_value"] + float(r["outward_value"] or 0.0), 2
            )

        registers.append(
            {
                "source_sheet": sname,
                "company_name": reg_rows[0]["company_name"],
                "quantity_unit": reg_rows[0]["quantity_unit"],
                "value_currency": "INR",
                "opening_date": opening["movement_date"] if opening else None,
                "opening_qty": round(open_qty, 3),
                "opening_value_inr": round(open_val, 2),
                "inward_qty": round(inward_tx_qty, 3),
                "inward_value_inr": round(inward_tx_val, 2),
                "outward_qty": round(outward_tx_qty, 3),
                "outward_value_inr": round(outward_tx_val, 2),
                "net_movement_qty": round(inward_tx_qty - outward_tx_qty, 3),
                "recomputed_closing_qty": recomputed_closing_qty,
                "reported_closing_qty": reported_closing_qty,
                "reported_closing_value_inr": reported_closing_val,
                "manual_inward_qty": manual_in_qty,
                "manual_outward_qty": manual_out_qty,
                "manual_net_value_inr": manual_net_val,
                "closing_diff_qty": closing_diff,
                "reconciled": abs(closing_diff) <= 0.01,
                "transaction_count": len(txs),
                "filtered_transaction_count": len(filtered_txs),
                "filtered_inward_qty": f_in_qty,
                "filtered_inward_value_inr": f_in_val,
                "filtered_outward_qty": f_out_qty,
                "filtered_outward_value_inr": f_out_val,
                "voucher_breakdown": sorted(v_break.values(), key=lambda x: x["outward_qty"] + x["inward_qty"], reverse=True),
            }
        )

    monthly_series = [
        {"month": k, **v} for k, v in sorted(monthly_stock.items()) if k != "Unknown"
    ]
    product_options = [
        r["product_name"]
        for r in conn.execute(
            """
            SELECT DISTINCT product_name
            FROM fact_stock_movement
            WHERE file_id = ? AND is_voided = 0 AND approval_status = 'APPROVED'
              AND product_name IS NOT NULL AND TRIM(product_name) != ''
            ORDER BY product_name
            """,
            (file_id,),
        ).fetchall()
    ]
    all_purchases = []
    for pr in conn.execute(
        """
        SELECT movement_id, source_sheet, company_name, movement_date, particulars,
               voucher_no, product_name, warehouse_id, inward_qty, inward_value, notes
        FROM fact_stock_movement
        WHERE file_id = ? AND section_type = 'STOCK_REGISTER' AND row_role = 'TRANSACTION'
          AND is_voided = 0 AND approval_status = 'APPROVED'
          AND (voucher_type = 'Purchase' OR (inward_qty > 0 AND entry_source = 'MANUAL_DASHBOARD'))
        ORDER BY movement_date, source_sheet, source_row
        """,
        (file_id,),
    ).fetchall():
        iq = float(pr["inward_qty"] or 0.0)
        iv = float(pr["inward_value"]) if pr["inward_value"] is not None else None
        comp_short = "Shadiram" if "shadiram" in (pr["source_sheet"] or "").lower() else "SRS"
        all_purchases.append(
            {
                **dict(pr),
                "company_short": comp_short,
                "rate_per_mt": round(iv / iq, 2) if (iq > 0 and iv is not None and iv > 0) else None,
            }
        )
    return {
        "purchase_ledgers": purchase_ledgers,
        "all_purchases": all_purchases,
        "product_options": product_options,
        "registers": registers,
        "monthly_series": monthly_series,
    }


def _generate_insights(
    arrivals: list[dict[str, Any]],
    bl_qty: Optional[float],
    total_godown: float,
    total_surveyor: float,
    delivery_count: int,
    total_delivery_wt: float,
    dated_count: int,
    undated_count: int,
    top_customers: list[dict[str, Any]],
    top_trucks: list[dict[str, Any]],
    stock_data: dict[str, Any],
    issues: list[dict[str, Any]],
    settings: GovernanceSettings,
    date_mode: str,
    canon_source: str,
    unit_label: str,
) -> list[dict[str, Any]]:
    insights: list[dict[str, Any]] = []

    # 1. Arrival variance (Godown vs Surveyor)
    diff_gs = round(total_godown - total_surveyor, 2)
    pct_gs = round((abs(diff_gs) / total_godown * 100.0) if total_godown else 0.0, 3)
    triggered_gs = (
        abs(diff_gs) > settings.arrival_variance_mt_threshold
        or pct_gs > settings.arrival_variance_pct_threshold
    )
    insights.append(
        {
            "id": "INS-ARRIVAL-VAR",
            "rule": "Arrival variance",
            "severity": "warning" if triggered_gs else "info",
            "triggered": triggered_gs,
            "title": "Godown vs Surveyor Arrival Variance",
            "message": (
                f"Godown recorded {total_godown:,.2f} MT vs Surveyor {total_surveyor:,.2f} MT "
                f"(difference of {diff_gs:+.2f} MT / {pct_gs:.2f}%). "
                f"{'Exceeds' if triggered_gs else 'Within'} configured threshold "
                f"({settings.arrival_variance_mt_threshold} MT / {settings.arrival_variance_pct_threshold}%)."
            ),
            "metric_value": f"{diff_gs:+.2f} MT ({pct_gs:.2f}%)",
            "calculation_basis": "SUM(GODOWN QUANTITY) - SUM(SURVEYOR QUANTITY) across Sheet1 rows 6-8.",
            "threshold": f"|diff| > {settings.arrival_variance_mt_threshold} MT or {settings.arrival_variance_pct_threshold}%",
            "source_ref": "Sheet1!D6:E9",
            "drill_category": "ARRIVAL",
        }
    )

    # 2. BL variance
    if bl_qty:
        diff_bl = round(total_godown - bl_qty, 2)
        triggered_bl = abs(diff_bl) > settings.bl_variance_mt_threshold
        insights.append(
            {
                "id": "INS-BL-VAR",
                "rule": "BL variance",
                "severity": "warning" if triggered_bl else "info",
                "triggered": triggered_bl,
                "title": "Warehouse Arrival vs Bill of Lading (BL)",
                "message": (
                    f"Recorded godown arrival ({total_godown:,.2f} MT) is {abs(diff_bl):,.2f} MT "
                    f"{'above' if diff_bl >= 0 else 'below'} BL quantity ({bl_qty:,.2f} MT = Shadiram 15,000 + SRS 11,971 MT); "
                    f"confirm weighment & moisture/PP bag basis rather than inferring gain."
                ),
                "metric_value": f"{diff_bl:+.2f} MT",
                "calculation_basis": "Sheet1 Godown Total (27,107.28 MT) - BL Quantity (26,971.00 MT).",
                "threshold": f"|diff| > {settings.bl_variance_mt_threshold} MT",
                "source_ref": "Sheet1!D12:D14",
                "drill_category": "ARRIVAL",
            }
        )

    # 3. Customer concentration
    if top_customers and total_delivery_wt > 0:
        n = settings.customer_concentration_top_n
        top_n = top_customers[:n]
        top_n_wt = sum(c["net_weight"] for c in top_n)
        top_n_pct = round((top_n_wt / total_delivery_wt) * 100.0, 2)
        top1 = top_customers[0]
        triggered_conc = top_n_pct >= settings.customer_concentration_pct
        insights.append(
            {
                "id": "INS-CUST-CONC",
                "rule": "Customer concentration",
                "severity": "warning" if triggered_conc else "info",
                "triggered": triggered_conc,
                "title": f"Top {len(top_n)} Customer Concentration",
                "message": (
                    f"Top {len(top_n)} customers represent {top_n_pct:.1f}% ({top_n_wt:,.2f} {unit_label}) of filtered delivery volume; "
                    f"top buyer '{top1['party']}' alone accounts for {top1['share_pct']:.1f}% ({top1['net_weight']:,.2f} {unit_label}, {top1['delivery_count']} loads)."
                ),
                "metric_value": f"{top_n_pct:.1f}%",
                "calculation_basis": f"SUM(top {len(top_n)} customer net_weight) / SUM(canonical net_weight) x 100 ({canon_source}).",
                "threshold": f"Top {n} >= {settings.customer_concentration_pct}%",
                "source_ref": f"Canonical source: {canon_source}",
                "drill_category": "CUSTOMER",
            }
        )

    # 4. High-volume truck (exclude multi-truck/FCL batch labels so single-vehicle leader is accurate)
    if top_trucks:
        single_trucks = [t for t in top_trucks if not t.get("is_batch_dispatch")]
        lead = single_trucks[0] if single_trucks else top_trucks[0]
        most_trips = max(single_trucks or top_trucks, key=lambda x: x["trip_count"])
        triggered_truck = lead["trip_count"] >= settings.high_volume_truck_min_trips
        extra_note = (
            f" Most frequent plate: {most_trips['truck']} ({most_trips['trip_count']} trips, {most_trips['net_weight']:,.2f} {unit_label})."
            if most_trips["truck"] != lead["truck"]
            else ""
        )
        insights.append(
            {
                "id": "INS-HIGH-TRUCK",
                "rule": "High-volume truck",
                "severity": "info",
                "triggered": triggered_truck,
                "title": "Highest-Volume Dispatch Truck (Individual Plate)",
                "message": (
                    f"Truck {lead['truck']} leads individual-vehicle volume with {lead['net_weight']:,.2f} {unit_label} "
                    f"across {lead['trip_count']} trips (avg {lead['avg_load']:,.2f} {unit_label}/trip, {lead['bags']:,} bags).{extra_note}"
                ),
                "metric_value": f"{lead['trip_count']} trips / {lead['net_weight']:,.2f} {unit_label}",
                "calculation_basis": "GROUP BY trimmed canonical plate (excluding multi-truck/FCL batch rows such as '63 TRUCKS', '15 FCL').",
                "threshold": f"Trips >= {settings.high_volume_truck_min_trips}",
                "source_ref": f"Canonical source: {canon_source}",
                "drill_category": "TRUCK",
            }
        )

    # 5. Missing dates
    if undated_count > 0:
        undated_pct = round((undated_count / max(delivery_count, 1)) * 100.0, 1)
        insights.append(
            {
                "id": "INS-MISSING-DATES",
                "rule": "Missing dates",
                "severity": "warning",
                "triggered": True,
                "title": "Undated / Vertically Merged Date Records Excluded from Trends",
                "message": (
                    f"{undated_count:,} of {delivery_count:,} delivery records ({undated_pct}%) lack explicit raw cell dates "
                    f"(Excel vertical date merges) under '{date_mode}' mode and are excluded from dated trend charts."
                ),
                "metric_value": f"{undated_count:,} rows ({undated_pct}%)",
                "calculation_basis": "COUNT(rows where active effective_date IS NULL) in canonical delivery set.",
                "threshold": ">= 1 undated row",
                "source_ref": "Overall!B / New SRS -3!B / New SRS -1A!B",
                "drill_category": "MERGED_DATE_CELL",
            }
        )

    # 6. Stock mismatch
    mismatched_regs = [r for r in stock_data["registers"] if not r["reconciled"]]
    if mismatched_regs:
        r0 = mismatched_regs[0]
        insights.append(
            {
                "id": "INS-STOCK-MISMATCH",
                "rule": "Stock mismatch",
                "severity": "critical",
                "triggered": True,
                "title": f"Stock Closing Balance Variance in {r0['source_sheet']}",
                "message": (
                    f"Opening + Inward - Outward ({r0['recomputed_closing_qty']:,.3f}) differs from reported closing "
                    f"({r0['reported_closing_qty']:,.3f}) by {r0['closing_diff_qty']:+.3f}."
                ),
                "metric_value": f"{r0['closing_diff_qty']:+.3f}",
                "calculation_basis": "Opening + Inward - Outward - Reported Closing.",
                "threshold": f"|diff| > {settings.stock_mismatch_tolerance}",
                "source_ref": r0["source_sheet"],
                "drill_category": "STOCK_RECONCILIATION",
            }
        )
    else:
        srs_reg = next((r for r in stock_data["registers"] if "SRS" in r["source_sheet"] and "Shadiram" not in r["source_sheet"]), None)
        shad_reg = next((r for r in stock_data["registers"] if "Shadiram" in r["source_sheet"]), None)
        insights.append(
            {
                "id": "INS-STOCK-OK",
                "rule": "Stock mismatch",
                "severity": "success",
                "triggered": False,
                "title": "Stock Ledger Opening + Inward - Outward Reconciled",
                "message": (
                    f"Both registers balance cleanly within tolerance (±{settings.stock_mismatch_tolerance} MT): "
                    f"SRS Closing {float(srs_reg['reported_closing_qty'] or srs_reg['recomputed_closing_qty'] or 0):,.3f} MT "
                    f"(diff {float(srs_reg['closing_diff_qty'] or 0):.3f}), "
                    f"Shadiram Closing {float(shad_reg['reported_closing_qty'] or shad_reg['recomputed_closing_qty'] or 0):,.3f} MT "
                    f"(diff {float(shad_reg['closing_diff_qty'] or 0):.3f})."
                    if srs_reg and shad_reg
                    else "Stock registers reconcile within tolerance."
                ),
                "metric_value": "0.000 diff",
                "calculation_basis": "Opening Qty + SUM(Inward Qty) - SUM(Outward Qty) == Footer Closing Qty.",
                "threshold": f"<= {settings.stock_mismatch_tolerance}",
                "source_ref": "SRS stock summary & Shadiram stock summary",
                "drill_category": "STOCK",
            }
        )

    # 7. Completeness & Cross-sheet / Unit alerts
    xref_issues = [i for i in issues if i["category"] == "CROSS_SHEET_MISMATCH"]
    unit_issues = [i for i in issues if i["category"] == "UNIT_CONFLICT"]
    complete_pct = round((dated_count / max(delivery_count, 1)) * 100.0, 1)
    insights.append(
        {
            "id": "INS-COMPLETENESS",
            "rule": "Completeness",
            "severity": "warning" if (xref_issues or unit_issues or undated_count > 0) else "success",
            "triggered": True,
            "title": "Workbook Completeness, Cross-Tab Parity & Unit Audit",
            "message": (
                f"{complete_pct}% of filtered delivery rows have explicit active dates; "
                f"{len(xref_issues)} cross-sheet mismatch(es) detected between Overall & warehouse tabs; "
                f"{len(unit_issues)} footer unit conflict(s) flagged (KGS vs MT)."
            ),
            "metric_value": f"{complete_pct}% dated | {len(xref_issues)} xref | {len(unit_issues)} unit",
            "calculation_basis": "Cross-sheet multiset comparison + footer unit check + active date completeness.",
            "threshold": "100% completeness & 0 conflicts",
            "source_ref": "Overall vs New SRS -1A / -3 / Old SRS -1A",
            "drill_category": "CROSS_SHEET_MISMATCH" if xref_issues else "UNIT_CONFLICT",
        }
    )

    return insights


def get_dashboard_overview(
    conn: sqlite3.Connection,
    filters: DashboardFilterParams,
) -> dict[str, Any]:
    audit_row = resolve_active_file(conn, filters.file_id)
    if not audit_row:
        return {"empty": True}

    file_id = audit_row["file_id"]
    settings = get_governance_settings(conn)
    canon, dmode = _effective_modes(settings, filters)

    where_sql, params, date_col, _ = _build_delivery_where(file_id, filters, settings)
    unit_label = settings.confirmed_unit_label if settings.net_weight_unit_confirmed else "Net Wt (Unconfirmed MT)"
    short_unit = "MT" if settings.net_weight_unit_confirmed else "Units"

    # Delivery aggregates
    agg = conn.execute(
        f"""
        SELECT
            COUNT(*) AS delivery_count,
            COALESCE(SUM(bag_count), 0) AS total_bags,
            COALESCE(SUM(net_weight), 0.0) AS total_net_weight,
            SUM(CASE WHEN {date_col} IS NOT NULL THEN 1 ELSE 0 END) AS dated_count,
            SUM(CASE WHEN {date_col} IS NULL THEN 1 ELSE 0 END) AS undated_count,
            COALESCE(SUM(CASE WHEN {date_col} IS NULL THEN net_weight ELSE 0.0 END), 0.0) AS undated_weight,
            COALESCE(SUM(CASE WHEN {date_col} IS NULL THEN bag_count ELSE 0 END), 0) AS undated_bags
        FROM fact_delivery
        WHERE {where_sql}
        """,
        params,
    ).fetchone()

    delivery_count = int(agg["delivery_count"] or 0)
    total_bags = int(agg["total_bags"] or 0)
    total_delivery_wt = round(float(agg["total_net_weight"] or 0.0), 4)
    avg_load = round(total_delivery_wt / delivery_count, 3) if delivery_count else 0.0
    dated_count = int(agg["dated_count"] or 0)
    undated_count = int(agg["undated_count"] or 0)

    # Trends (strictly dated rows only — undated records are NEVER silently included)
    daily_trend = [
        dict(r)
        for r in conn.execute(
            f"""
            SELECT
                {date_col} AS date,
                COUNT(*) AS delivery_count,
                COALESCE(SUM(bag_count), 0) AS bags,
                ROUND(COALESCE(SUM(net_weight), 0.0), 3) AS net_weight
            FROM fact_delivery
            WHERE {where_sql} AND {date_col} IS NOT NULL
            GROUP BY {date_col}
            ORDER BY {date_col}
            """,
            params,
        ).fetchall()
    ]

    fd_where_sql, fd_params, _, _ = _build_delivery_where(file_id, filters, settings, alias="fd")
    weekly_trend = [
        dict(r)
        for r in conn.execute(
            f"""
            SELECT
                COALESCE(dd.week_start, substr(fd.{date_col}, 1, 10)) AS week_start,
                COUNT(*) AS delivery_count,
                COALESCE(SUM(fd.bag_count), 0) AS bags,
                ROUND(COALESCE(SUM(fd.net_weight), 0.0), 3) AS net_weight
            FROM fact_delivery fd
            LEFT JOIN dim_date dd ON fd.{date_col} = dd.date_key
            WHERE {fd_where_sql} AND fd.{date_col} IS NOT NULL
            GROUP BY 1
            ORDER BY 1
            """,
            fd_params,
        ).fetchall()
    ]

    monthly_trend = [
        dict(r)
        for r in conn.execute(
            f"""
            SELECT
                substr({date_col}, 1, 7) AS month,
                COUNT(*) AS delivery_count,
                COALESCE(SUM(bag_count), 0) AS bags,
                ROUND(COALESCE(SUM(net_weight), 0.0), 3) AS net_weight
            FROM fact_delivery
            WHERE {where_sql} AND {date_col} IS NOT NULL
            GROUP BY 1
            ORDER BY 1
            """,
            params,
        ).fetchall()
    ]

    # Warehouse breakdown (canonical filtered)
    wh_breakdown = [
        dict(r)
        for r in conn.execute(
            f"""
            SELECT
                warehouse_id,
                COUNT(*) AS delivery_count,
                COALESCE(SUM(bag_count), 0) AS bags,
                ROUND(COALESCE(SUM(net_weight), 0.0), 3) AS net_weight,
                ROUND(COALESCE(AVG(net_weight), 0.0), 3) AS avg_load,
                SUM(CASE WHEN {date_col} IS NOT NULL THEN 1 ELSE 0 END) AS dated_count
            FROM fact_delivery
            WHERE {where_sql}
            GROUP BY warehouse_id
            ORDER BY net_weight DESC
            """,
            params,
        ).fetchall()
    ]

    # Top Customers
    raw_customers = conn.execute(
        f"""
        SELECT
            party_canonical AS party,
            COUNT(*) AS delivery_count,
            COALESCE(SUM(bag_count), 0) AS bags,
            ROUND(COALESCE(SUM(net_weight), 0.0), 3) AS net_weight,
            ROUND(COALESCE(AVG(net_weight), 0.0), 3) AS avg_load,
            COUNT(DISTINCT truck_canonical) AS unique_trucks
        FROM fact_delivery
        WHERE {where_sql}
        GROUP BY party_canonical
        ORDER BY net_weight DESC
        """,
        params,
    ).fetchall()
    top_customers: list[dict[str, Any]] = []
    cum_pct = 0.0
    for idx, rc in enumerate(raw_customers, start=1):
        share = round((rc["net_weight"] / total_delivery_wt) * 100.0, 2) if total_delivery_wt else 0.0
        cum_pct = round(cum_pct + share, 2)
        top_customers.append(
            {
                "rank": idx,
                **dict(rc),
                "share_pct": share,
                "cumulative_pct": min(100.0, cum_pct),
            }
        )

    # Top Trucks (classify individual plates vs batch/FCL entries like '63 TRUCKS', '15 FCL')
    top_trucks = []
    for idx, rt in enumerate(
        conn.execute(
            f"""
            SELECT
                truck_canonical AS truck,
                COUNT(*) AS trip_count,
                COALESCE(SUM(bag_count), 0) AS bags,
                ROUND(COALESCE(SUM(net_weight), 0.0), 3) AS net_weight,
                ROUND(COALESCE(AVG(net_weight), 0.0), 3) AS avg_load,
                COUNT(DISTINCT party_canonical) AS unique_parties
            FROM fact_delivery
            WHERE {where_sql}
            GROUP BY truck_canonical
            ORDER BY net_weight DESC
            """,
            params,
        ).fetchall(),
        start=1,
    ):
        plate = rt["truck"] or ""
        is_batch = bool(re.search(r"\b(TRUCKS|FCL)\b", plate)) or not bool(re.match(r"^[A-Z]{2}\s*\d", plate))
        top_trucks.append(
            {
                "rank": idx,
                **dict(rt),
                "is_batch_dispatch": is_batch,
                "share_pct": round((rt["net_weight"] / total_delivery_wt) * 100.0, 2) if total_delivery_wt else 0.0,
            }
        )

    # Arrival reconciliation (Sheet1) - filter by warehouse if warehouse filter is active
    arr_clauses = ["file_id = ?", "is_voided = 0", "approval_status = 'APPROVED'"]
    arr_params: list[Any] = [file_id]
    if filters.warehouse and filters.warehouse != "UNASSIGNED":
        arr_clauses.append("warehouse_id = ?")
        arr_params.append(filters.warehouse)
    arrivals = [
        dict(r)
        for r in conn.execute(
            f"SELECT * FROM fact_arrival WHERE {' AND '.join(arr_clauses)} ORDER BY CASE WHEN entry_source = 'MANUAL_DASHBOARD' THEN 0 ELSE 1 END, source_row",
            arr_params,
        ).fetchall()
    ]
    all_arrivals = [
        dict(r)
        for r in conn.execute(
            "SELECT * FROM fact_arrival WHERE file_id = ? AND is_voided = 0 AND approval_status = 'APPROVED' ORDER BY source_row",
            (file_id,),
        ).fetchall()
    ]
    total_godown = round(sum(float(a["godown_qty"] or 0.0) for a in arrivals), 2)
    total_surveyor = round(sum(float(a["surveyor_qty"] or 0.0) for a in arrivals), 2)
    total_linked = round(sum(float(a["linked_delivery_qty"] or 0.0) for a in arrivals), 2)
    excel_bl = next((a["bl_qty"] for a in all_arrivals if a["entry_source"] != "MANUAL_DASHBOARD" and a["bl_qty"] is not None), None)
    manual_bl = sum(float(a["bl_qty"] or 0.0) for a in all_arrivals if a["entry_source"] == "MANUAL_DASHBOARD" and a["bl_qty"] is not None)
    bl_qty = round(float(excel_bl or 0.0) + manual_bl, 2) if (excel_bl is not None or manual_bl > 0) else None
    bl_split_note = next((a["bl_split_note"] for a in all_arrivals if a["bl_split_note"]), None)
    full_godown = round(sum(float(a["godown_qty"] or 0.0) for a in all_arrivals), 2)
    full_surveyor = round(sum(float(a["surveyor_qty"] or 0.0) for a in all_arrivals), 2)

    arrival_vs_surveyor = round(total_godown - total_surveyor, 2)
    arrival_vs_bl = round(full_godown - float(bl_qty), 2) if bl_qty is not None else None
    surveyor_vs_bl = round(full_surveyor - float(bl_qty), 2) if bl_qty is not None else None
    linked_variance = round(total_godown - total_linked, 2)

    # Cross-tab parity (Overall vs Warehouse tabs - unaffected by canonical switch, always shown for transparency)
    parity_rows = conn.execute(
        """
        SELECT
            source_sheet,
            COUNT(*) AS row_count,
            COALESCE(SUM(bag_count), 0) AS bags,
            ROUND(COALESCE(SUM(net_weight), 0.0), 3) AS net_weight
        FROM fact_delivery
        WHERE file_id = ? AND is_voided = 0 AND approval_status = 'APPROVED'
        GROUP BY source_sheet
        ORDER BY source_sheet
        """,
        (file_id,),
    ).fetchall()
    sheet_parity = [dict(r) for r in parity_rows]
    footers = [
        dict(r)
        for r in conn.execute(
            "SELECT * FROM sheet_footer_summary WHERE file_id = ? ORDER BY source_sheet, source_row",
            (file_id,),
        ).fetchall()
    ]

    # Stock & Ledger
    stock_data = _compute_stock_summary(conn, file_id, filters)
    combined_stock_net = round(sum(r["net_movement_qty"] for r in stock_data["registers"]), 3)
    all_reconciled = all(r["reconciled"] for r in stock_data["registers"])

    # Issues & Data Quality (split Open vs Resolved)
    issues = [
        dict(r)
        for r in conn.execute(
            "SELECT * FROM validation_issue WHERE file_id = ? AND resolution_status = 'OPEN' ORDER BY CASE severity WHEN 'CRITICAL' THEN 1 WHEN 'WARNING' THEN 2 ELSE 3 END, source_sheet, source_row",
            (file_id,),
        ).fetchall()
    ]
    resolved_issues = [
        dict(r)
        for r in conn.execute(
            "SELECT * FROM validation_issue WHERE file_id = ? AND resolution_status = 'RESOLVED' ORDER BY resolved_at DESC",
            (file_id,),
        ).fetchall()
    ]
    pending_draft_count = int(
        conn.execute(
            """
            SELECT (
                (SELECT COUNT(*) FROM fact_arrival WHERE file_id = ? AND is_voided = 0 AND approval_status = 'PENDING_APPROVAL') +
                (SELECT COUNT(*) FROM fact_stock_movement WHERE file_id = ? AND is_voided = 0 AND approval_status = 'PENDING_APPROVAL') +
                (SELECT COUNT(*) FROM fact_delivery WHERE file_id = ? AND is_voided = 0 AND approval_status = 'PENDING_APPROVAL') +
                (SELECT COUNT(*) FROM pending_record_edit WHERE file_id = ? AND status = 'PENDING_APPROVAL')
            ) AS cnt
            """,
            (file_id, file_id, file_id, file_id),
        ).fetchone()["cnt"]
    )
    issue_counts_by_cat: dict[str, int] = {}
    issue_counts_by_sev: dict[str, int] = {"CRITICAL": 0, "WARNING": 0, "INFO": 0}
    for iss in issues:
        issue_counts_by_cat[iss["category"]] = issue_counts_by_cat.get(iss["category"], 0) + 1
        issue_counts_by_sev[iss["severity"]] = issue_counts_by_sev.get(iss["severity"], 0) + 1

    # Import versions history
    versions = [
        dict(r)
        for r in conn.execute(
            """
            SELECT file_id, version_no, filename, upload_time, uploader, status, is_active,
                   rows_read, rows_accepted, rows_flagged, rows_rejected, canonical_source, date_mode, net_weight_unit_confirmed, notes
            FROM import_audit
            ORDER BY version_no DESC
            """
        ).fetchall()
    ]

    # Build 12 KPI Catalogue items matching Section 7
    top1_share = top_customers[0]["share_pct"] if top_customers else 0.0
    top1_name = top_customers[0]["party"] if top_customers else "N/A"
    kpis = [
        {
            "key": "total_delivery_net_weight",
            "label": "Total Delivery Net Weight",
            "value": round(total_delivery_wt, 2),
            "unit": short_unit,
            "unit_detail": unit_label,
            "context": f"Canonical: {'Warehouse Tabs (3 sheets)' if canon == 'warehouse_tabs' else 'Overall Register'}",
            "tooltip": "SUM(valid NET WEIGHT) in active filters using ONE canonical dataset so Overall and warehouse tabs are never double-counted.",
            "status": "neutral" if settings.net_weight_unit_confirmed else "warning",
        },
        {
            "key": "total_bags",
            "label": "Total Bags",
            "value": total_bags,
            "unit": "Bags",
            "unit_detail": "PP Bags (90g/bag footer note)",
            "context": f"{delivery_count:,} delivery records",
            "tooltip": "SUM(NO. OF BAGS) for valid, non-duplicated canonical records.",
            "status": "neutral",
        },
        {
            "key": "delivery_count",
            "label": "Delivery Count",
            "value": delivery_count,
            "unit": "Records",
            "unit_detail": f"{dated_count} dated / {undated_count} undated",
            "context": f"Date mode: {dmode}",
            "tooltip": "COUNT(valid unique delivery records) keyed by source_sheet + source_row.",
            "status": "warning" if undated_count > 0 else "success",
        },
        {
            "key": "average_load",
            "label": "Average Load",
            "value": avg_load,
            "unit": f"{short_unit}/Trip",
            "unit_detail": unit_label,
            "context": f"Across {len(top_trucks)} active trucks",
            "tooltip": "Total delivery net weight divided by delivery count.",
            "status": "neutral",
        },
        {
            "key": "warehouse_arrival",
            "label": "Warehouse Arrival (Godown)",
            "value": total_godown,
            "unit": "MT",
            "unit_detail": "Confirmed MT in Sheet1",
            "context": f"BL Ref: {bl_qty:,.2f} MT" if bl_qty else "Sheet1 summary",
            "tooltip": "SUM(GODOWN QUANTITY) from Sheet1 summary statement.",
            "status": "neutral",
        },
        {
            "key": "surveyor_quantity",
            "label": "Surveyor Quantity",
            "value": total_surveyor,
            "unit": "MT",
            "unit_detail": "Confirmed MT in Sheet1",
            "context": f"{len(arrivals)} warehouse(s)",
            "tooltip": "SUM(SURVEYOR QUANTITY) from Sheet1; kept distinct from godown quantity.",
            "status": "neutral",
        },
        {
            "key": "arrival_vs_surveyor",
            "label": "Arrival vs Surveyor",
            "value": arrival_vs_surveyor,
            "unit": "MT",
            "unit_detail": "Godown - Surveyor",
            "context": f"{round((arrival_vs_surveyor / total_godown * 100) if total_godown else 0, 2):+.2f}% variance",
            "tooltip": "Godown quantity - Surveyor quantity (positive = Godown higher than Surveyor).",
            "status": "warning" if abs(arrival_vs_surveyor) > settings.arrival_variance_mt_threshold else "success",
        },
        {
            "key": "arrival_vs_bl",
            "label": "Arrival vs BL",
            "value": arrival_vs_bl,
            "unit": "MT",
            "unit_detail": "Godown Total - BL Qty",
            "context": f"Surveyor vs BL: {surveyor_vs_bl:+.2f} MT" if surveyor_vs_bl is not None else "",
            "tooltip": "Godown total (27,107.28 MT) - BL quantity (26,971.00 MT).",
            "status": "warning" if arrival_vs_bl and abs(arrival_vs_bl) > settings.bl_variance_mt_threshold else "success",
        },
        {
            "key": "linked_delivery_variance",
            "label": "Linked Delivery Variance",
            "value": linked_variance,
            "unit": "MT",
            "unit_detail": "Godown - Linked Sheet1 Col H",
            "context": f"Linked total: {total_linked:,.2f} MT",
            "tooltip": "Godown quantity - Linked delivery quantity from Sheet1 formula cells (=+'New SRS -3'!F760 etc.).",
            "status": "warning" if abs(linked_variance) > 10 else "neutral",
        },
        {
            "key": "stock_net_movement",
            "label": "Stock Net Movement",
            "value": combined_stock_net,
            "unit": "MT (Ledger)",
            "unit_detail": "Inward - Outward (SRS + Shadiram)",
            "context": "Excludes Opening Balance & INR Value",
            "tooltip": "Inward quantity - Outward quantity across SRS & Shadiram stock item registers (quantities only; INR value kept separate).",
            "status": "neutral",
        },
        {
            "key": "closing_stock_check",
            "label": "Closing Stock Check",
            "value": 0.0 if all_reconciled else sum(r["closing_diff_qty"] for r in stock_data["registers"]),
            "unit": "MT Diff",
            "unit_detail": "RECONCILED" if all_reconciled else "MISMATCH",
            "context": f"{len(stock_data['registers'])} stock registers verified",
            "tooltip": "Opening + Inward - Outward compared against reported Closing balance.",
            "status": "success" if all_reconciled else "critical",
        },
        {
            "key": "customer_share",
            "label": "Top Customer Share",
            "value": top1_share,
            "unit": "%",
            "unit_detail": top1_name,
            "context": f"Top {settings.customer_concentration_top_n} share: {round(sum(c['share_pct'] for c in top_customers[:settings.customer_concentration_top_n]), 1)}%",
            "tooltip": "Customer delivered quantity / total canonical delivered quantity x 100.",
            "status": "warning" if top1_share > 30 else "neutral",
        },
    ]

    insights = _generate_insights(
        arrivals=all_arrivals,
        bl_qty=bl_qty,
        total_godown=full_godown,
        total_surveyor=full_surveyor,
        delivery_count=delivery_count,
        total_delivery_wt=total_delivery_wt,
        dated_count=dated_count,
        undated_count=undated_count,
        top_customers=top_customers,
        top_trucks=top_trucks,
        stock_data=stock_data,
        issues=issues,
        settings=settings,
        date_mode=dmode,
        canon_source=canon,
        unit_label=short_unit,
    )

    return {
        "empty": False,
        "import_meta": {
            "file_id": audit_row["file_id"],
            "version_no": audit_row["version_no"],
            "filename": audit_row["filename"],
            "upload_time": audit_row["upload_time"],
            "uploader": audit_row["uploader"],
            "status": audit_row["status"],
            "rows_read": audit_row["rows_read"],
            "rows_accepted": audit_row["rows_accepted"],
            "rows_flagged": audit_row["rows_flagged"],
            "rows_rejected": audit_row["rows_rejected"],
            "canonical_source": canon,
            "date_mode": dmode,
            "net_weight_unit_confirmed": settings.net_weight_unit_confirmed,
            "unit_display": short_unit,
            "sheets_detected": json.loads(audit_row["sheets_detected_json"]),
        },
        "governance": settings.model_dump(),
        "versions": versions,
        "filter_options": get_filter_options(conn, file_id, canon, dmode),
        "date_coverage": {
            "total_filtered_rows": delivery_count,
            "dated_rows": dated_count,
            "undated_rows": undated_count,
            "undated_weight": round(float(agg["undated_weight"] or 0.0), 3),
            "undated_bags": int(agg["undated_bags"] or 0),
            "date_mode": dmode,
        },
        "kpis": kpis,
        "delivery_trends": {
            "daily": daily_trend,
            "weekly": weekly_trend,
            "monthly": monthly_trend,
        },
        "warehouse_performance": {
            "breakdown": wh_breakdown,
            "sheet_parity": sheet_parity,
            "footers": footers,
        },
        "arrival_reconciliation": {
            "rows": arrivals,
            "all_rows": all_arrivals,
            "total_godown_mt": total_godown,
            "total_surveyor_mt": total_surveyor,
            "total_linked_mt": total_linked,
            "bl_qty_mt": bl_qty,
            "bl_split_note": bl_split_note,
            "arrival_vs_surveyor_mt": arrival_vs_surveyor,
            "arrival_vs_bl_mt": arrival_vs_bl,
            "surveyor_vs_bl_mt": surveyor_vs_bl,
            "linked_variance_mt": linked_variance,
        },
        "top_customers": top_customers,
        "top_trucks": top_trucks,
        "stock_summary": stock_data,
        "insights": insights,
        "data_quality": {
            "total_issues": len(issues),
            "resolved_count": len(resolved_issues),
            "by_severity": issue_counts_by_sev,
            "by_category": issue_counts_by_cat,
            "issues": issues,
            "resolved_issues": resolved_issues,
        },
        "pending_drafts_count": pending_draft_count,
    }


def get_transactions(
    conn: sqlite3.Connection,
    filters: DashboardFilterParams,
    page: int = 1,
    page_size: int = 50,
    sort_by: str = "source_row",
    sort_dir: str = "asc",
    include_non_canonical: bool = False,
) -> dict[str, Any]:
    audit_row = resolve_active_file(conn, filters.file_id)
    if not audit_row:
        return {"total": 0, "rows": [], "page": page, "page_size": page_size}

    file_id = audit_row["file_id"]
    settings = get_governance_settings(conn)
    where_sql, params, date_col, canon = _build_delivery_where(file_id, filters, settings)
    if include_non_canonical:
        # Allow inspecting all sheets including non-canonical rows if explicitly requested in Explorer
        where_sql = where_sql.replace("is_canonical_wh = 1", "1=1").replace("is_canonical_overall = 1", "1=1")

    allowed_sorts = {
        "source_row": "source_row",
        "serial_no": "serial_no",
        "effective_date": date_col,
        "warehouse_id": "warehouse_id",
        "party_canonical": "party_canonical",
        "truck_canonical": "truck_canonical",
        "bag_count": "bag_count",
        "net_weight": "net_weight",
        "source_sheet": "source_sheet",
        "validation_status": "validation_status",
    }
    order_col = allowed_sorts.get(sort_by, "source_row")
    direction = "DESC" if sort_dir.lower() == "desc" else "ASC"

    total = int(
        conn.execute(f"SELECT COUNT(*) AS cnt FROM fact_delivery WHERE {where_sql}", params).fetchone()["cnt"]
    )
    offset = max(0, (page - 1) * page_size)
    pending_edits_map: dict[str, dict[str, Any]] = {}
    for pe in conn.execute(
        "SELECT * FROM pending_record_edit WHERE file_id = ? AND entity_type = 'delivery' AND status = 'PENDING_APPROVAL'",
        (file_id,),
    ).fetchall():
        pending_edits_map[pe["target_id"]] = {
            **dict(pe),
            "payload": json.loads(pe["payload_json"]),
        }
    rows = [
        {
            **dict(r),
            "effective_date": r[date_col],
            "validation_flags": json.loads(r["validation_flags_json"]),
            "pending_edit": pending_edits_map.get(r["delivery_id"]),
        }
        for r in conn.execute(
            f"""
            SELECT * FROM fact_delivery
            WHERE {where_sql}
            ORDER BY CASE WHEN entry_source = 'MANUAL_DASHBOARD' THEN 0 ELSE 1 END,
                     {order_col} {direction}, source_sheet ASC, source_row ASC
            LIMIT ? OFFSET ?
            """,
            [*params, page_size, offset],
        ).fetchall()
    ]

    return {
        "total": total,
        "page": page,
        "page_size": page_size,
        "canonical_source": canon,
        "date_mode": settings.date_mode if not filters.date_mode else filters.date_mode,
        "rows": rows,
    }


def _normalize_stock_warehouse_filter(warehouse: Optional[str]) -> Optional[str]:
    if not warehouse:
        return None
    val = warehouse.strip().upper().replace("-", " ")
    val = " ".join(val.split())
    if val in ("UNASSIGNED", "NONE", "NOT ASSIGNED"):
        return "UNASSIGNED"
    if "NEW" in val and "3" in val:
        return "New SRS - 3"
    if "NEW" in val and "1A" in val:
        return "New SRS - 1A"
    if "OLD" in val and "1A" in val:
        return "Old SRS - 1A"
    return warehouse.strip()


def get_stock_movements(
    conn: sqlite3.Connection,
    file_id: Optional[str] = None,
    sheet: Optional[str] = None,
    voucher_type: Optional[str] = None,
    product_name: Optional[str] = None,
    warehouse: Optional[str] = None,
    search: Optional[str] = None,
    page: int = 1,
    page_size: int = 50,
) -> dict[str, Any]:
    audit_row = resolve_active_file(conn, file_id)
    if not audit_row:
        return {
            "total": 0,
            "rows": [],
            "page": page,
            "page_size": page_size,
            "summary": {
                "total_count": 0,
                "inward_qty": 0.0,
                "inward_value": 0.0,
                "outward_qty": 0.0,
                "outward_value": 0.0,
                "net_qty": 0.0,
            },
            "warehouse_summary": [],
            "monthly_series": [],
        }
    fid = audit_row["file_id"]
    from .sales_dispatch import ensure_sales_dispatch_initialized

    ensure_sales_dispatch_initialized(conn, fid)
    base_clauses: list[str] = []
    base_params: list[Any] = []
    if sheet:
        base_clauses.append("source_sheet = ?")
        base_params.append(sheet)
    if voucher_type:
        base_clauses.append("voucher_type = ?")
        base_params.append(voucher_type)
    if product_name:
        base_clauses.append("COALESCE(product_name, 'Yellow Peas') = ?")
        base_params.append(product_name)
    if search:
        like = f"%{search.strip()}%"
        base_clauses.append(
            "(particulars LIKE ? OR voucher_no LIKE ? OR voucher_type LIKE ? OR COALESCE(product_name, '') LIKE ? OR COALESCE(effective_warehouse, '') LIKE ?)"
        )
        base_params.extend([like, like, like, like, like])

    pre_wh_sql = " AND ".join(base_clauses) if base_clauses else "1=1"
    wh_clauses = list(base_clauses)
    wh_params = list(base_params)
    wh_filter = _normalize_stock_warehouse_filter(warehouse)
    if wh_filter == "UNASSIGNED":
        wh_clauses.append("(effective_warehouse IS NULL OR TRIM(effective_warehouse) = '')")
    elif wh_filter:
        wh_clauses.append("(',' || COALESCE(effective_warehouse, '') || ',') LIKE ?")
        wh_params.append(f"%,{wh_filter},%")
    where_sql = " AND ".join(wh_clauses) if wh_clauses else "1=1"

    cte_sql = """
        WITH alloc_wh AS (
            SELECT
                a.file_id,
                a.stock_movement_id,
                GROUP_CONCAT(DISTINCT a.warehouse_name) AS linked_warehouses
            FROM sales_dispatch_allocation a
            JOIN sales_dispatch_review r ON r.review_id = a.review_id
            WHERE a.file_id = ?
              AND a.stock_movement_id IS NOT NULL
              AND r.match_status != 'REJECTED'
            GROUP BY a.file_id, a.stock_movement_id
        ),
        base_mov AS (
            SELECT
                m.*,
                sa.linked_warehouses AS matched_warehouse,
                COALESCE(NULLIF(TRIM(m.warehouse_id), ''), sa.linked_warehouses) AS effective_warehouse,
                CASE
                    WHEN NULLIF(TRIM(m.warehouse_id), '') IS NOT NULL THEN 'saved'
                    WHEN sa.linked_warehouses IS NOT NULL THEN 'matched'
                    ELSE NULL
                END AS warehouse_source
            FROM fact_stock_movement m
            LEFT JOIN alloc_wh sa
              ON sa.file_id = m.file_id AND sa.stock_movement_id = m.movement_id
            WHERE m.file_id = ?
              AND m.section_type = 'STOCK_REGISTER'
              AND m.row_role = 'TRANSACTION'
              AND m.is_voided = 0
              AND m.approval_status != 'REJECTED'
        )
    """
    cte_params = [fid, fid]

    agg = conn.execute(
        f"""
        {cte_sql}
        SELECT
            COUNT(*) AS total_count,
            ROUND(COALESCE(SUM(inward_qty), 0), 3) AS inward_qty,
            ROUND(COALESCE(SUM(inward_value), 0), 2) AS inward_value,
            ROUND(COALESCE(SUM(outward_qty), 0), 3) AS outward_qty,
            ROUND(COALESCE(SUM(outward_value), 0), 2) AS outward_value
        FROM base_mov
        WHERE {where_sql}
        """,
        [*cte_params, *wh_params],
    ).fetchone()
    total = int(agg["total_count"] or 0)
    summary = {
        "total_count": total,
        "inward_qty": round(float(agg["inward_qty"] or 0.0), 3),
        "inward_value": round(float(agg["inward_value"] or 0.0), 2),
        "outward_qty": round(float(agg["outward_qty"] or 0.0), 3),
        "outward_value": round(float(agg["outward_value"] or 0.0), 2),
        "net_qty": round(float(agg["inward_qty"] or 0.0) - float(agg["outward_qty"] or 0.0), 3),
    }

    wh_buckets: dict[str, dict[str, Any]] = {
        "New SRS - 3": {"warehouse": "New SRS - 3", "count": 0, "inward_qty": 0.0, "outward_qty": 0.0, "inward_value": 0.0, "outward_value": 0.0},
        "New SRS - 1A": {"warehouse": "New SRS - 1A", "count": 0, "inward_qty": 0.0, "outward_qty": 0.0, "inward_value": 0.0, "outward_value": 0.0},
        "Old SRS - 1A": {"warehouse": "Old SRS - 1A", "count": 0, "inward_qty": 0.0, "outward_qty": 0.0, "inward_value": 0.0, "outward_value": 0.0},
    }
    for wr in conn.execute(
        f"""
        {cte_sql}
        SELECT
            COALESCE(NULLIF(TRIM(effective_warehouse), ''), 'UNASSIGNED') AS wh_key,
            COUNT(*) AS cnt,
            ROUND(COALESCE(SUM(inward_qty), 0), 3) AS in_qty,
            ROUND(COALESCE(SUM(outward_qty), 0), 3) AS out_qty,
            ROUND(COALESCE(SUM(inward_value), 0), 2) AS in_val,
            ROUND(COALESCE(SUM(outward_value), 0), 2) AS out_val
        FROM base_mov
        WHERE {pre_wh_sql}
        GROUP BY wh_key
        """,
        [*cte_params, *base_params],
    ).fetchall():
        key = str(wr["wh_key"])
        normalized_key = _normalize_stock_warehouse_filter(key) or key
        targets = [normalized_key] if normalized_key in wh_buckets else [t for t in ("New SRS - 3", "New SRS - 1A", "Old SRS - 1A") if t.upper().replace("-", " ") in key.upper().replace("-", " ")]
        if not targets:
            continue
        for t in targets:
            b = wh_buckets[t]
            b["count"] += int(wr["cnt"] or 0)
            b["inward_qty"] = round(b["inward_qty"] + float(wr["in_qty"] or 0.0), 3)
            b["outward_qty"] = round(b["outward_qty"] + float(wr["out_qty"] or 0.0), 3)
            b["inward_value"] = round(b["inward_value"] + float(wr["in_val"] or 0.0), 2)
            b["outward_value"] = round(b["outward_value"] + float(wr["out_val"] or 0.0), 2)

    pending_edits_map: dict[str, dict[str, Any]] = {}
    for pe in conn.execute(
        "SELECT * FROM pending_record_edit WHERE file_id = ? AND entity_type = 'stock' AND status = 'PENDING_APPROVAL'",
        (fid,),
    ).fetchall():
        pending_edits_map[pe["target_id"]] = {
            **dict(pe),
            "payload": json.loads(pe["payload_json"]),
        }
    offset = max(0, (page - 1) * page_size)
    rows = []
    for r in conn.execute(
        f"""
        {cte_sql}
        SELECT * FROM base_mov
        WHERE {where_sql}
        ORDER BY CASE WHEN approval_status = 'PENDING_APPROVAL' THEN 0 WHEN entry_source != 'EXCEL_IMPORT' THEN 1 ELSE 2 END,
                 source_sheet,
                 CASE WHEN entry_source = 'MANUAL_DASHBOARD' THEN -source_row ELSE source_row END
        LIMIT ? OFFSET ?
        """,
        [*cte_params, *wh_params, page_size, offset],
    ).fetchall():
        rd = dict(r)
        in_q = float(rd.get("inward_qty") or 0.0)
        out_q = float(rd.get("outward_qty") or 0.0)
        q = in_q if in_q > 0 else out_q
        v = float(rd["inward_value"]) if (in_q > 0 and rd.get("inward_value") is not None) else (
            float(rd["outward_value"]) if (out_q > 0 and rd.get("outward_value") is not None) else None
        )
        rd["product_name"] = rd.get("product_name") or "Yellow Peas"
        rd["rate_per_mt"] = round(v / q, 2) if (q > 0 and v is not None and v > 0) else None
        rd["validation_flags"] = json.loads(rd["validation_flags_json"])
        rd["pending_edit"] = pending_edits_map.get(rd["movement_id"])
        rows.append(rd)
    monthly_rows = conn.execute(
        f"""
        {cte_sql}
        SELECT
            SUBSTR(movement_date, 1, 7) AS month,
            ROUND(COALESCE(SUM(inward_qty), 0), 3) AS inward_qty,
            ROUND(COALESCE(SUM(outward_qty), 0), 3) AS outward_qty,
            ROUND(COALESCE(SUM(inward_value), 0), 2) AS inward_value,
            ROUND(COALESCE(SUM(outward_value), 0), 2) AS outward_value
        FROM base_mov
        WHERE {where_sql}
          AND section_type = 'STOCK_REGISTER'
          AND row_role = 'TRANSACTION'
          AND movement_date IS NOT NULL
          AND TRIM(movement_date) != ''
        GROUP BY SUBSTR(movement_date, 1, 7)
        ORDER BY month
        """,
        [*cte_params, *wh_params],
    ).fetchall()
    monthly_series = [dict(mr) for mr in monthly_rows if mr["month"]]

    return {
        "total": total,
        "page": page,
        "page_size": page_size,
        "rows": rows,
        "summary": summary,
        "warehouse_summary": list(wh_buckets.values()),
        "monthly_series": monthly_series,
    }


def compare_imports(conn: sqlite3.Connection, file_id_a: str, file_id_b: str) -> dict[str, Any]:
    a = conn.execute("SELECT * FROM import_audit WHERE file_id = ?", (file_id_a,)).fetchone()
    b = conn.execute("SELECT * FROM import_audit WHERE file_id = ?", (file_id_b,)).fetchone()
    if not a or not b:
        raise ValueError("One or both import versions could not be found.")
    sum_a = json.loads(a["summary_json"])
    sum_b = json.loads(b["summary_json"])

    def _stats(fid: str) -> dict[str, Any]:
        arr = conn.execute(
            "SELECT ROUND(COALESCE(SUM(godown_qty),0),2) AS gd, ROUND(COALESCE(SUM(surveyor_qty),0),2) AS sv FROM fact_arrival WHERE file_id=?",
            (fid,),
        ).fetchone()
        wh_d = conn.execute(
            "SELECT COUNT(*) AS c, COALESCE(SUM(bag_count),0) AS bags, ROUND(COALESCE(SUM(net_weight),0),3) AS wt FROM fact_delivery WHERE file_id=? AND is_canonical_wh=1",
            (fid,),
        ).fetchone()
        ov_d = conn.execute(
            "SELECT COUNT(*) AS c, COALESCE(SUM(bag_count),0) AS bags, ROUND(COALESCE(SUM(net_weight),0),3) AS wt FROM fact_delivery WHERE file_id=? AND is_canonical_overall=1",
            (fid,),
        ).fetchone()
        iss = conn.execute(
            "SELECT COUNT(*) AS c FROM validation_issue WHERE file_id=?",
            (fid,),
        ).fetchone()
        return {
            "godown_mt": arr["gd"],
            "surveyor_mt": arr["sv"],
            "wh_delivery_rows": wh_d["c"],
            "wh_bags": wh_d["bags"],
            "wh_net_weight": wh_d["wt"],
            "overall_delivery_rows": ov_d["c"],
            "overall_bags": ov_d["bags"],
            "overall_net_weight": ov_d["wt"],
            "issues_count": iss["c"],
        }

    sa = _stats(file_id_a)
    sb = _stats(file_id_b)
    deltas = {k: round((sb[k] or 0) - (sa[k] or 0), 3) if isinstance(sa[k], (int, float)) else None for k in sa}
    return {
        "version_a": {**dict(a), "summary": sum_a, "metrics": sa},
        "version_b": {**dict(b), "summary": sum_b, "metrics": sb},
        "deltas_b_minus_a": deltas,
    }


def export_deliveries_csv(conn: sqlite3.Connection, filters: DashboardFilterParams) -> tuple[str, str]:
    audit_row = resolve_active_file(conn, filters.file_id)
    if not audit_row:
        return "No active dataset\n", "darya_satya_empty.csv"
    file_id = audit_row["file_id"]
    settings = get_governance_settings(conn)
    where_sql, params, date_col, canon = _build_delivery_where(file_id, filters, settings)
    rows = conn.execute(
        f"SELECT * FROM fact_delivery WHERE {where_sql} ORDER BY source_sheet, source_row",
        params,
    ).fetchall()

    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["# MV DARYA SATYA - Canadian Yellow Peas Export"])
    writer.writerow(["# Source Workbook", audit_row["filename"], "Version", f"v{audit_row['version_no']}", "Upload Time", audit_row["upload_time"]])
    writer.writerow(["# Canonical Source", canon, "Date Mode", filters.date_mode or settings.date_mode, "Unit", settings.confirmed_unit_label if settings.net_weight_unit_confirmed else "UNCONFIRMED"])
    writer.writerow(["# Active Filters", json.dumps({k: v for k, v in filters.model_dump().items() if v})])
    writer.writerow([
        "Source Sheet", "Excel Row", "S.NO.", "Effective Date", "Raw Date", "Merged Date",
        "Date Status", "Warehouse", "Truck No (Canonical)", "Truck No (Raw)",
        "Party Name (Canonical)", "No. of Bags", "Net Weight", "Unit", "Validation Status",
        "Entry Source", "Approval Status",
    ])
    for r in rows:
        writer.writerow([
            r["source_sheet"], r["source_row"], r["serial_no"], r[date_col] or "UNDATED",
            r["raw_date"] or "", r["merged_cell_date"] or "", r["date_status"],
            r["warehouse_id"], r["truck_canonical"], r["truck_no_raw"],
            r["party_canonical"], r["bag_count"], r["net_weight"], r["net_weight_unit"],
            r["validation_status"], r["entry_source"], r["approval_status"],
        ])
    return buf.getvalue(), f"mv_darya_satya_deliveries_v{audit_row['version_no']}.csv"


def export_deliveries_xlsx(conn: sqlite3.Connection, filters: DashboardFilterParams) -> tuple[bytes, str]:
    audit_row = resolve_active_file(conn, filters.file_id)
    wb = openpyxl.Workbook()
    ws_meta = wb.active
    ws_meta.title = "Export_Metadata"
    if not audit_row:
        ws_meta.append(["Status", "No active dataset"])
        bio = io.BytesIO()
        wb.save(bio)
        return bio.getvalue(), "darya_satya_empty.xlsx"

    file_id = audit_row["file_id"]
    settings = get_governance_settings(conn)
    where_sql, params, date_col, canon = _build_delivery_where(file_id, filters, settings)
    rows = conn.execute(
        f"SELECT * FROM fact_delivery WHERE {where_sql} ORDER BY source_sheet, source_row",
        params,
    ).fetchall()

    ws_meta.append(["Report", "MV DARYA SATYA - Yellow Peas Filtered Export"])
    ws_meta.append(["Source Workbook", audit_row["filename"]])
    ws_meta.append(["Import Version", f"v{audit_row['version_no']}"])
    ws_meta.append(["Import Timestamp", audit_row["upload_time"]])
    ws_meta.append(["Canonical Source", canon])
    ws_meta.append(["Date Resolution Mode", filters.date_mode or settings.date_mode])
    ws_meta.append(["Net Weight Unit Status", "Confirmed MT" if settings.net_weight_unit_confirmed else "Unconfirmed Numeric Header"])
    ws_meta.append(["Applied Filters", json.dumps({k: v for k, v in filters.model_dump().items() if v})])
    ws_meta.append(["Exported Row Count", len(rows)])
    ws_meta.append(["Total Bags (Filtered)", sum(int(r["bag_count"] or 0) for r in rows)])
    ws_meta.append(["Total Net Weight (Filtered)", round(sum(float(r["net_weight"] or 0.0) for r in rows), 3)])

    ws_data = wb.create_sheet("Filtered_Deliveries")
    ws_data.append([
        "Source Sheet", "Excel Row", "S.NO.", "Effective Date", "Raw Date", "Merged Date",
        "Date Status", "Warehouse", "Truck No (Canonical)", "Truck No (Raw)",
        "Party Name (Canonical)", "No. of Bags", "Net Weight", "Unit", "Validation Status",
        "Entry Source", "Approval Status",
    ])
    for r in rows:
        ws_data.append([
            r["source_sheet"], r["source_row"], r["serial_no"], r[date_col] or "UNDATED",
            r["raw_date"] or "", r["merged_cell_date"] or "", r["date_status"],
            r["warehouse_id"], r["truck_canonical"], r["truck_no_raw"],
            r["party_canonical"], r["bag_count"], r["net_weight"], r["net_weight_unit"],
            r["validation_status"], r["entry_source"], r["approval_status"],
        ])

    ws_arr = wb.create_sheet("Arrival_Reconciliation")
    ws_arr.append(["Source Sheet", "Row", "Period", "Warehouse", "Godown (MT)", "Surveyor (MT)", "Linked Delivery (MT)", "BL Qty (MT)", "Godown - Surveyor", "Godown - Linked", "Entry Source"])
    for a in conn.execute("SELECT * FROM fact_arrival WHERE file_id = ? AND is_voided = 0 AND approval_status = 'APPROVED' ORDER BY source_row", (file_id,)).fetchall():
        ws_arr.append([
            a["source_sheet"], a["source_row"], a["period_raw"], a["warehouse_id"],
            a["godown_qty"], a["surveyor_qty"], a["linked_delivery_qty"], a["bl_qty"],
            a["godown_vs_surveyor"], a["godown_vs_linked"], a["entry_source"],
        ])

    bio = io.BytesIO()
    wb.save(bio)
    return bio.getvalue(), f"mv_darya_satya_report_v{audit_row['version_no']}.xlsx"
