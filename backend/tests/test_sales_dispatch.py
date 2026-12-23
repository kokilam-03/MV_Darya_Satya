from __future__ import annotations

import hashlib
import importlib
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

WORKBOOK_PATH = Path(__file__).resolve().parent.parent.parent / "NEW SRS & OLD SRS ARRIVAL STATEMENT - MV DARYA SATYA.xlsx"


def _sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    data_dir = tmp_path / "data"
    db_path = data_dir / "test_sales_dispatch.db"
    monkeypatch.setenv("DARYA_DATA_DIR", str(data_dir))
    monkeypatch.setenv("DARYA_DB_PATH", str(db_path))
    monkeypatch.setenv("DARYA_DEFAULT_WORKBOOK", str(WORKBOOK_PATH))

    from app import db, excel_etl, analytics, sales_dispatch, main

    importlib.reload(db)
    importlib.reload(excel_etl)
    importlib.reload(analytics)
    importlib.reload(sales_dispatch)
    importlib.reload(main)

    with TestClient(main.app) as c:
        yield c


def test_sales_dispatch_initial_matching_and_excel_untouched(client: TestClient):
    hash_before = _sha256(WORKBOOK_PATH)

    r = client.get("/api/sales-dispatch/overview?page=1&page_size=50")
    assert r.status_code == 200
    data = r.json()
    assert data["empty"] is False

    # All 827 Overall rows loaded
    assert data["summary"]["total_deliveries"] == 827
    assert data["summary"]["total_quantity"] == pytest.approx(27144.96, abs=0.05)

    # Clear matches suggested + pending items routed to manual review
    assert data["summary"]["suggested_count"] > 700
    assert data["summary"]["pending_count"] > 50
    assert data["summary"]["split_deliveries_count"] >= 4

    # Both companies and all 3 warehouses present
    companies = {c["company"]: c for c in data["company_stock_details"]}
    assert set(companies.keys()) == {"SRS", "Shadiram"}
    assert companies["SRS"]["outward_qty"] == pytest.approx(26399.78, abs=0.01)
    assert companies["Shadiram"]["outward_qty"] == pytest.approx(23394.717, abs=0.01)

    warehouses = {w["warehouse_name"]: w for w in data["warehouse_dispatch"]}
    assert set(warehouses.keys()) == {"New SRS - 3", "New SRS - 1A", "Old SRS - 1A"}
    assert warehouses["New SRS - 3"]["tab_delivery_count"] == 755
    assert warehouses["New SRS - 1A"]["tab_delivery_count"] == 71
    assert warehouses["Old SRS - 1A"]["tab_delivery_count"] == 2

    # Check S.NO. 1 exact calculation: Rate = Outward Value / Outward Qty
    sno1 = next(row for row in data["workspace"]["rows"] if row["serial_no"] == 1)
    assert sno1["match_status"] == "SUGGESTED"
    assert sno1["company_display"] == "SRS"
    assert sno1["warehouse_display"] == "New SRS - 3"
    assert sno1["allocations"][0]["rate"] == pytest.approx(35030.0, abs=0.01)
    assert sno1["total_value"] == pytest.approx(12.72 * 35030.0, abs=0.1)

    # Pending items include invalid date ('0205-09-01' and '22-10-20225') and multiple matches
    reasons = data["pending_allocations"]["by_reason"]
    assert reasons.get("INVALID_OR_MISSING_DATE", 0) == 18
    assert reasons.get("MULTIPLE_MATCHES", 0) > 0
    assert reasons.get("NO_MATCH", 0) > 0

    # Excel file untouched
    assert _sha256(WORKBOOK_PATH) == hash_before


def test_sales_dispatch_approve_edit_split_and_reject_workflow(client: TestClient):
    hash_before = _sha256(WORKBOOK_PATH)

    # 1. Approve S.NO. 1
    ov = client.get("/api/sales-dispatch/overview?page=1&page_size=20").json()
    sno1 = next(row for row in ov["workspace"]["rows"] if row["serial_no"] == 1)
    r_app = client.post(
        f"/api/sales-dispatch/{sno1['review_id']}/approve",
        json={"actor": "Tester", "notes": "Verified S.NO. 1"},
    )
    assert r_app.status_code == 200
    assert r_app.json()["status"] == "APPROVED"

    # 2. Reject S.NO. 2
    sno2 = next(row for row in ov["workspace"]["rows"] if row["serial_no"] == 2)
    r_rej = client.post(
        f"/api/sales-dispatch/{sno2['review_id']}/reject",
        json={"actor": "Tester", "notes": "Wrong voucher"},
    )
    assert r_rej.status_code == 200
    assert r_rej.json()["status"] == "REJECTED"

    # 3. Edit S.NO. 3 into a multi-warehouse split delivery (must equal delivery net_weight = 12.80 MT)
    sno3 = next(row for row in ov["workspace"]["rows"] if row["serial_no"] == 3)
    # Reject invalid sum first
    r_bad_sum = client.put(
        f"/api/sales-dispatch/{sno3['review_id']}/edit",
        json={
            "lines": [
                {"stock_company": "SRS", "warehouse_name": "New SRS - 3", "allocated_qty": 6.0, "rate": 27000.0},
                {"stock_company": "SRS", "warehouse_name": "New SRS - 1A", "allocated_qty": 4.0, "rate": 28000.0},
            ],
            "approve_now": True,
            "actor": "Tester",
        },
    )
    assert r_bad_sum.status_code == 400

    # Valid split summing to 12.80 MT: 8.80 * 27000 + 4.00 * 28000 = 237600 + 112000 = 349600
    r_split = client.put(
        f"/api/sales-dispatch/{sno3['review_id']}/edit",
        json={
            "lines": [
                {"stock_company": "SRS", "warehouse_name": "New SRS - 3", "allocated_qty": 8.80, "rate": 27000.0},
                {"stock_company": "SRS", "warehouse_name": "New SRS - 1A", "allocated_qty": 4.00, "rate": 28000.0},
            ],
            "approve_now": True,
            "actor": "Tester",
            "notes": "Split across 2 warehouses",
        },
    )
    assert r_split.status_code == 200
    assert r_split.json()["status"] == "APPROVED"
    assert r_split.json()["total_allocated_qty"] == pytest.approx(12.80, abs=0.001)
    assert r_split.json()["total_value"] == pytest.approx(349600.0, abs=0.01)

    # 4. Verify Phase 2 preview endpoint exposes approved columns cleanly without editing Excel
    p2 = client.get("/api/sales-dispatch/phase2-preview").json()
    assert p2["excel_write_enabled"] is False
    assert len(p2["approved_rows"]) == 2  # S.NO. 1 and S.NO. 3
    sno3_p2 = next(x for x in p2["approved_rows"] if x["serial_no"] == 3)
    assert sno3_p2["Warehouse"] == "New SRS - 3 / New SRS - 1A"
    assert sno3_p2["Sales in company"] == "SRS"
    assert sno3_p2["Value"] == pytest.approx(349600.0, abs=0.01)

    # Excel file untouched
    assert _sha256(WORKBOOK_PATH) == hash_before
