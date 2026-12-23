from __future__ import annotations

import datetime as dt
import json
import re
import sqlite3
import uuid
from collections import defaultdict
from typing import Any, Optional

from .analytics import resolve_active_file
from .models import (
    ApproveAllocationRequest,
    BulkApproveSuggestionsRequest,
    EditAllocationRequest,
    RejectAllocationRequest,
)

WH_TAB_TO_DISPLAY = {
    "New SRS -3": "New SRS - 3",
    "NEW SRS 3": "New SRS - 3",
    "New SRS -1A": "New SRS - 1A",
    "NEW SRS 1A": "New SRS - 1A",
    "Old SRS -1A": "Old SRS - 1A",
    "OLD SRS 1A": "Old SRS - 1A",
}

STOCK_SHEET_TO_COMPANY = {
    "SRS stock summary": "SRS",
    "Shadiram stock summary": "Shadiram",
}


def _norm_party_key(s: Optional[str]) -> set[str]:
    txt = re.sub(r"[^A-Z0-9\s]", " ", (s or "").upper())
    txt = re.sub(r"\b([A-Z])\s+([A-Z])\b", r"\1\2", txt)
    stop = {
        "PVT", "PRIVATE", "LTD", "LIMITED", "CO", "TRADERS", "DHALL", "DALL",
        "MILL", "MILLS", "INDUSTRIES", "COMPANY", "TUTY", "EXIM",
    }
    tokens = [t for t in txt.split() if len(t) >= 2 and t not in stop]
    if not tokens:
        tokens = [t for t in txt.split() if len(t) >= 2]
    return set(tokens)


def _parties_match(ov_party: Optional[str], stock_particulars: Optional[str]) -> bool:
    a = re.sub(r"[^A-Z0-9]", "", (ov_party or "").upper())
    b = re.sub(r"[^A-Z0-9]", "", (stock_particulars or "").upper())
    if not a or not b:
        return False
    if a == b or a in b or b in a:
        return True
    ta = _norm_party_key(ov_party)
    tb = _norm_party_key(stock_particulars)
    if not ta or not tb:
        return False
    return ta == tb or ta.issubset(tb) or tb.issubset(ta)


def _format_candidate(row: sqlite3.Row, matched_wh: Optional[str], reason: str) -> dict[str, Any]:
    qty = float(row["outward_qty"] or 0.0)
    val = float(row["outward_value"]) if row["outward_value"] is not None else None
    rate = round(val / qty, 4) if (val is not None and val > 0 and qty > 0) else None
    return {
        "stock_movement_id": row["movement_id"],
        "stock_company": STOCK_SHEET_TO_COMPANY.get(row["source_sheet"], row["source_sheet"]),
        "source_sheet": row["source_sheet"],
        "source_row": row["source_row"],
        "movement_date": row["movement_date"],
        "particulars": row["particulars"],
        "voucher_type": row["voucher_type"],
        "voucher_no": row["voucher_no"],
        "outward_qty": round(qty, 3),
        "outward_value": round(val, 2) if val is not None else None,
        "rate": rate,
        "suggested_warehouse": matched_wh,
        "candidate_note": reason,
    }


def _build_match_indices(conn: sqlite3.Connection, file_id: str) -> tuple[dict[tuple[Any, ...], list[str]], dict[str, list[sqlite3.Row]]]:
    wh_rows = conn.execute(
        """
        SELECT * FROM fact_delivery
        WHERE file_id = ? AND is_canonical_wh = 1 AND validation_status != 'REJECTED'
          AND is_voided = 0 AND approval_status = 'APPROVED'
        ORDER BY source_row
        """,
        (file_id,),
    ).fetchall()

    stk_rows = conn.execute(
        """
        SELECT * FROM fact_stock_movement
        WHERE file_id = ? AND section_type = 'STOCK_REGISTER' AND row_role = 'TRANSACTION'
          AND outward_qty > 0 AND is_voided = 0 AND approval_status = 'APPROVED'
        ORDER BY source_row
        """,
        (file_id,),
    ).fetchall()

    wh_by_sig: dict[tuple[Any, ...], list[str]] = defaultdict(list)
    for r in wh_rows:
        sig = (
            r["effective_date_merged"] or "",
            r["truck_canonical"],
            r["party_canonical"],
            r["bag_count"],
            round(float(r["net_weight"] or 0.0), 3),
        )
        wh_disp = WH_TAB_TO_DISPLAY.get(r["source_sheet"]) or WH_TAB_TO_DISPLAY.get(r["warehouse_id"])
        if wh_disp and wh_disp not in wh_by_sig[sig]:
            wh_by_sig[sig].append(wh_disp)

    stk_by_date: dict[str, list[sqlite3.Row]] = defaultdict(list)
    for s in stk_rows:
        stk_by_date[s["movement_date"] or ""].append(s)
    return wh_by_sig, stk_by_date


