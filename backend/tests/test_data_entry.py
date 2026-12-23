from __future__ import annotations

import hashlib
import importlib
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

WORKBOOK_PATH = (
    Path(__file__).resolve().parent.parent.parent
    / "NEW SRS & OLD SRS ARRIVAL STATEMENT - MV DARYA SATYA.xlsx"
)


def _sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    data_dir = tmp_path / "data"
    db_path = data_dir / "test_data_entry.db"
    monkeypatch.setenv("DARYA_DATA_DIR", str(data_dir))
    monkeypatch.setenv("DARYA_DB_PATH", str(db_path))
    monkeypatch.setenv("DARYA_DEFAULT_WORKBOOK", str(WORKBOOK_PATH))

    from app import analytics, data_entry, db, excel_etl, main, sales_dispatch

    importlib.reload(db)
    importlib.reload(excel_etl)
    importlib.reload(analytics)
    importlib.reload(sales_dispatch)
    importlib.reload(data_entry)
    importlib.reload(main)

    with TestClient(main.app) as c:
        yield c


def test_arrival_create_override_and_revert_preserves_excel(client: TestClient):
    hash_before = _sha256(WORKBOOK_PATH)

    ov0 = client.get("/api/dashboard/overview").json()
    assert ov0["arrival_reconciliation"]["total_godown_mt"] == pytest.approx(27107.28, abs=0.01)

    # 1. Create a manual arrival entry as Administrator (immediate publish)
    r_add = client.post(
        "/api/arrivals/entries",
        json={
            "warehouse_id": "NEW SRS 3",
            "period_raw": "18-12-2026",
            "godown_qty": 500.0,
            "surveyor_qty": 495.0,
            "bl_qty": 500.0,
            "notes": "Second discharge batch",
            "actor": "Administrator",
            "actor_role": "Administrator",
        },
    )
    assert r_add.status_code == 200
    arr_id = r_add.json()["arrival_id"]
    assert r_add.json()["approval_status"] == "APPROVED"

    ov1 = client.get("/api/dashboard/overview").json()
    assert ov1["arrival_reconciliation"]["total_godown_mt"] == pytest.approx(27607.28, abs=0.01)
    assert ov1["arrival_reconciliation"]["bl_qty_mt"] == pytest.approx(27471.00, abs=0.01)

    # 2. Void manual arrival -> returns back to baseline
    r_del = client.delete(f"/api/arrivals/entries/{arr_id}?actor=Administrator&actor_role=Administrator")
    assert r_del.status_code == 200

    # 3. Override existing Excel arrival row and verify revert restores exact Excel values
    excel_arr = next(
        a for a in ov0["arrival_reconciliation"]["rows"] if a["warehouse_id"] == "NEW SRS 3"
    )
    orig_gd = excel_arr["godown_qty"]
    r_edit = client.put(
        f"/api/arrivals/entries/{excel_arr['arrival_id']}",
        json={
            "warehouse_id": "NEW SRS 3",
            "period_raw": excel_arr["period_raw"],
            "godown_qty": orig_gd + 10.0,
            "surveyor_qty": excel_arr["surveyor_qty"],
            "bl_qty": excel_arr["bl_qty"],
            "notes": "Temporary weighbridge check",
            "actor": "Administrator",
            "actor_role": "Administrator",
        },
    )
    assert r_edit.status_code == 200
    assert r_edit.json()["entry_source"] == "DASHBOARD_OVERRIDE"
    ov2 = client.get("/api/dashboard/overview").json()
    assert ov2["arrival_reconciliation"]["total_godown_mt"] == pytest.approx(27117.28, abs=0.01)

    # Revert back to Excel baseline
    r_rev = client.delete(
        f"/api/arrivals/entries/{excel_arr['arrival_id']}?actor=Administrator&actor_role=Administrator"
    )
    assert r_rev.status_code == 200
    assert r_rev.json()["status"] == "REVERTED_TO_EXCEL"
    ov3 = client.get("/api/dashboard/overview").json()
    assert ov3["arrival_reconciliation"]["total_godown_mt"] == pytest.approx(27107.28, abs=0.01)
    assert _sha256(WORKBOOK_PATH) == hash_before


