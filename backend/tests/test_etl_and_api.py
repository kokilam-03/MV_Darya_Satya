from __future__ import annotations

import io
import os
from pathlib import Path

import openpyxl
import pytest
from fastapi.testclient import TestClient


WORKBOOK_PATH = Path(__file__).resolve().parent.parent.parent / "NEW SRS & OLD SRS ARRIVAL STATEMENT - MV DARYA SATYA.xlsx"


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    data_dir = tmp_path / "data"
    db_path = data_dir / "test_darya.db"
    monkeypatch.setenv("DARYA_DATA_DIR", str(data_dir))
    monkeypatch.setenv("DARYA_DB_PATH", str(db_path))
    monkeypatch.setenv("DARYA_DEFAULT_WORKBOOK", str(WORKBOOK_PATH))

    # Reload modules so env overrides apply cleanly per test suite
    import importlib
    from app import db, excel_etl, analytics, main

    importlib.reload(db)
    importlib.reload(excel_etl)
    importlib.reload(analytics)
    importlib.reload(main)

    with TestClient(main.app) as c:
        yield c


def test_uat_baseline_loaded_and_recognizes_seven_sheets(client: TestClient):
    r = client.get("/api/dashboard/overview")
    assert r.status_code == 200
    data = r.json()
    assert data["empty"] is False
    sheets = data["import_meta"]["sheets_detected"]
    assert len(sheets) == 7
    assert set(sheets) == {
        "Sheet1",
        "Overall",
        "SRS stock summary",
        "Shadiram stock summary",
        "New SRS -1A",
        "New SRS -3",
        "Old SRS -1A",
    }


def test_uat_arrival_reproduces_sheet1_exact_values(client: TestClient):
    r = client.get("/api/dashboard/overview")
    assert r.status_code == 200
    arr = r.json()["arrival_reconciliation"]
    assert arr["total_godown_mt"] == pytest.approx(27107.28, abs=0.01)
    assert arr["total_surveyor_mt"] == pytest.approx(27060.10, abs=0.01)
    assert arr["bl_qty_mt"] == pytest.approx(26971.00, abs=0.01)
    assert arr["arrival_vs_surveyor_mt"] == pytest.approx(47.18, abs=0.01)
    assert arr["arrival_vs_bl_mt"] == pytest.approx(136.28, abs=0.01)
    assert arr["surveyor_vs_bl_mt"] == pytest.approx(89.10, abs=0.01)
    assert arr["total_linked_mt"] == pytest.approx(27146.33, abs=0.01)


def test_uat_no_double_counting_between_overall_and_warehouse_tabs(client: TestClient):
    # Warehouse tabs mode: 828 rows, 27,146.33 MT
    r_wh = client.get("/api/dashboard/overview?canonical_source=warehouse_tabs")
    assert r_wh.status_code == 200
    kpis_wh = {k["key"]: k for k in r_wh.json()["kpis"]}
    assert kpis_wh["delivery_count"]["value"] == 828
    assert kpis_wh["total_bags"]["value"] == 510989
    assert kpis_wh["total_delivery_net_weight"]["value"] == pytest.approx(27146.33, abs=0.01)

    # Overall sheet mode: 827 rows, 27,144.96 MT
    r_ov = client.get("/api/dashboard/overview?canonical_source=overall")
    assert r_ov.status_code == 200
    kpis_ov = {k["key"]: k for k in r_ov.json()["kpis"]}
    assert kpis_ov["delivery_count"]["value"] == 827
    assert kpis_ov["total_bags"]["value"] == 510962
    assert kpis_ov["total_delivery_net_weight"]["value"] == pytest.approx(27144.96, abs=0.01)


def test_uat_undated_records_not_silently_in_dated_trends(client: TestClient):
    # In strict_raw mode, blank merged sub-rows are excluded from dated trends
    r_strict = client.get("/api/dashboard/overview?canonical_source=warehouse_tabs&date_mode=strict_raw")
    d_strict = r_strict.json()
    cov = d_strict["date_coverage"]
    assert cov["undated_rows"] > 700
    dated_trend_sum = sum(m["delivery_count"] for m in d_strict["delivery_trends"]["monthly"])
    assert dated_trend_sum == cov["dated_rows"]
    assert dated_trend_sum < cov["total_filtered_rows"]

    # In approved_merge mode, vertically merged valid dates resolve (819 rows),
    # while the 9 rows under typo '22-10-20225' remain undated and excluded from trends!
    r_merged = client.get("/api/dashboard/overview?canonical_source=warehouse_tabs&date_mode=approved_merge")
    d_merged = r_merged.json()
    assert d_merged["date_coverage"]["undated_rows"] == 9
    assert d_merged["date_coverage"]["dated_rows"] == 819
    assert sum(m["delivery_count"] for m in d_merged["delivery_trends"]["monthly"]) == 819