def _match_single_overall_row(
    r: sqlite3.Row,
    file_id: str,
    wh_by_sig: dict[tuple[Any, ...], list[str]],
    stk_by_date: dict[str, list[sqlite3.Row]],
    review_id: Optional[str] = None,
) -> tuple[tuple[Any, ...], list[tuple[Any, ...]]]:
    rid = review_id or str(uuid.uuid4())
    overall_id = r["delivery_id"]
    src_row = int(r["source_row"])
    sno = r["serial_no"]
    match_date = r["effective_date_merged"] or r["merged_cell_date"] or r["raw_date"] or ""
    net_wt = round(float(r["net_weight"] or 0.0), 4)

    sig = (
        r["effective_date_merged"] or "",
        r["truck_canonical"],
        r["party_canonical"],
        r["bag_count"],
        round(net_wt, 3),
    )
    wh_matches = wh_by_sig.get(sig, [])
    native_wh = WH_TAB_TO_DISPLAY.get(r["warehouse_id"]) if r["warehouse_id"] in WH_TAB_TO_DISPLAY else None
    matched_wh = wh_matches[0] if len(wh_matches) == 1 else native_wh

    # 1. Invalid or missing date
    if not match_date or not re.match(r"^202[4-9]-\d{2}-\d{2}$", str(match_date)):
        reason_txt = (
            f"Date is invalid ('{r['raw_date'] or r['merged_cell_date']}')"
            if (r["raw_date"] or r["merged_cell_date"])
            else "Date is missing or invalid in Excel"
        )
        return (
            (
                rid, file_id, overall_id, src_row, sno,
                "PENDING_REVIEW", "INVALID_OR_MISSING_DATE",
                f"{reason_txt}. Sent to manual review without guessing date.",
                matched_wh, json.dumps([]), 0.0, None, None, None, None,
            ),
            [],
        )

    date_pool = stk_by_date.get(match_date, [])
    party_cands = [s for s in date_pool if _parties_match(r["party_canonical"], s["particulars"])]
    exact_cands = [s for s in party_cands if abs(float(s["outward_qty"] or 0.0) - net_wt) <= 0.005]

    # 2. Single exact match
    if len(exact_cands) == 1:
        c = exact_cands[0]
        company = STOCK_SHEET_TO_COMPANY.get(c["source_sheet"])
        out_q = float(c["outward_qty"] or 0.0)
        out_v = float(c["outward_value"]) if c["outward_value"] is not None else None
        rate = round(out_v / out_q, 4) if (out_v is not None and out_v > 0 and out_q > 0) else None

        if rate is not None and matched_wh and company:
            line_val = round(net_wt * rate, 2)
            cand_list = [_format_candidate(c, matched_wh, "Exact match on date, customer & net weight")]
            return (
                (
                    rid, file_id, overall_id, src_row, sno,
                    "SUGGESTED", "SINGLE_CLEAR_MATCH",
                    f"Matched {company} voucher {c['voucher_no']} ({c['movement_date']}) and warehouse {matched_wh}.",
                    matched_wh, json.dumps(cand_list), net_wt, line_val, None, None, None,
                ),
                [(
                    str(uuid.uuid4()), rid, file_id, overall_id, 1,
                    company, matched_wh, net_wt, rate, line_val,
                    c["movement_id"], c["voucher_no"], c["voucher_type"], "AUTO_SUGGESTED",
                )],
            )
        cand_list = [_format_candidate(c, matched_wh, "Matched voucher but outward value/rate or warehouse missing")]
        return (
            (
                rid, file_id, overall_id, src_row, sno,
                "PENDING_REVIEW", "MISSING_RATE" if rate is None else "NO_MATCH",
                f"Matched voucher {c['voucher_no']} ({company}), but outward value/rate or warehouse is missing.",
                matched_wh, json.dumps(cand_list), 0.0, None, None, None, None,
            ),
            [],
        )

    # 3. Multiple exact matches on same date + party + weight
    if len(exact_cands) > 1:
        cand_list = [
            _format_candidate(c, matched_wh, "Exact quantity & customer match (multiple vouchers found)")
            for c in exact_cands[:12]
        ]
        return (
            (
                rid, file_id, overall_id, src_row, sno,
                "PENDING_REVIEW", "MULTIPLE_MATCHES",
                f"Found {len(exact_cands)} matching stock vouchers on {match_date} for {net_wt:.2f} MT. Please choose the right voucher.",
                matched_wh, json.dumps(cand_list), 0.0, None, None, None, None,
            ),
            [],
        )

    # 4. Zero exact 1-to-1 matches -> check unique 2-voucher split pair on same date & party
    valued_party_cands = [
        s for s in party_cands
        if s["outward_value"] is not None and float(s["outward_value"] or 0.0) > 0 and float(s["outward_qty"] or 0.0) > 0
    ]
    pairs: list[tuple[sqlite3.Row, sqlite3.Row]] = []
    for i in range(len(valued_party_cands)):
        for j in range(i + 1, len(valued_party_cands)):
            s_sum = float(valued_party_cands[i]["outward_qty"]) + float(valued_party_cands[j]["outward_qty"])
            if abs(s_sum - net_wt) <= 0.005:
                pairs.append((valued_party_cands[i], valued_party_cands[j]))

    if len(pairs) == 1 and matched_wh:
        a, b = pairs[0]
        lines = []
        total_val = 0.0
        for item in (a, b):
            comp = STOCK_SHEET_TO_COMPANY.get(item["source_sheet"])
            oq = float(item["outward_qty"])
            ov = float(item["outward_value"])
            rt = round(ov / oq, 4)
            lv = round(oq * rt, 2)
            total_val += lv
            lines.append((comp, oq, rt, lv, item))
        total_val = round(total_val, 2)
        cand_list = [
            _format_candidate(a, matched_wh, "Split match line 1"),
            _format_candidate(b, matched_wh, "Split match line 2"),
        ]
        allocs = [
            (
                str(uuid.uuid4()), rid, file_id, overall_id, idx,
                comp, matched_wh, round(oq, 4), rt, lv,
                item["movement_id"], item["voucher_no"], item["voucher_type"], "AUTO_SUGGESTED",
            )
            for idx, (comp, oq, rt, lv, item) in enumerate(lines, start=1)
        ]
        return (
            (
                rid, file_id, overall_id, src_row, sno,
                "SUGGESTED", "SPLIT_PAIR_MATCH",
                f"Matched 2 stock vouchers ({a['voucher_no']} + {b['voucher_no']}) summing to {net_wt:.2f} MT at {matched_wh}.",
                matched_wh, json.dumps(cand_list), net_wt, total_val, None, None, None,
            ),
            allocs,
        )

    if len(pairs) > 1:
        flat_cands: list[dict[str, Any]] = []
        seen_ids: set[str] = set()
        for a, b in pairs:
            for item in (a, b):
                if item["movement_id"] not in seen_ids:
                    seen_ids.add(item["movement_id"])
                    flat_cands.append(_format_candidate(item, matched_wh, "Part of ambiguous split match"))
        return (
            (
                rid, file_id, overall_id, src_row, sno,
                "PENDING_REVIEW", "MULTIPLE_MATCHES",
                f"Found {len(pairs)} possible split-voucher combinations on {match_date}. Sent to manual review.",
                matched_wh, json.dumps(flat_cands[:12]), 0.0, None, None, None, None,
            ),
            [],
        )

    # 5. Zero matches
    helpful_cands: list[dict[str, Any]] = []
    for s in party_cands[:6]:
        helpful_cands.append(_format_candidate(s, matched_wh, "Same date & customer (different qty or Stock Journal)"))
    if not helpful_cands:
        for s in date_pool[:6]:
            if "KOLKATA" in (r["party_canonical"] or "") and "KOLKATA" in (s["particulars"] or "").upper():
                helpful_cands.append(_format_candidate(s, matched_wh, "Same-day Kolkata Stock Journal (no rate/value)"))
    reason_code = "MISSING_RATE" if any(
        s["voucher_type"] == "Stock Journal" and s["outward_value"] is None for s in party_cands
    ) else "NO_MATCH"
    explanation = (
        f"No 1-to-1 valued Sales voucher found on {match_date} for {net_wt:.2f} MT."
        + (f" Warehouse detected: {matched_wh}." if matched_wh else " Warehouse unclear.")
    )
    return (
        (
            rid, file_id, overall_id, src_row, sno,
            "PENDING_REVIEW", reason_code,
            explanation,
            matched_wh, json.dumps(helpful_cands), 0.0, None, None, None, None,
        ),
        [],
    )