def test_stock_entry_rbac_draft_approval_and_closing_math(client: TestClient):
    # Operations cannot submit financial rates/values
    r_ops_bad = client.post(
        "/api/stock/entries",
        json={
            "stock_company": "SRS",
            "movement_type": "INWARD",
            "movement_date": "2025-11-20",
            "particulars": "Test Ops Entry",
            "qty": 100.0,
            "rate": 35000.0,
            "actor": "Operations",
            "actor_role": "Operations",
        },
    )
    assert r_ops_bad.status_code == 400

    # Operations submits qty-only Draft -> held in PENDING_APPROVAL without moving KPIs
    r_ops_draft = client.post(
        "/api/stock/entries",
        json={
            "stock_company": "SRS",
            "movement_type": "INWARD",
            "movement_date": "2025-11-20",
            "voucher_no": "MAN-OPS-01",
            "particulars": "Yard Inward Lot",
            "qty": 200.0,
            "actor": "Operations",
            "actor_role": "Operations",
        },
    )
    assert r_ops_draft.status_code == 200
    assert r_ops_draft.json()["approval_status"] == "PENDING_APPROVAL"
    draft_id = r_ops_draft.json()["movement_ids"][0]

    ov_pending = client.get("/api/dashboard/overview").json()
    assert ov_pending["pending_drafts_count"] == 1
    srs_before = next(r for r in ov_pending["stock_summary"]["registers"] if "SRS" in r["source_sheet"] and "Shadiram" not in r["source_sheet"])
    assert srs_before["recomputed_closing_qty"] == pytest.approx(4935.638, abs=0.001)

    # Operations cannot approve own draft
    r_ops_app = client.post(
        f"/api/data-entry/stock/{draft_id}/approve",
        json={"actor": "Operations", "actor_role": "Operations"},
    )
    assert r_ops_app.status_code == 400

    # Administrator approves -> live closing increases by 200 MT & baseline stays reconciled
    r_adm_app = client.post(
        f"/api/data-entry/stock/{draft_id}/approve",
        json={"actor": "Administrator", "actor_role": "Administrator"},
    )
    assert r_adm_app.status_code == 200
    ov_after = client.get("/api/dashboard/overview").json()
    srs_after = next(r for r in ov_after["stock_summary"]["registers"] if "SRS" in r["source_sheet"] and "Shadiram" not in r["source_sheet"])
    assert srs_after["recomputed_closing_qty"] == pytest.approx(5135.638, abs=0.001)
    assert srs_after["manual_inward_qty"] == pytest.approx(200.0, abs=0.001)
    assert srs_after["reconciled"] is True

    # Test Operations draft EDIT of an existing Excel row (pending_record_edit workflow)
    stk_list = client.get("/api/stock/movements?sheet=SRS%20stock%20summary&page=1&page_size=20").json()["rows"]
    excel_tx = next(s for s in stk_list if s["entry_source"] == "EXCEL_IMPORT" and s["row_role"] == "TRANSACTION")
    r_draft_edit = client.put(
        f"/api/stock/entries/{excel_tx['movement_id']}",
        json={
            "stock_company": "SRS",
            "movement_type": "INWARD" if (excel_tx["inward_qty"] or 0) > 0 else "OUTWARD",
            "movement_date": excel_tx["movement_date"] or "2025-08-01",
            "voucher_type": excel_tx["voucher_type"],
            "voucher_no": excel_tx["voucher_no"],
            "particulars": "CORRECTED BUYER NAME",
            "qty": float(excel_tx["inward_qty"] or excel_tx["outward_qty"] or 10.0),
            "actor": "Operations",
            "actor_role": "Operations",
        },
    )
    assert r_draft_edit.status_code == 200
    assert r_draft_edit.json()["mode"] == "DRAFT_EDIT"
    edit_id = r_draft_edit.json()["edit_id"]

    # Approve proposed edit -> marks row DASHBOARD_OVERRIDE
    r_edit_ok = client.post(
        f"/api/data-entry/edit/{edit_id}/approve",
        json={"actor": "Accounts / Stock", "actor_role": "Accounts / Stock"},
    )
    assert r_edit_ok.status_code == 200