def test_uat_stock_reconciliation_and_data_quality_flags(client: TestClient):
    r = client.get("/api/dashboard/overview")
    data = r.json()
    regs = {reg["source_sheet"]: reg for reg in data["stock_summary"]["registers"]}
    assert regs["SRS stock summary"]["reconciled"] is True
    assert regs["SRS stock summary"]["reported_closing_qty"] == pytest.approx(4935.638, abs=0.001)
    assert regs["Shadiram stock summary"]["reconciled"] is True
    assert regs["Shadiram stock summary"]["reported_closing_qty"] == pytest.approx(6446.723, abs=0.001)

    cats = set(data["data_quality"]["by_category"].keys())
    assert "UNIT_CONFLICT" in cats
    assert "CROSS_SHEET_MISMATCH" in cats
    assert "MERGED_DATE_CELL" in cats
    assert "WHITESPACE_VARIANT" in cats
    assert "DUPLICATE_CANDIDATE" in cats


def test_uat_failed_upload_preserves_last_approved_dataset(client: TestClient):
    before = client.get("/api/dashboard/overview").json()["import_meta"]["file_id"]

    # 1. Reject macro-enabled .xlsm extension
    bad_ext = client.post(
        "/api/imports/inspect",
        files={"file": ("macro_test.xlsm", b"dummy", "application/vnd.ms-excel.sheet.macroEnabled.12")},
    )
    assert bad_ext.status_code == 400

    # 2. Reject empty/no-data .xlsx on commit
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "EmptySheet"
    ws.append(["Hello", "World"])
    bio = io.BytesIO()
    wb.save(bio)

    insp = client.post(
        "/api/imports/inspect",
        files={"file": ("empty.xlsx", bio.getvalue(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
    )
    assert insp.status_code == 200
    staging_id = insp.json()["staging_id"]

    commit_fail = client.post(
        "/api/imports/commit",
        json={"staging_id": staging_id, "canonical_source": "warehouse_tabs", "date_mode": "strict_raw"},
    )
    assert commit_fail.status_code == 400

    after = client.get("/api/dashboard/overview").json()["import_meta"]["file_id"]
    assert after == before


def test_uat_filters_and_exports_respect_active_filters(client: TestClient):
    r_csv = client.get("/api/export/csv?warehouse=NEW%20SRS%201A")
    assert r_csv.status_code == 200
    lines = r_csv.text.strip().splitlines()
    # Metadata lines + header + 71 New SRS 1A rows
    data_lines = [ln for ln in lines if not ln.startswith("#")]
    assert len(data_lines) == 72

    r_xlsx = client.get("/api/export/xlsx?warehouse=OLD%20SRS%201A")
    assert r_xlsx.status_code == 200
    wb = openpyxl.load_workbook(io.BytesIO(r_xlsx.content))
    assert "Export_Metadata" in wb.sheetnames
    assert "Filtered_Deliveries" in wb.sheetnames
    ws_d = wb["Filtered_Deliveries"]
    assert ws_d.max_row == 3  # header + 2 Old SRS -1A rows

    # Month filter options remain complete while filtering monthly, weekly, daily & deliveries cleanly
    ov_jul = client.get("/api/dashboard/overview?date_mode=approved_merge&date_from=2025-07-01&date_to=2025-07-31").json()
    assert "2025-07" in ov_jul["filter_options"]["months"]
    assert "2025-09" in ov_jul["filter_options"]["months"]
    assert [m["month"] for m in ov_jul["delivery_trends"]["monthly"]] == ["2025-07"]
    assert all(d["date"].startswith("2025-07-") for d in ov_jul["delivery_trends"]["daily"])
    assert len(ov_jul["delivery_trends"]["weekly"]) <= 5

    deliv_jul = client.get("/api/deliveries?date_mode=approved_merge&date_from=2025-07-01&date_to=2025-07-31&page=1&page_size=50").json()
    assert deliv_jul["total"] == 57