def _compute_sales_dispatch_matches(conn: sqlite3.Connection, file_id: str) -> None:
    ov_rows = conn.execute(
        """
        SELECT * FROM fact_delivery
        WHERE file_id = ? AND is_canonical_overall = 1 AND validation_status != 'REJECTED'
          AND is_voided = 0 AND approval_status = 'APPROVED'
        ORDER BY source_row
        """,
        (file_id,),
    ).fetchall()

    wh_by_sig, stk_by_date = _build_match_indices(conn, file_id)

    reviews_to_insert: list[tuple[Any, ...]] = []
    allocs_to_insert: list[tuple[Any, ...]] = []

    for r in ov_rows:
        rev_row, alloc_rows = _match_single_overall_row(r, file_id, wh_by_sig, stk_by_date)
        reviews_to_insert.append(rev_row)
        allocs_to_insert.extend(alloc_rows)

    conn.executemany(
        """
        INSERT INTO sales_dispatch_review (
            review_id, file_id, overall_delivery_id, overall_source_row, serial_no,
            match_status, match_reason, match_explanation, matched_warehouse,
            candidate_matches_json, total_allocated_qty, total_value,
            reviewed_by, reviewed_at, review_notes
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        reviews_to_insert,
    )
    conn.executemany(
        """
        INSERT INTO sales_dispatch_allocation (
            allocation_id, review_id, file_id, overall_delivery_id, line_no,
            stock_company, warehouse_name, allocated_qty, rate, line_value,
            stock_movement_id, voucher_no, voucher_type, source_mode
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        allocs_to_insert,
    )


def sync_delivery_to_sales_dispatch(
    conn: sqlite3.Connection,
    delivery_id: str,
    sales_company: Optional[str] = None,
    rate: Optional[float] = None,
    approve_now: bool = False,
    actor: str = "Administrator",
    notes: Optional[str] = None,
) -> Optional[str]:
    """Create or synchronize a sales_dispatch_review entry when a delivery is added, edited, or fixed."""
    deliv = conn.execute("SELECT * FROM fact_delivery WHERE delivery_id = ?", (delivery_id,)).fetchone()
    if not deliv or int(deliv["is_canonical_overall"] or 0) != 1:
        return None
    fid = deliv["file_id"]
    if int(deliv["is_voided"] or 0) == 1 or deliv["approval_status"] != "APPROVED":
        return None

    ensure_sales_dispatch_initialized(conn, fid)

    existing = conn.execute(
        "SELECT * FROM sales_dispatch_review WHERE file_id = ? AND overall_delivery_id = ?",
        (fid, delivery_id),
    ).fetchone()

    wh_disp = WH_TAB_TO_DISPLAY.get(deliv["warehouse_id"]) or "New SRS - 3"
    net_wt = round(float(deliv["net_weight"] or 0.0), 4)
    now_iso = dt.datetime.now(dt.timezone.utc).isoformat()

    if existing and existing["match_status"] == "APPROVED" and not sales_company:
        return existing["review_id"]

    if sales_company and rate is not None and wh_disp:
        rid = existing["review_id"] if existing else str(uuid.uuid4())
        line_val = round(net_wt * float(rate), 2)
        next_status = "APPROVED" if approve_now else "SUGGESTED"
        explanation = f"Delivery entered with {sales_company} allocation at Rs. {float(rate):,.2f}/MT ({wh_disp})."
        if existing:
            conn.execute("DELETE FROM sales_dispatch_allocation WHERE review_id = ?", (rid,))
            conn.execute(
                """
                UPDATE sales_dispatch_review
                SET overall_source_row = ?, serial_no = ?, match_status = ?, match_reason = ?,
                    match_explanation = ?, matched_warehouse = ?, total_allocated_qty = ?,
                    total_value = ?, reviewed_by = ?, reviewed_at = ?, review_notes = COALESCE(?, review_notes)
                WHERE review_id = ?
                """,
                (
                    deliv["source_row"], deliv["serial_no"], next_status,
                    "MANUAL_ENTRY_ALLOCATED" if approve_now else "SINGLE_CLEAR_MATCH",
                    explanation, wh_disp, net_wt, line_val,
                    actor if approve_now else None, now_iso if approve_now else None, notes, rid,
                ),
            )
        else:
            conn.execute(
                """
                INSERT INTO sales_dispatch_review (
                    review_id, file_id, overall_delivery_id, overall_source_row, serial_no,
                    match_status, match_reason, match_explanation, matched_warehouse,
                    candidate_matches_json, total_allocated_qty, total_value,
                    reviewed_by, reviewed_at, review_notes
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, ?, ?, ?, ?)
                """,
                (
                    rid, fid, delivery_id, deliv["source_row"], deliv["serial_no"],
                    next_status, "MANUAL_ENTRY_ALLOCATED" if approve_now else "SINGLE_CLEAR_MATCH",
                    explanation, wh_disp, net_wt, line_val,
                    actor if approve_now else None, now_iso if approve_now else None, notes,
                ),
            )
        conn.execute(
            """
            INSERT INTO sales_dispatch_allocation (
                allocation_id, review_id, file_id, overall_delivery_id, line_no,
                stock_company, warehouse_name, allocated_qty, rate, line_value,
                stock_movement_id, voucher_no, voucher_type, source_mode
            ) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?, NULL, NULL, 'Manual Delivery Link', 'MANUAL')
            """,
            (str(uuid.uuid4()), rid, fid, delivery_id, sales_company, wh_disp, net_wt, round(float(rate), 4), line_val),
        )
        conn.execute("UPDATE fact_delivery SET linked_review_id = ? WHERE delivery_id = ?", (rid, delivery_id))
        return rid

    # Auto-match against current approved stock outward pool
    wh_by_sig, stk_by_date = _build_match_indices(conn, fid)
    rid = existing["review_id"] if existing else str(uuid.uuid4())
    rev_tuple, alloc_tuples = _match_single_overall_row(deliv, fid, wh_by_sig, stk_by_date, review_id=rid)
    if existing:
        conn.execute("DELETE FROM sales_dispatch_allocation WHERE review_id = ?", (rid,))
        conn.execute(
            """
            UPDATE sales_dispatch_review
            SET overall_source_row = ?, serial_no = ?, match_status = ?, match_reason = ?,
                match_explanation = ?, matched_warehouse = ?, candidate_matches_json = ?,
                total_allocated_qty = ?, total_value = ?
            WHERE review_id = ?
            """,
            (
                rev_tuple[3], rev_tuple[4], rev_tuple[5], rev_tuple[6],
                rev_tuple[7], rev_tuple[8], rev_tuple[9], rev_tuple[10], rev_tuple[11], rid,
            ),
        )
    else:
        conn.execute(
            """
            INSERT INTO sales_dispatch_review (
                review_id, file_id, overall_delivery_id, overall_source_row, serial_no,
                match_status, match_reason, match_explanation, matched_warehouse,
                candidate_matches_json, total_allocated_qty, total_value,
                reviewed_by, reviewed_at, review_notes
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            rev_tuple,
        )
    if alloc_tuples:
        conn.executemany(
            """
            INSERT INTO sales_dispatch_allocation (
                allocation_id, review_id, file_id, overall_delivery_id, line_no,
                stock_company, warehouse_name, allocated_qty, rate, line_value,
                stock_movement_id, voucher_no, voucher_type, source_mode
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            alloc_tuples,
        )
    conn.execute("UPDATE fact_delivery SET linked_review_id = ? WHERE delivery_id = ?", (rid, delivery_id))
    return rid


def rematch_pending_sales_dispatch(conn: sqlite3.Connection, file_id: str) -> int:
    """Re-match PENDING_REVIEW rows after stock outward vouchers or delivery dates are updated."""
    ensure_sales_dispatch_initialized(conn, file_id)
    pending_rows = conn.execute(
        """
        SELECT r.review_id, d.*
        FROM sales_dispatch_review r
        JOIN fact_delivery d ON r.overall_delivery_id = d.delivery_id
        WHERE r.file_id = ?
          AND r.match_status = 'PENDING_REVIEW'
          AND r.match_reason != 'MANUAL_EDIT'
          AND d.is_voided = 0 AND d.approval_status = 'APPROVED'
        """,
        (file_id,),
    ).fetchall()
    if not pending_rows:
        return 0

    wh_by_sig, stk_by_date = _build_match_indices(conn, file_id)
    newly_matched = 0
    for pr in pending_rows:
        rid = pr["review_id"]
        rev_tuple, alloc_tuples = _match_single_overall_row(pr, file_id, wh_by_sig, stk_by_date, review_id=rid)
        conn.execute("DELETE FROM sales_dispatch_allocation WHERE review_id = ?", (rid,))
        conn.execute(
            """
            UPDATE sales_dispatch_review
            SET match_status = ?, match_reason = ?, match_explanation = ?,
                matched_warehouse = ?, candidate_matches_json = ?,
                total_allocated_qty = ?, total_value = ?
            WHERE review_id = ?
            """,
            (
                rev_tuple[5], rev_tuple[6], rev_tuple[7],
                rev_tuple[8], rev_tuple[9], rev_tuple[10], rev_tuple[11], rid,
            ),
        )
        if alloc_tuples:
            conn.executemany(
                """
                INSERT INTO sales_dispatch_allocation (
                    allocation_id, review_id, file_id, overall_delivery_id, line_no,
                    stock_company, warehouse_name, allocated_qty, rate, line_value,
                    stock_movement_id, voucher_no, voucher_type, source_mode
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                alloc_tuples,
            )
            newly_matched += 1
    return newly_matched


def ensure_sales_dispatch_initialized(conn: sqlite3.Connection, file_id: str) -> None:
    cnt = conn.execute(
        "SELECT COUNT(*) AS c FROM sales_dispatch_review WHERE file_id = ?",
        (file_id,),
    ).fetchone()["c"]
    if cnt == 0:
        _compute_sales_dispatch_matches(conn, file_id)


def _fetch_review_with_delivery(conn: sqlite3.Connection, review_id: str) -> Optional[sqlite3.Row]:
    return conn.execute(
        """
        SELECT r.*, d.party_canonical, d.truck_canonical, d.raw_date, d.merged_cell_date,
               d.effective_date_merged, d.bag_count, d.net_weight
        FROM sales_dispatch_review r
        JOIN fact_delivery d ON r.overall_delivery_id = d.delivery_id
        WHERE r.review_id = ?
        """,
        (review_id,),
    ).fetchone()


def approve_review(conn: sqlite3.Connection, review_id: str, req: ApproveAllocationRequest) -> dict[str, Any]:
    rev = _fetch_review_with_delivery(conn, review_id)
    if not rev:
        raise ValueError("Allocation record not found.")

    lines = conn.execute(
        "SELECT * FROM sales_dispatch_allocation WHERE review_id = ? ORDER BY line_no",
        (review_id,),
    ).fetchall()
    if not lines:
        raise ValueError("Cannot approve a delivery with no allocation lines. Use Edit to assign company, warehouse, and rate.")

    for ln in lines:
        if not ln["stock_company"] or not ln["warehouse_name"] or ln["rate"] is None:
            raise ValueError("Every allocation line must have a Stock Company, Warehouse, Quantity, and Rate before approval.")

    now_iso = dt.datetime.now(dt.timezone.utc).isoformat()
    total_qty = round(sum(float(ln["allocated_qty"]) for ln in lines), 4)
    total_val = round(sum(float(ln["line_value"] or 0.0) for ln in lines), 2)

    conn.execute(
        """
        UPDATE sales_dispatch_review
        SET match_status = 'APPROVED',
            total_allocated_qty = ?,
            total_value = ?,
            reviewed_by = ?,
            reviewed_at = ?,
            review_notes = COALESCE(?, review_notes)
        WHERE review_id = ?
        """,
        (total_qty, total_val, req.actor, now_iso, req.notes, review_id),
    )
    conn.execute(
        """
        INSERT INTO audit_log (log_id, file_id, event_time, actor, action, details_json)
        VALUES (?, ?, ?, ?, 'SALES_DISPATCH_APPROVED', ?)
        """,
        (
            str(uuid.uuid4()),
            rev["file_id"],
            now_iso,
            req.actor,
            json.dumps({"review_id": review_id, "serial_no": rev["serial_no"], "total_qty": total_qty, "total_value": total_val}),
        ),
    )
    return {"status": "APPROVED", "review_id": review_id, "total_allocated_qty": total_qty, "total_value": total_val}


def edit_review(conn: sqlite3.Connection, review_id: str, req: EditAllocationRequest) -> dict[str, Any]:
    rev = _fetch_review_with_delivery(conn, review_id)
    if not rev:
        raise ValueError("Allocation record not found.")

    delivery_qty = round(float(rev["net_weight"] or 0.0), 4)
    sum_qty = round(sum(float(ln.allocated_qty) for ln in req.lines), 4)
    if abs(sum_qty - delivery_qty) > 0.01:
        raise ValueError(
            f"Allocated quantities sum to {sum_qty:.3f} MT, which does not match delivery total {delivery_qty:.3f} MT."
        )

    if req.approve_now and any(ln.rate is None for ln in req.lines):
        raise ValueError("All lines must have a numeric Rate before approving. Save as Pending or provide a Rate.")

    now_iso = dt.datetime.now(dt.timezone.utc).isoformat()
    conn.execute("DELETE FROM sales_dispatch_allocation WHERE review_id = ?", (review_id,))

    total_val = 0.0
    all_have_rates = True
    new_allocs: list[tuple[Any, ...]] = []
    for idx, ln in enumerate(req.lines, start=1):
        lv: Optional[float] = None
        if ln.rate is not None:
            lv = round(float(ln.allocated_qty) * float(ln.rate), 2)
            total_val += lv
        else:
            all_have_rates = False
        new_allocs.append((
            str(uuid.uuid4()),
            review_id,
            rev["file_id"],
            rev["overall_delivery_id"],
            idx,
            ln.stock_company,
            ln.warehouse_name,
            round(float(ln.allocated_qty), 4),
            round(float(ln.rate), 4) if ln.rate is not None else None,
            lv,
            ln.stock_movement_id,
            ln.voucher_no,
            ln.voucher_type or "Manual Allocation",
            "MANUAL",
        ))

    conn.executemany(
        """
        INSERT INTO sales_dispatch_allocation (
            allocation_id, review_id, file_id, overall_delivery_id, line_no,
            stock_company, warehouse_name, allocated_qty, rate, line_value,
            stock_movement_id, voucher_no, voucher_type, source_mode
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        new_allocs,
    )

    next_status = "APPROVED" if (req.approve_now and all_have_rates) else "PENDING_REVIEW"
    final_total_val = round(total_val, 2) if all_have_rates else None
    wh_summary = " / ".join(dict.fromkeys(ln.warehouse_name for ln in req.lines))
    comp_summary = " / ".join(dict.fromkeys(ln.stock_company for ln in req.lines))

    conn.execute(
        """
        UPDATE sales_dispatch_review
        SET match_status = ?,
            match_reason = 'MANUAL_EDIT',
            match_explanation = ?,
            matched_warehouse = ?,
            total_allocated_qty = ?,
            total_value = ?,
            reviewed_by = ?,
            reviewed_at = ?,
            review_notes = ?
        WHERE review_id = ?
        """,
        (
            next_status,
            f"Manually allocated across {len(req.lines)} line(s): {comp_summary} ({wh_summary}).",
            req.lines[0].warehouse_name if len({ln.warehouse_name for ln in req.lines}) == 1 else "Multiple",
            sum_qty,
            final_total_val,
            req.actor,
            now_iso,
            req.notes,
            review_id,
        ),
    )
    conn.execute(
        """
        INSERT INTO audit_log (log_id, file_id, event_time, actor, action, details_json)
        VALUES (?, ?, ?, ?, 'SALES_DISPATCH_EDITED', ?)
        """,
        (
            str(uuid.uuid4()),
            rev["file_id"],
            now_iso,
            req.actor,
            json.dumps({
                "review_id": review_id,
                "serial_no": rev["serial_no"],
                "status": next_status,
                "lines": len(req.lines),
                "total_value": final_total_val,
            }),
        ),
    )
    return {
        "status": next_status,
        "review_id": review_id,
        "total_allocated_qty": sum_qty,
        "total_value": final_total_val,
    }


def reject_review(conn: sqlite3.Connection, review_id: str, req: RejectAllocationRequest) -> dict[str, Any]:
    rev = _fetch_review_with_delivery(conn, review_id)
    if not rev:
        raise ValueError("Allocation record not found.")

    now_iso = dt.datetime.now(dt.timezone.utc).isoformat()
    conn.execute(
        """
        UPDATE sales_dispatch_review
        SET match_status = 'REJECTED',
            match_reason = 'USER_REJECTED',
            reviewed_by = ?,
            reviewed_at = ?,
            review_notes = ?
        WHERE review_id = ?
        """,
        (req.actor, now_iso, req.notes, review_id),
    )
    conn.execute(
        """
        INSERT INTO audit_log (log_id, file_id, event_time, actor, action, details_json)
        VALUES (?, ?, ?, ?, 'SALES_DISPATCH_REJECTED', ?)
        """,
        (
            str(uuid.uuid4()),
            rev["file_id"],
            now_iso,
            req.actor,
            json.dumps({"review_id": review_id, "serial_no": rev["serial_no"], "notes": req.notes}),
        ),
    )
    return {"status": "REJECTED", "review_id": review_id}


def bulk_approve_suggestions(conn: sqlite3.Connection, req: BulkApproveSuggestionsRequest) -> dict[str, Any]:
    audit_row = resolve_active_file(conn, req.file_id)
    if not audit_row:
        raise ValueError("No active workbook import found.")
    fid = audit_row["file_id"]
    ensure_sales_dispatch_initialized(conn, fid)

    if req.review_ids:
        placeholders = ",".join("?" for _ in req.review_ids)
        targets = conn.execute(
            f"""
            SELECT review_id FROM sales_dispatch_review
            WHERE file_id = ? AND match_status = 'SUGGESTED' AND review_id IN ({placeholders})
            """,
            [fid, *req.review_ids],
        ).fetchall()
    else:
        targets = conn.execute(
            "SELECT review_id FROM sales_dispatch_review WHERE file_id = ? AND match_status = 'SUGGESTED'",
            (fid,),
        ).fetchall()

    now_iso = dt.datetime.now(dt.timezone.utc).isoformat()
    approved_count = 0
    for t in targets:
        rid = t["review_id"]
        lines = conn.execute(
            "SELECT * FROM sales_dispatch_allocation WHERE review_id = ?",
            (rid,),
        ).fetchall()
        if lines and all(ln["stock_company"] and ln["warehouse_name"] and ln["rate"] is not None for ln in lines):
            t_qty = round(sum(float(ln["allocated_qty"]) for ln in lines), 4)
            t_val = round(sum(float(ln["line_value"] or 0.0) for ln in lines), 2)
            conn.execute(
                """
                UPDATE sales_dispatch_review
                SET match_status = 'APPROVED',
                    total_allocated_qty = ?,
                    total_value = ?,
                    reviewed_by = ?,
                    reviewed_at = ?,
                    review_notes = COALESCE(review_notes, 'Batch-approved suggested match')
                WHERE review_id = ?
                """,
                (t_qty, t_val, req.actor, now_iso, rid),
            )
            approved_count += 1

    conn.execute(
        """
        INSERT INTO audit_log (log_id, file_id, event_time, actor, action, details_json)
        VALUES (?, ?, ?, ?, 'SALES_DISPATCH_BULK_APPROVED', ?)
        """,
        (str(uuid.uuid4()), fid, now_iso, req.actor, json.dumps({"approved_count": approved_count})),
    )
    return {"approved_count": approved_count}


def get_sales_dispatch_overview(
    conn: sqlite3.Connection,
    file_id: Optional[str] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    company: Optional[str] = None,
    warehouse: Optional[str] = None,
    status: Optional[str] = None,
    pending_reason: Optional[str] = None,
    search: Optional[str] = None,
    page: int = 1,
    page_size: int = 30,
) -> dict[str, Any]:
    audit_row = resolve_active_file(conn, file_id)
    if not audit_row:
        return {"empty": True}
    fid = audit_row["file_id"]
    ensure_sales_dispatch_initialized(conn, fid)

    # Fetch all Overall reviews + allocations for this import
    rev_rows = conn.execute(
        """
        SELECT r.*, d.party_canonical, d.truck_canonical, d.raw_date, d.merged_cell_date,
               d.effective_date_merged, d.date_status, d.bag_count, d.net_weight, d.source_sheet
        FROM sales_dispatch_review r
        JOIN fact_delivery d ON r.overall_delivery_id = d.delivery_id
        WHERE r.file_id = ? AND d.is_voided = 0 AND d.approval_status = 'APPROVED'
        ORDER BY r.overall_source_row
        """,
        (fid,),
    ).fetchall()

    alloc_rows = conn.execute(
        """
        SELECT * FROM sales_dispatch_allocation
        WHERE file_id = ?
        ORDER BY review_id, line_no
        """,
        (fid,),
    ).fetchall()

    alloc_by_review: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for a in alloc_rows:
        alloc_by_review[a["review_id"]].append(dict(a))

    enriched: list[dict[str, Any]] = []
    for r in rev_rows:
        lines = alloc_by_review.get(r["review_id"], [])
        companies = list(dict.fromkeys(ln["stock_company"] for ln in lines if ln["stock_company"]))
        warehouses = list(dict.fromkeys(ln["warehouse_name"] for ln in lines if ln["warehouse_name"]))
        if not warehouses and r["matched_warehouse"]:
            warehouses = [r["matched_warehouse"]]

        raw_d = r["merged_cell_date"] or r["raw_date"]
        is_valid_date = bool(raw_d and str(raw_d).startswith("2025-"))
        display_date = raw_d if is_valid_date else None

        enriched.append({
            "review_id": r["review_id"],
            "overall_delivery_id": r["overall_delivery_id"],
            "overall_source_row": r["overall_source_row"],
            "serial_no": r["serial_no"],
            "customer_name": r["party_canonical"],
            "date": display_date,
            "raw_date_display": raw_d or "Blank",
            "date_valid": is_valid_date,
            "truck_no": r["truck_canonical"],
            "bag_count": r["bag_count"],
            "total_quantity": round(float(r["net_weight"] or 0.0), 3),
            "match_status": r["match_status"],
            "match_reason": r["match_reason"],
            "match_explanation": r["match_explanation"],
            "matched_warehouse": r["matched_warehouse"],
            "companies": companies,
            "company_display": " / ".join(companies) if companies else "Pending",
            "warehouses": warehouses,
            "warehouse_display": " / ".join(warehouses) if warehouses else "Pending",
            "is_split": len(lines) > 1,
            "total_allocated_qty": round(float(r["total_allocated_qty"] or 0.0), 3),
            "total_value": round(float(r["total_value"]), 2) if r["total_value"] is not None else None,
            "allocations": lines,
            "candidates": json.loads(r["candidate_matches_json"]),
            "reviewed_by": r["reviewed_by"],
            "reviewed_at": r["reviewed_at"],
            "review_notes": r["review_notes"],
        })

    # Apply filters cleanly
    def _matches_filters(item: dict[str, Any], ignore_status: bool = False) -> bool:
        if date_from and (not item["date"] or item["date"] < date_from):
            return False
        if date_to and (not item["date"] or item["date"] > date_to):
            return False
        if company:
            if company == "UNASSIGNED":
                if item["companies"]:
                    return False
            elif company not in item["companies"]:
                return False
        if warehouse:
            if warehouse == "UNASSIGNED":
                if item["warehouses"]:
                    return False
            elif warehouse not in item["warehouses"]:
                return False
        if not ignore_status and status and item["match_status"] != status:
            return False
        if pending_reason and item["match_reason"] != pending_reason:
            return False
        if search:
            q = search.strip().lower()
            vnos = " ".join(str(ln.get("voucher_no") or "") for ln in item["allocations"]).lower()
            hay = f"{item['serial_no']} {item['customer_name']} {item['truck_no']} {item['company_display']} {item['warehouse_display']} {vnos}".lower()
            if q not in hay:
                return False
        return True

    filtered = [x for x in enriched if _matches_filters(x)]
    # Pending queue: all PENDING_REVIEW or REJECTED matching date/company/warehouse/search/pending_reason
    pending_all = [
        x for x in enriched
        if x["match_status"] in ("PENDING_REVIEW", "REJECTED") and _matches_filters(x, ignore_status=True)
    ]

    # Global summary cards (based on active date/company/warehouse/search filters, independent of status tab)
    base_filtered = [x for x in enriched if _matches_filters(x, ignore_status=True)]
    summary = {
        "total_deliveries": len(base_filtered),
        "total_quantity": round(sum(x["total_quantity"] for x in base_filtered), 3),
        "suggested_count": sum(1 for x in base_filtered if x["match_status"] == "SUGGESTED"),
        "suggested_qty": round(sum(x["total_quantity"] for x in base_filtered if x["match_status"] == "SUGGESTED"), 3),
        "suggested_value": round(sum(float(x["total_value"] or 0.0) for x in base_filtered if x["match_status"] == "SUGGESTED"), 2),
        "approved_count": sum(1 for x in base_filtered if x["match_status"] == "APPROVED"),
        "approved_qty": round(sum(x["total_quantity"] for x in base_filtered if x["match_status"] == "APPROVED"), 3),
        "approved_value": round(sum(float(x["total_value"] or 0.0) for x in base_filtered if x["match_status"] == "APPROVED"), 2),
        "pending_count": sum(1 for x in base_filtered if x["match_status"] in ("PENDING_REVIEW", "REJECTED")),
        "pending_qty": round(sum(x["total_quantity"] for x in base_filtered if x["match_status"] in ("PENDING_REVIEW", "REJECTED")), 3),
        "rejected_count": sum(1 for x in base_filtered if x["match_status"] == "REJECTED"),
        "split_deliveries_count": sum(1 for x in base_filtered if x["is_split"]),
    }

    # Section B: Company-wise Stock Details (from SRS & Shadiram stock summary + allocation totals)
    company_details: list[dict[str, Any]] = []
    for sheet_name, comp_name in [("SRS stock summary", "SRS"), ("Shadiram stock summary", "Shadiram")]:
        reg_rows = conn.execute(
            """
            SELECT * FROM fact_stock_movement
            WHERE file_id = ? AND source_sheet = ? AND section_type = 'STOCK_REGISTER'
              AND is_voided = 0 AND approval_status = 'APPROVED'
            ORDER BY source_row
            """,
            (fid, sheet_name),
        ).fetchall()
        opening = next((r for r in reg_rows if r["row_role"] == "OPENING_BALANCE"), None)
        txs = [r for r in reg_rows if r["row_role"] == "TRANSACTION"]
        footer = next((r for r in reg_rows if r["row_role"] == "SUBTOTAL_FOOTER"), None)

        manual_delta = sum(
            float(t["inward_qty"] or 0.0) - float(t["outward_qty"] or 0.0)
            for t in txs
            if t["entry_source"] != "EXCEL_IMPORT"
        )
        open_qty = float(opening["inward_qty"] or 0.0) if opening else 0.0
        total_in = sum(float(t["inward_qty"] or 0.0) for t in txs)
        total_out = sum(float(t["outward_qty"] or 0.0) for t in txs)
        live_closing = round(open_qty + total_in - total_out, 3)
        closing_qty_val = (
            round(float(footer["closing_qty"] or 0.0) + manual_delta, 3)
            if footer and all(t["entry_source"] != "DASHBOARD_OVERRIDE" for t in txs)
            else live_closing
        )

        # Optional date filter on stock outward transactions
        tx_filtered = [
            t for t in txs
            if (not date_from or (t["movement_date"] or "") >= date_from)
            and (not date_to or (t["movement_date"] or "") <= date_to)
        ]

        out_qty = sum(float(t["outward_qty"] or 0.0) for t in tx_filtered)
        out_val = sum(float(t["outward_value"] or 0.0) for t in tx_filtered)
        valued_out_qty = sum(float(t["outward_qty"] or 0.0) for t in tx_filtered if t["outward_value"] is not None)
        avg_rate = round(out_val / valued_out_qty, 2) if valued_out_qty > 0 else None

        # Allocations from Sales & Dispatch workspace for this company
        comp_alloc_approved_qty = 0.0
        comp_alloc_approved_val = 0.0
        comp_alloc_suggested_qty = 0.0
        comp_alloc_suggested_val = 0.0
        comp_delivery_ids: set[str] = set()
        for item in base_filtered:
            for ln in item["allocations"]:
                if ln["stock_company"] == comp_name:
                    comp_delivery_ids.add(item["review_id"])
                    if item["match_status"] == "APPROVED":
                        comp_alloc_approved_qty += float(ln["allocated_qty"] or 0.0)
                        comp_alloc_approved_val += float(ln["line_value"] or 0.0)
                    elif item["match_status"] == "SUGGESTED":
                        comp_alloc_suggested_qty += float(ln["allocated_qty"] or 0.0)
                        comp_alloc_suggested_val += float(ln["line_value"] or 0.0)

        company_details.append({
            "company": comp_name,
            "source_sheet": sheet_name,
            "opening_qty": round(float(opening["inward_qty"] or 0.0), 3) if opening else 0.0,
            "inward_qty": round(sum(float(t["inward_qty"] or 0.0) for t in tx_filtered), 3),
            "outward_qty": round(out_qty, 3),
            "outward_value": round(out_val, 2),
            "closing_qty": closing_qty_val,
            "avg_outward_rate": avg_rate,
            "sales_vouchers": sum(1 for t in tx_filtered if t["voucher_type"] == "Sales"),
            "stock_journal_out_qty": round(
                sum(float(t["outward_qty"] or 0.0) for t in tx_filtered if t["voucher_type"] == "Stock Journal"), 3
            ),
            "allocated_delivery_count": len(comp_delivery_ids),
            "approved_allocated_qty": round(comp_alloc_approved_qty, 3),
            "approved_allocated_value": round(comp_alloc_approved_val, 2),
            "suggested_allocated_qty": round(comp_alloc_suggested_qty, 3),
            "suggested_allocated_value": round(comp_alloc_suggested_val, 2),
        })

    # Section C: Warehouse Dispatch Details (all 3 warehouses separately)
    wh_sheet_names = [
        ("New SRS -3", "New SRS - 3"),
        ("New SRS -1A", "New SRS - 1A"),
        ("Old SRS -1A", "Old SRS - 1A"),
    ]
    warehouse_dispatch: list[dict[str, Any]] = []
    for raw_tab, wh_disp in wh_sheet_names:
        # Native warehouse tab metrics (filtered by date/search if given)
        tab_clauses = [
            "file_id = ?", "source_sheet = ?", "validation_status != 'REJECTED'",
            "is_voided = 0", "approval_status = 'APPROVED'",
        ]
        tab_params: list[Any] = [fid, raw_tab]
        if date_from:
            tab_clauses.append("(effective_date_merged >= ?)")
            tab_params.append(date_from)
        if date_to:
            tab_clauses.append("(effective_date_merged <= ?)")
            tab_params.append(date_to)
        if search:
            tab_clauses.append("(party_canonical LIKE ? OR truck_canonical LIKE ?)")
            like = f"%{search.strip()}%"
            tab_params.extend([like, like])

        tab_rows = conn.execute(
            f"SELECT * FROM fact_delivery WHERE {' AND '.join(tab_clauses)} ORDER BY source_row",
            tab_params,
        ).fetchall()

        cust_map: dict[str, dict[str, Any]] = {}
        for tr in tab_rows:
            p = tr["party_canonical"] or "Unknown"
            c = cust_map.setdefault(p, {"customer": p, "deliveries": 0, "bags": 0, "quantity": 0.0})
            c["deliveries"] += 1
            c["bags"] += int(tr["bag_count"] or 0)
            c["quantity"] = round(c["quantity"] + float(tr["net_weight"] or 0.0), 3)

        # Allocations attributed to this warehouse
        wh_alloc_qty = 0.0
        wh_alloc_val = 0.0
        wh_approved_val = 0.0
        wh_approved_qty = 0.0
        wh_alloc_deliveries: set[str] = set()
        for item in base_filtered:
            for ln in item["allocations"]:
                if ln["warehouse_name"] == wh_disp:
                    wh_alloc_deliveries.add(item["review_id"])
                    wh_alloc_qty += float(ln["allocated_qty"] or 0.0)
                    wh_alloc_val += float(ln["line_value"] or 0.0)
                    if item["match_status"] == "APPROVED":
                        wh_approved_qty += float(ln["allocated_qty"] or 0.0)
                        wh_approved_val += float(ln["line_value"] or 0.0)

        warehouse_dispatch.append({
            "warehouse_name": wh_disp,
            "source_sheet": raw_tab,
            "tab_delivery_count": len(tab_rows),
            "tab_total_bags": sum(int(tr["bag_count"] or 0) for tr in tab_rows),
            "tab_total_quantity": round(sum(float(tr["net_weight"] or 0.0) for tr in tab_rows), 3),
            "allocated_deliveries": len(wh_alloc_deliveries),
            "allocated_quantity": round(wh_alloc_qty, 3),
            "allocated_value": round(wh_alloc_val, 2),
            "approved_quantity": round(wh_approved_qty, 3),
            "approved_value": round(wh_approved_val, 2),
            "customers": sorted(cust_map.values(), key=lambda x: x["quantity"], reverse=True),
        })

    # Pending breakdown
    pending_by_reason: dict[str, int] = defaultdict(int)
    for p in pending_all:
        pending_by_reason[p["match_reason"]] += 1

    # Paginate Allocation Workspace
    total_filtered = len(filtered)
    offset = max(0, (page - 1) * page_size)
    workspace_rows = filtered[offset : offset + page_size]

    return {
        "empty": False,
        "file_id": fid,
        "filename": audit_row["filename"],
        "summary": summary,
        "workspace": {
            "total": total_filtered,
            "page": page,
            "page_size": page_size,
            "rows": workspace_rows,
        },
        "company_stock_details": company_details,
        "warehouse_dispatch": warehouse_dispatch,
        "pending_allocations": {
            "total": len(pending_all),
            "by_reason": dict(pending_by_reason),
            "rows": pending_all,
        },
        "phase2_ready": {
            "approved_rows": summary["approved_count"],
            "total_overall_rows": len(enriched),
            "excel_write_enabled": False,
            "target_columns": ["Warehouse", "Sales in company", "Value"],
        },
    }