def test_delivery_entry_syncs_sales_without_double_counting_and_issue_fix(client: TestClient):
    hash_before = _sha256(WORKBOOK_PATH)

    # 1. Record new delivery with optional Sales Company & Rate
    r_del = client.post(
        "/api/deliveries/entries",
        json={
            "delivery_date": "2025-11-18",
            "warehouse_id": "NEW SRS 3",
            "party_name": "Saravana Dhall Mill",
            "truck_no": "TN 67 BZ 4812",
            "bag_count": 600,
            "net_weight": 30.0,
            "sales_company": "SRS",
            "rate": 35400.0,
            "notes": "Manual truck dispatch",
            "actor": "Accounts / Stock",
            "actor_role": "Accounts / Stock",
        },
    )
    assert r_del.status_code == 200
    assert r_del.json()["approval_status"] == "APPROVED"
    assert r_del.json()["linked_review_id"] is not None

    # Verify single count in BOTH canonical modes (828 -> 829 WH, 827 -> 828 Overall)
    kpis_wh = {k["key"]: k["value"] for k in client.get("/api/dashboard/overview?canonical_source=warehouse_tabs").json()["kpis"]}
    kpis_ov = {k["key"]: k["value"] for k in client.get("/api/dashboard/overview?canonical_source=overall").json()["kpis"]}
    assert kpis_wh["delivery_count"] == 829
    assert kpis_wh["total_delivery_net_weight"] == pytest.approx(27176.33, abs=0.01)
    assert kpis_ov["delivery_count"] == 828
    assert kpis_ov["total_delivery_net_weight"] == pytest.approx(27174.96, abs=0.01)

    # Verify Sales & Dispatch reflects the new approved sale (30 * 35400 = 1,062,000)
    sd = client.get("/api/sales-dispatch/overview").json()
    assert sd["summary"]["total_deliveries"] == 828
    assert sd["summary"]["approved_count"] == 1
    assert sd["summary"]["approved_value"] == pytest.approx(1062000.0, abs=0.01)

    # 2. Inline Issue Resolution: fix one date-typo issue and confirm open count decreases & dated coverage increases
    ov_before = client.get("/api/dashboard/overview?date_mode=approved_merge").json()
    open_issues = ov_before["data_quality"]["issues"]
    date_issue = next(i for i in open_issues if i["category"] == "INVALID_DATE")
    r_fix = client.post(
        f"/api/issues/{date_issue['issue_id']}/resolve",
        json={
            "corrected_date": "2025-10-22",
            "apply_cross_sheet": True,
            "notes": "Fixed typo year 20225 -> 2025",
            "actor": "Administrator",
            "actor_role": "Administrator",
        },
    )
    assert r_fix.status_code == 200
    assert r_fix.json()["updated_records"] >= 1

    ov_after = client.get("/api/dashboard/overview?date_mode=approved_merge").json()
    assert ov_after["data_quality"]["total_issues"] == len(open_issues) - 1
    assert ov_after["data_quality"]["resolved_count"] == 1
    assert ov_after["date_coverage"]["dated_rows"] > ov_before["date_coverage"]["dated_rows"]
    assert _sha256(WORKBOOK_PATH) == hash_before


def test_manual_entries_carry_forward_across_new_excel_upload(client: TestClient):
    # Add 1 manual arrival and 1 manual stock entry to active baseline v1
    client.post(
        "/api/arrivals/entries",
        json={
            "warehouse_id": "NEW SRS 1A",
            "period_raw": "20-12-2026",
            "godown_qty": 125.0,
            "surveyor_qty": 125.0,
            "actor": "Administrator",
            "actor_role": "Administrator",
        },
    )
    client.post(
        "/api/stock/entries",
        json={
            "stock_company": "Shadiram",
            "movement_type": "INWARD",
            "movement_date": "2025-11-25",
            "voucher_no": "CARRY-TEST-1",
            "particulars": "Carry Forward Lot",
            "qty": 75.0,
            "total_value": 2625000.0,
            "actor": "Administrator",
            "actor_role": "Administrator",
        },
    )

    # Inspect + Validate uploading a new workbook version (v2)
    wb_bytes = WORKBOOK_PATH.read_bytes()
    insp = client.post(
        "/api/imports/inspect",
        files={"file": ("next_month_statement.xlsx", wb_bytes, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
    )
    assert insp.status_code == 200
    staging_id = insp.json()["staging_id"]

    val = client.post(
        "/api/imports/validate",
        json={"staging_id": staging_id, "canonical_source": "warehouse_tabs", "date_mode": "approved_merge"},
    )
    assert val.status_code == 200
    cf_preview = val.json()["carry_forward_preview"]
    assert cf_preview["has_previous"] is True
    assert cf_preview["carry_arrivals"] == 1
    assert cf_preview["carry_stock"] == 1

    # Commit v2 -> verifies both manual entries carried forward automatically!
    comm = client.post(
        "/api/imports/commit",
        json={
            "staging_id": staging_id,
            "canonical_source": "warehouse_tabs",
            "date_mode": "approved_merge",
            "uploader": "Administrator",
            "notes": "Upload v2 with carry-forward",
        },
    )
    assert comm.status_code == 200
    assert comm.json()["version_no"] == 2
    assert comm.json()["carry_forward"]["carried_arrivals"] == 1
    assert comm.json()["carry_forward"]["carried_stock"] == 1

    ov_v2 = client.get("/api/dashboard/overview?date_mode=approved_merge").json()
    assert ov_v2["import_meta"]["version_no"] == 2
    assert ov_v2["arrival_reconciliation"]["total_godown_mt"] == pytest.approx(27232.28, abs=0.01)
    shad_v2 = next(r for r in ov_v2["stock_summary"]["registers"] if "Shadiram" in r["source_sheet"])
    assert shad_v2["recomputed_closing_qty"] == pytest.approx(6521.723, abs=0.001)


def test_stock_product_name_purchase_summary_and_rate_computation(client: TestClient):
    hash_before = _sha256(WORKBOOK_PATH)

    ov0 = client.get("/api/dashboard/overview?date_mode=approved_merge").json()
    summary0 = ov0["stock_summary"]
    assert "Yellow Peas" in summary0["product_options"]
    assert "Peas Dhall" in summary0["product_options"]

    # Purchase summary must cover BOTH SRS and Shadiram companies
    all_p0 = summary0["all_purchases"]
    companies0 = {p["company_short"] for p in all_p0}
    assert "SRS" in companies0
    assert "Shadiram" in companies0
    assert len(all_p0) >= 8

    # Create a new stock purchase entry with explicit product_name and bill rate
    create_res = client.post(
        "/api/stock/entries",
        json={
            "stock_company": "Shadiram",
            "movement_type": "INWARD",
            "movement_date": "2025-12-01",
            "product_name": "Canadian Yellow Peas",
            "warehouse_id": "NEW SRS 3",
            "voucher_no": "CYP-901",
            "particulars": "AgriDirect Global Ltd",
            "qty": 50.0,
            "total_value": 1750000.0,
            "notes": "Bulk Lot 9",
            "actor": "Administrator",
            "actor_role": "Administrator",
        },
    )
    assert create_res.status_code == 200

    # Filter stock movements by product_name and verify rate_per_mt + metadata
    filt = client.get("/api/stock/movements?product_name=Canadian+Yellow+Peas").json()
    assert filt["total"] == 1
    row = filt["rows"][0]
    assert row["product_name"] == "Canadian Yellow Peas"
    assert row["voucher_no"] == "CYP-901"
    assert row["warehouse_id"] == "New SRS - 3"
    assert row["rate_per_mt"] == pytest.approx(35000.0, abs=0.01)

    # Check overview refreshes product_options and includes new purchase in all_purchases
    ov1 = client.get("/api/dashboard/overview?date_mode=approved_merge").json()
    assert "Canadian Yellow Peas" in ov1["stock_summary"]["product_options"]
    added_purchase = next(
        (p for p in ov1["stock_summary"]["all_purchases"] if p["voucher_no"] == "CYP-901"),
        None,
    )
    assert added_purchase is not None
    assert added_purchase["company_short"] == "Shadiram"
    assert added_purchase["product_name"] == "Canadian Yellow Peas"
    assert added_purchase["rate_per_mt"] == pytest.approx(35000.0, abs=0.01)

    assert _sha256(WORKBOOK_PATH) == hash_before


def test_stock_movements_warehouse_filter_summary_and_edit(client: TestClient):
    hash_before = _sha256(WORKBOOK_PATH)

    # All stock movements expose warehouse_summary buckets (matched from Sales & Dispatch + saved)
    all_mov = client.get("/api/stock/movements?page_size=5").json()
    buckets = {b["warehouse"]: b for b in all_mov["warehouse_summary"]}
    assert buckets["New SRS - 3"]["count"] > 0
    assert buckets["New SRS - 1A"]["count"] > 0

    # Verify monthly_series matches combined total and respects company filter (SRS vs Shadiram)
    jul_all = next(m for m in all_mov["monthly_series"] if m["month"] == "2025-07")
    assert jul_all["inward_qty"] == pytest.approx(27236.50, abs=0.01)
    assert jul_all["outward_qty"] == pytest.approx(5381.747, abs=0.01)

    shad_mov = client.get("/api/stock/movements?sheet=Shadiram+stock+summary&page_size=5").json()
    jul_shad = next(m for m in shad_mov["monthly_series"] if m["month"] == "2025-07")
    assert jul_shad["inward_qty"] == pytest.approx(15265.50, abs=0.01)
    assert jul_shad["outward_qty"] == pytest.approx(3967.907, abs=0.01)

    srs_mov = client.get("/api/stock/movements?sheet=SRS+stock+summary&page_size=5").json()
    jul_srs = next(m for m in srs_mov["monthly_series"] if m["month"] == "2025-07")
    assert jul_srs["inward_qty"] == pytest.approx(11971.00, abs=0.01)
    assert jul_srs["outward_qty"] == pytest.approx(1413.84, abs=0.01)

    # Filter specifically by New SRS - 3
    wh3 = client.get("/api/stock/movements?warehouse=New+SRS+-+3&page_size=5").json()
    assert wh3["total"] == buckets["New SRS - 3"]["count"]
    assert wh3["summary"]["total_count"] == wh3["total"]
    assert wh3["summary"]["outward_qty"] > 0
    first = wh3["rows"][0]
    assert "New SRS - 3" in (first["effective_warehouse"] or "")
    mov_id = first["movement_id"]
    qty_orig = first["outward_qty"] or first["inward_qty"]

    # Edit that row to assign Old SRS - 1A directly and verify saved override takes priority
    upd = client.put(
        f"/api/stock/entries/{mov_id}",
        json={
            "stock_company": "Shadiram" if "Shadiram" in first["source_sheet"] else "SRS",
            "movement_type": "INWARD" if (first["inward_qty"] or 0) > 0 else "OUTWARD",
            "movement_date": first["movement_date"] or "2025-07-08",
            "product_name": first.get("product_name") or "Yellow Peas",
            "voucher_type": first["voucher_type"],
            "voucher_no": first["voucher_no"],
            "particulars": first["particulars"] or "Test Party",
            "warehouse_id": "OLD SRS 1A",
            "qty": float(qty_orig),
            "total_value": float(first["outward_value"] or first["inward_value"] or 0.0),
            "actor": "Administrator",
            "actor_role": "Administrator",
        },
    )
    assert upd.status_code == 200

    old1 = client.get("/api/stock/movements?warehouse=Old+SRS+-+1A&page_size=10").json()
    edited_row = next((r for r in old1["rows"] if r["movement_id"] == mov_id), None)
    assert edited_row is not None
    assert edited_row["effective_warehouse"] == "Old SRS - 1A"
    assert edited_row["warehouse_source"] == "saved"

    # Opening Balance is a reference on company cards, not a party/transaction in movements list
    op_check = client.get("/api/stock/movements?search=Opening+Balance").json()
    assert op_check["total"] == 0
    assert all_mov["total"] == 2153

    assert _sha256(WORKBOOK_PATH) == hash_before
