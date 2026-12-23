from __future__ import annotations

import json
import os
import sqlite3
from contextlib import contextmanager
from pathlib import Path
from typing import Iterator

from .models import GovernanceSettings

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = Path(os.environ.get("DARYA_DATA_DIR", str(BASE_DIR / "data")))
DB_PATH = Path(os.environ.get("DARYA_DB_PATH", str(DATA_DIR / "darya_satya.db")))
UPLOAD_DIR = DATA_DIR / "uploads"


def ensure_dirs() -> None:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)


_MIGRATED_DBS: set[str] = set()


def get_connection(db_path: Path | None = None) -> sqlite3.Connection:
    target = db_path or DB_PATH
    target.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(target), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    conn.execute("PRAGMA journal_mode = WAL;")
    key = str(target.resolve())
    if key not in _MIGRATED_DBS:
        has_tables = conn.execute(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'fact_arrival' LIMIT 1"
        ).fetchone()
        if has_tables:
            _migrate_existing_schema(conn)
            conn.commit()
            _MIGRATED_DBS.add(key)
    return conn


@contextmanager
def db_session(db_path: Path | None = None) -> Iterator[sqlite3.Connection]:
    conn = get_connection(db_path)
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS import_audit (
    file_id TEXT PRIMARY KEY,
    version_no INTEGER NOT NULL,
    filename TEXT NOT NULL,
    file_hash TEXT NOT NULL,
    upload_time TEXT NOT NULL,
    uploader TEXT NOT NULL,
    status TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 0,
    rows_read INTEGER NOT NULL DEFAULT 0,
    rows_accepted INTEGER NOT NULL DEFAULT 0,
    rows_flagged INTEGER NOT NULL DEFAULT 0,
    rows_rejected INTEGER NOT NULL DEFAULT 0,
    mapping_version TEXT NOT NULL,
    canonical_source TEXT NOT NULL,
    date_mode TEXT NOT NULL,
    net_weight_unit_confirmed INTEGER NOT NULL DEFAULT 0,
    sheets_detected_json TEXT NOT NULL,
    mapping_json TEXT NOT NULL,
    summary_json TEXT NOT NULL,
    notes TEXT
);

CREATE TABLE IF NOT EXISTS dim_warehouse (
    warehouse_id TEXT PRIMARY KEY,
    canonical_name TEXT NOT NULL,
    aliases_json TEXT NOT NULL,
    active_status INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS dim_party (
    party_id TEXT PRIMARY KEY,
    file_id TEXT NOT NULL,
    canonical_name TEXT NOT NULL,
    raw_aliases_json TEXT NOT NULL,
    active_status INTEGER NOT NULL DEFAULT 1,
    FOREIGN KEY(file_id) REFERENCES import_audit(file_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS dim_truck (
    truck_id TEXT PRIMARY KEY,
    file_id TEXT NOT NULL,
    canonical_plate TEXT NOT NULL,
    raw_aliases_json TEXT NOT NULL,
    active_status INTEGER NOT NULL DEFAULT 1,
    FOREIGN KEY(file_id) REFERENCES import_audit(file_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS dim_date (
    date_key TEXT PRIMARY KEY,
    day INTEGER NOT NULL,
    month INTEGER NOT NULL,
    month_label TEXT NOT NULL,
    quarter TEXT NOT NULL,
    year INTEGER NOT NULL,
    week_start TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS fact_arrival (
    arrival_id TEXT PRIMARY KEY,
    file_id TEXT NOT NULL,
    source_sheet TEXT NOT NULL,
    source_row INTEGER NOT NULL,
    period_raw TEXT,
    period_start TEXT,
    period_end TEXT,
    warehouse_id TEXT NOT NULL,
    warehouse_raw TEXT NOT NULL,
    godown_qty REAL,
    surveyor_qty REAL,
    linked_delivery_qty REAL,
    linked_formula TEXT,
    recomputed_linked_qty REAL,
    bl_qty REAL,
    bl_split_note TEXT,
    godown_vs_surveyor REAL,
    godown_vs_linked REAL,
    quantity_unit TEXT NOT NULL DEFAULT 'MT',
    validation_status TEXT NOT NULL,
    notes TEXT,
    entry_source TEXT NOT NULL DEFAULT 'EXCEL_IMPORT',
    approval_status TEXT NOT NULL DEFAULT 'APPROVED',
    is_voided INTEGER NOT NULL DEFAULT 0,
    raw_snapshot_json TEXT,
    carried_from_file_id TEXT,
    created_by TEXT,
    created_at TEXT,
    approved_by TEXT,
    approved_at TEXT,
    FOREIGN KEY(file_id) REFERENCES import_audit(file_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS fact_delivery (
    delivery_id TEXT PRIMARY KEY,
    file_id TEXT NOT NULL,
    source_sheet TEXT NOT NULL,
    source_row INTEGER NOT NULL,
    serial_no INTEGER,
    raw_date TEXT,
    merged_cell_date TEXT,
    effective_date_strict TEXT,
    effective_date_merged TEXT,
    date_status TEXT NOT NULL,
    truck_no_raw TEXT,
    truck_canonical TEXT,
    party_name_raw TEXT,
    party_canonical TEXT,
    warehouse_raw TEXT,
    warehouse_id TEXT NOT NULL,
    inferred_wh_crossref TEXT,
    bag_count INTEGER,
    net_weight REAL,
    net_weight_unit TEXT NOT NULL,
    sales_in_company TEXT,
    value_amount REAL,
    is_canonical_wh INTEGER NOT NULL DEFAULT 0,
    is_canonical_overall INTEGER NOT NULL DEFAULT 0,
    duplicate_sig_strict TEXT,
    duplicate_sig_merged TEXT,
    validation_status TEXT NOT NULL,
    validation_flags_json TEXT NOT NULL,
    entry_source TEXT NOT NULL DEFAULT 'EXCEL_IMPORT',
    approval_status TEXT NOT NULL DEFAULT 'APPROVED',
    is_voided INTEGER NOT NULL DEFAULT 0,
    raw_snapshot_json TEXT,
    carried_from_file_id TEXT,
    linked_review_id TEXT,
    notes TEXT,
    created_by TEXT,
    created_at TEXT,
    approved_by TEXT,
    approved_at TEXT,
    FOREIGN KEY(file_id) REFERENCES import_audit(file_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS fact_stock_movement (
    movement_id TEXT PRIMARY KEY,
    file_id TEXT NOT NULL,
    source_sheet TEXT NOT NULL,
    source_row INTEGER NOT NULL,
    section_type TEXT NOT NULL,
    company_name TEXT NOT NULL,
    movement_date TEXT,
    particulars_raw TEXT,
    particulars TEXT,
    voucher_type TEXT,
    voucher_no TEXT,
    row_role TEXT NOT NULL,
    inward_qty REAL,
    inward_value REAL,
    outward_qty REAL,
    outward_value REAL,
    closing_qty REAL,
    closing_value REAL,
    quantity_unit TEXT NOT NULL,
    value_currency TEXT NOT NULL DEFAULT 'INR',
    validation_status TEXT NOT NULL,
    validation_flags_json TEXT NOT NULL,
    product_name TEXT,
    warehouse_id TEXT,
    entry_source TEXT NOT NULL DEFAULT 'EXCEL_IMPORT',
    approval_status TEXT NOT NULL DEFAULT 'APPROVED',
    is_voided INTEGER NOT NULL DEFAULT 0,
    raw_snapshot_json TEXT,
    carried_from_file_id TEXT,
    notes TEXT,
    created_by TEXT,
    created_at TEXT,
    approved_by TEXT,
    approved_at TEXT,
    FOREIGN KEY(file_id) REFERENCES import_audit(file_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS sheet_footer_summary (
    footer_id TEXT PRIMARY KEY,
    file_id TEXT NOT NULL,
    source_sheet TEXT NOT NULL,
    source_row INTEGER NOT NULL,
    metric_label TEXT NOT NULL,
    raw_value TEXT NOT NULL,
    numeric_value REAL,
    reported_unit TEXT,
    expected_unit TEXT,
    is_unit_conflict INTEGER NOT NULL DEFAULT 0,
    note TEXT,
    FOREIGN KEY(file_id) REFERENCES import_audit(file_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS validation_issue (
    issue_id TEXT PRIMARY KEY,
    file_id TEXT NOT NULL,
    source_sheet TEXT NOT NULL,
    source_row INTEGER NOT NULL,
    severity TEXT NOT NULL,
    category TEXT NOT NULL,
    field_name TEXT NOT NULL,
    raw_value TEXT,
    message TEXT NOT NULL,
    affected_qty REAL DEFAULT 0,
    affected_bags INTEGER DEFAULT 0,
    rule_code TEXT NOT NULL,
    resolution_status TEXT NOT NULL DEFAULT 'OPEN',
    resolved_by TEXT,
    resolved_at TEXT,
    resolution_note TEXT,
    FOREIGN KEY(file_id) REFERENCES import_audit(file_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS pending_record_edit (
    edit_id TEXT PRIMARY KEY,
    file_id TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    target_id TEXT NOT NULL,
    action TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    original_snapshot_json TEXT,
    status TEXT NOT NULL DEFAULT 'PENDING_APPROVAL',
    submitted_by TEXT NOT NULL,
    submitted_role TEXT NOT NULL,
    submitted_at TEXT NOT NULL,
    reviewed_by TEXT,
    reviewed_at TEXT,
    notes TEXT,
    FOREIGN KEY(file_id) REFERENCES import_audit(file_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS app_settings (
    setting_key TEXT PRIMARY KEY,
    setting_value TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    updated_by TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_log (
    log_id TEXT PRIMARY KEY,
    file_id TEXT,
    event_time TEXT NOT NULL,
    actor TEXT NOT NULL,
    action TEXT NOT NULL,
    details_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sales_dispatch_review (
    review_id TEXT PRIMARY KEY,
    file_id TEXT NOT NULL,
    overall_delivery_id TEXT NOT NULL,
    overall_source_row INTEGER NOT NULL,
    serial_no INTEGER,
    match_status TEXT NOT NULL,
    match_reason TEXT NOT NULL,
    match_explanation TEXT NOT NULL,
    matched_warehouse TEXT,
    candidate_matches_json TEXT NOT NULL DEFAULT '[]',
    total_allocated_qty REAL NOT NULL DEFAULT 0,
    total_value REAL,
    reviewed_by TEXT,
    reviewed_at TEXT,
    review_notes TEXT,
    UNIQUE(file_id, overall_delivery_id),
    FOREIGN KEY(file_id) REFERENCES import_audit(file_id) ON DELETE CASCADE,
    FOREIGN KEY(overall_delivery_id) REFERENCES fact_delivery(delivery_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS sales_dispatch_allocation (
    allocation_id TEXT PRIMARY KEY,
    review_id TEXT NOT NULL,
    file_id TEXT NOT NULL,
    overall_delivery_id TEXT NOT NULL,
    line_no INTEGER NOT NULL,
    stock_company TEXT,
    warehouse_name TEXT,
    allocated_qty REAL NOT NULL,
    rate REAL,
    line_value REAL,
    stock_movement_id TEXT,
    voucher_no TEXT,
    voucher_type TEXT,
    source_mode TEXT NOT NULL DEFAULT 'AUTO_SUGGESTED',
    FOREIGN KEY(review_id) REFERENCES sales_dispatch_review(review_id) ON DELETE CASCADE,
    FOREIGN KEY(file_id) REFERENCES import_audit(file_id) ON DELETE CASCADE
);

-- Warehouse Stock Management plan tables
CREATE TABLE IF NOT EXISTS wm_products (
    product_id TEXT PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    category TEXT,
    hsn_code TEXT,
    gst_rate REAL NOT NULL DEFAULT 0,
    price REAL NOT NULL DEFAULT 0,
    low_stock REAL NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS wm_suppliers (
    supplier_id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    address TEXT,
    gstin TEXT
);

CREATE TABLE IF NOT EXISTS wm_warehouses (
    warehouse_id TEXT PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS wm_companies (
    company_id TEXT PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    address TEXT,
    gstin TEXT,
    invoice_series TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS wm_customers (
    customer_id TEXT PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    address TEXT,
    gstin TEXT,
    active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS wm_shipments (
    shipment_id TEXT PRIMARY KEY,
    shipment_no TEXT NOT NULL UNIQUE,
    arrival_date TEXT NOT NULL,
    supplier_id TEXT NOT NULL,
    product_id TEXT NOT NULL,
    quantity REAL NOT NULL,
    damaged_qty REAL NOT NULL DEFAULT 0,
    warehouse_id TEXT NOT NULL,
    rack TEXT,
    batch_no TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL DEFAULT 'RECEIVED',
    created_by TEXT,
    created_at TEXT NOT NULL,
    FOREIGN KEY(supplier_id) REFERENCES wm_suppliers(supplier_id),
    FOREIGN KEY(product_id) REFERENCES wm_products(product_id),
    FOREIGN KEY(warehouse_id) REFERENCES wm_warehouses(warehouse_id)
);

CREATE TABLE IF NOT EXISTS wm_batches (
    batch_id TEXT PRIMARY KEY,
    batch_no TEXT NOT NULL UNIQUE,
    shipment_id TEXT NOT NULL,
    product_id TEXT NOT NULL,
    warehouse_id TEXT NOT NULL,
    rack TEXT,
    arrival_date TEXT NOT NULL,
    qty_received REAL NOT NULL,
    qty_available REAL NOT NULL,
    damaged_qty REAL NOT NULL DEFAULT 0,
    FOREIGN KEY(shipment_id) REFERENCES wm_shipments(shipment_id),
    FOREIGN KEY(product_id) REFERENCES wm_products(product_id),
    FOREIGN KEY(warehouse_id) REFERENCES wm_warehouses(warehouse_id)
);

CREATE TABLE IF NOT EXISTS wm_orders (
    order_id TEXT PRIMARY KEY,
    order_no TEXT NOT NULL UNIQUE,
    order_date TEXT NOT NULL,
    company_id TEXT NOT NULL,
    customer_id TEXT,
    product_id TEXT NOT NULL,
    quantity REAL NOT NULL,
    dispatched_qty REAL NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'PENDING',
    created_by TEXT,
    created_at TEXT NOT NULL,
    FOREIGN KEY(company_id) REFERENCES wm_companies(company_id),
    FOREIGN KEY(customer_id) REFERENCES wm_customers(customer_id),
    FOREIGN KEY(product_id) REFERENCES wm_products(product_id)
);

CREATE TABLE IF NOT EXISTS wm_allocations (
    allocation_id TEXT PRIMARY KEY,
    order_id TEXT NOT NULL,
    batch_id TEXT NOT NULL,
    quantity REAL NOT NULL,
    status TEXT NOT NULL DEFAULT 'ALLOCATED',
    FOREIGN KEY(order_id) REFERENCES wm_orders(order_id),
    FOREIGN KEY(batch_id) REFERENCES wm_batches(batch_id)
);

CREATE TABLE IF NOT EXISTS wm_dispatches (
    dispatch_id TEXT PRIMARY KEY,
    dispatch_no TEXT NOT NULL UNIQUE,
    order_id TEXT NOT NULL,
    dispatch_date TEXT NOT NULL,
    vehicle_no TEXT,
    quantity REAL NOT NULL,
    status TEXT NOT NULL DEFAULT 'DISPATCHED',
    created_by TEXT,
    created_at TEXT NOT NULL,
    FOREIGN KEY(order_id) REFERENCES wm_orders(order_id)
);

CREATE TABLE IF NOT EXISTS wm_dispatch_lines (
    dispatch_line_id TEXT PRIMARY KEY,
    dispatch_id TEXT NOT NULL,
    batch_id TEXT NOT NULL,
    warehouse_id TEXT NOT NULL,
    quantity REAL NOT NULL,
    FOREIGN KEY(dispatch_id) REFERENCES wm_dispatches(dispatch_id),
    FOREIGN KEY(batch_id) REFERENCES wm_batches(batch_id)
);

CREATE TABLE IF NOT EXISTS wm_invoices (
    invoice_id TEXT PRIMARY KEY,
    invoice_no TEXT NOT NULL UNIQUE,
    dispatch_id TEXT NOT NULL UNIQUE,
    order_id TEXT NOT NULL,
    company_id TEXT NOT NULL,
    invoice_date TEXT NOT NULL,
    subtotal REAL NOT NULL,
    gst_amount REAL NOT NULL,
    grand_total REAL NOT NULL,
    status TEXT NOT NULL DEFAULT 'ISSUED',
    created_at TEXT NOT NULL,
    FOREIGN KEY(dispatch_id) REFERENCES wm_dispatches(dispatch_id),
    FOREIGN KEY(order_id) REFERENCES wm_orders(order_id),
    FOREIGN KEY(company_id) REFERENCES wm_companies(company_id)
);

CREATE TABLE IF NOT EXISTS stock_dispatch_requests (
    request_id TEXT PRIMARY KEY,
    file_id TEXT NOT NULL,
    stock_movement_id TEXT,
    request_no TEXT NOT NULL UNIQUE,
    company_name TEXT NOT NULL,
    customer_name TEXT NOT NULL,
    product_name TEXT NOT NULL,
    warehouse_id TEXT,
    requested_qty REAL NOT NULL,
    approved_qty REAL NOT NULL DEFAULT 0,
    dispatched_qty REAL NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'PENDING_APPROVAL',
    created_by TEXT,
    created_at TEXT NOT NULL,
    approved_by TEXT,
    approved_at TEXT,
    FOREIGN KEY(file_id) REFERENCES import_audit(file_id) ON DELETE CASCADE,
    FOREIGN KEY(stock_movement_id) REFERENCES fact_stock_movement(movement_id)
);

CREATE TABLE IF NOT EXISTS stock_dispatch_trucks (
    dispatch_id TEXT PRIMARY KEY,
    request_id TEXT NOT NULL,
    dispatch_no TEXT NOT NULL UNIQUE,
    truck_no TEXT NOT NULL,
    planned_qty REAL NOT NULL,
    loaded_qty REAL NOT NULL DEFAULT 0,
    dispatch_date TEXT,
    driver_name TEXT,
    reference_no TEXT,
    exit_time TEXT,
    dispatch_time TEXT,
    delivery_id TEXT,
    status TEXT NOT NULL DEFAULT 'PLANNED',
    created_at TEXT NOT NULL,
    FOREIGN KEY(request_id) REFERENCES stock_dispatch_requests(request_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_delivery_file ON fact_delivery(file_id);
CREATE INDEX IF NOT EXISTS idx_delivery_wh ON fact_delivery(file_id, warehouse_id);
CREATE INDEX IF NOT EXISTS idx_delivery_party ON fact_delivery(file_id, party_canonical);
CREATE INDEX IF NOT EXISTS idx_delivery_truck ON fact_delivery(file_id, truck_canonical);
CREATE INDEX IF NOT EXISTS idx_delivery_sheet ON fact_delivery(file_id, source_sheet);
CREATE INDEX IF NOT EXISTS idx_stock_file ON fact_stock_movement(file_id, source_sheet);
CREATE INDEX IF NOT EXISTS idx_sd_review_file ON sales_dispatch_review(file_id, match_status);
CREATE INDEX IF NOT EXISTS idx_sd_alloc_review ON sales_dispatch_allocation(review_id);
CREATE INDEX IF NOT EXISTS idx_issue_file ON validation_issue(file_id, category);
CREATE INDEX IF NOT EXISTS idx_pending_edit_file ON pending_record_edit(file_id, status);
"""


DEFAULT_WAREHOUSES = [
    ("NEW SRS 3", "NEW SRS 3", json.dumps(["NEW SRS 3", "New SRS -3", "NEW SRS -3"])),
    ("NEW SRS 1A", "NEW SRS 1A", json.dumps(["NEW SRS 1A", "New SRS -1A", "NEW SRS -1A"])),
    ("OLD SRS 1A", "OLD SRS 1A", json.dumps(["OLD SRS 1A", "Old SRS -1A", "OLD SRS -1A"])),
    ("UNASSIGNED", "UNASSIGNED (Blank in Overall)", json.dumps(["", "None", "UNASSIGNED"])),
]


_MIGRATION_COLUMNS: dict[str, list[tuple[str, str]]] = {
    "stock_dispatch_trucks": [
        ("exit_time", "TEXT"),
        ("dispatch_time", "TEXT"),
        ("delivery_id", "TEXT"),
    ],
    "wm_orders": [
        ("customer_id", "TEXT"),
    ],
    "fact_arrival": [
        ("entry_source", "TEXT NOT NULL DEFAULT 'EXCEL_IMPORT'"),
        ("approval_status", "TEXT NOT NULL DEFAULT 'APPROVED'"),
        ("is_voided", "INTEGER NOT NULL DEFAULT 0"),
        ("raw_snapshot_json", "TEXT"),
        ("carried_from_file_id", "TEXT"),
        ("created_by", "TEXT"),
        ("created_at", "TEXT"),
        ("approved_by", "TEXT"),
        ("approved_at", "TEXT"),
    ],
    "fact_delivery": [
        ("entry_source", "TEXT NOT NULL DEFAULT 'EXCEL_IMPORT'"),
        ("approval_status", "TEXT NOT NULL DEFAULT 'APPROVED'"),
        ("is_voided", "INTEGER NOT NULL DEFAULT 0"),
        ("raw_snapshot_json", "TEXT"),
        ("carried_from_file_id", "TEXT"),
        ("linked_review_id", "TEXT"),
        ("notes", "TEXT"),
        ("created_by", "TEXT"),
        ("created_at", "TEXT"),
        ("approved_by", "TEXT"),
        ("approved_at", "TEXT"),
    ],
    "fact_stock_movement": [
        ("product_name", "TEXT"),
        ("warehouse_id", "TEXT"),
        ("entry_source", "TEXT NOT NULL DEFAULT 'EXCEL_IMPORT'"),
        ("approval_status", "TEXT NOT NULL DEFAULT 'APPROVED'"),
        ("is_voided", "INTEGER NOT NULL DEFAULT 0"),
        ("raw_snapshot_json", "TEXT"),
        ("carried_from_file_id", "TEXT"),
        ("notes", "TEXT"),
        ("created_by", "TEXT"),
        ("created_at", "TEXT"),
        ("approved_by", "TEXT"),
        ("approved_at", "TEXT"),
    ],
    "validation_issue": [
        ("resolution_status", "TEXT NOT NULL DEFAULT 'OPEN'"),
        ("resolved_by", "TEXT"),
        ("resolved_at", "TEXT"),
        ("resolution_note", "TEXT"),
    ],
}


def _migrate_existing_schema(conn: sqlite3.Connection) -> None:
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS pending_record_edit (
            edit_id TEXT PRIMARY KEY,
            file_id TEXT NOT NULL,
            entity_type TEXT NOT NULL,
            target_id TEXT NOT NULL,
            action TEXT NOT NULL,
            payload_json TEXT NOT NULL,
            original_snapshot_json TEXT,
            status TEXT NOT NULL DEFAULT 'PENDING_APPROVAL',
            submitted_by TEXT NOT NULL,
            submitted_role TEXT NOT NULL,
            submitted_at TEXT NOT NULL,
            reviewed_by TEXT,
            reviewed_at TEXT,
            notes TEXT,
            FOREIGN KEY(file_id) REFERENCES import_audit(file_id) ON DELETE CASCADE
        )
        """
    )
    conn.execute("CREATE INDEX IF NOT EXISTS idx_pending_edit_file ON pending_record_edit(file_id, status)")
    for table_name, cols in _MIGRATION_COLUMNS.items():
        existing = {
            r["name"]
            for r in conn.execute(f"PRAGMA table_info({table_name})").fetchall()
        }
        for col_name, col_def in cols:
            if col_name not in existing:
                conn.execute(f"ALTER TABLE {table_name} ADD COLUMN {col_name} {col_def}")
    conn.execute(
        """
        UPDATE fact_stock_movement
        SET product_name = CASE
            WHEN UPPER(COALESCE(particulars, '')) LIKE '%PEAS DHALL%' THEN 'Peas Dhall'
            ELSE 'Yellow Peas'
        END
        WHERE product_name IS NULL OR TRIM(product_name) = ''
        """
    )


def init_db(db_path: Path | None = None) -> None:
    ensure_dirs()
    with db_session(db_path) as conn:
        conn.executescript(SCHEMA_SQL)
        _migrate_existing_schema(conn)
        _MIGRATED_DBS.add(str((db_path or DB_PATH).resolve()))
        for wh_id, name, aliases in DEFAULT_WAREHOUSES:
            conn.execute(
                """
                INSERT OR IGNORE INTO dim_warehouse (warehouse_id, canonical_name, aliases_json, active_status)
                VALUES (?, ?, ?, 1)
                """,
                (wh_id, name, aliases),
            )
        for code in ("1", "2", "3"):
            conn.execute(
                """
                INSERT OR IGNORE INTO wm_warehouses (warehouse_id, code, name)
                VALUES (?, ?, ?)
                """,
                (f"WH-{code}", code, f"Warehouse {code}"),
            )
        conn.execute(
            """
            INSERT OR IGNORE INTO wm_companies (company_id, code, name, invoice_series)
            VALUES ('COMP-SRS', 'SRS', 'SRS', 'SRS'),
                   ('COMP-SHADHORAM', 'SHADHORAM', 'Shadhoram', 'SHD')
            """
        )
        cur = conn.execute(
            "SELECT setting_value FROM app_settings WHERE setting_key = 'governance'"
        ).fetchone()
        if not cur:
            defaults = GovernanceSettings()
            conn.execute(
                """
                INSERT INTO app_settings (setting_key, setting_value, updated_at, updated_by)
                VALUES ('governance', ?, datetime('now'), ?)
                """,
                (defaults.model_dump_json(), defaults.updated_by),
            )
        _seed_synthetic_data(conn)


def _seed_synthetic_data(conn: sqlite3.Connection) -> None:
    """Replace source-workbook/demo records with clearly labelled synthetic data."""
    existing = conn.execute(
        "SELECT file_id FROM import_audit WHERE filename = 'Synthetic Warehouse Dataset.xlsx'"
    ).fetchall()
    for row in existing:
        fid = row["file_id"]
        conn.execute(
            """
            DELETE FROM stock_dispatch_trucks
            WHERE request_id IN (
                SELECT request_id FROM stock_dispatch_requests WHERE file_id=?
            )
            """,
            (fid,),
        )
        conn.execute("DELETE FROM stock_dispatch_requests WHERE file_id = ?", (fid,))
        conn.execute("DELETE FROM fact_stock_movement WHERE file_id = ?", (fid,))
        conn.execute("DELETE FROM fact_delivery WHERE file_id = ?", (fid,))
        conn.execute("DELETE FROM fact_arrival WHERE file_id = ?", (fid,))
        conn.execute("DELETE FROM validation_issue WHERE file_id = ?", (fid,))
        conn.execute("DELETE FROM dim_party WHERE file_id = ?", (fid,))
        conn.execute("DELETE FROM dim_truck WHERE file_id = ?", (fid,))
    conn.execute("DELETE FROM import_audit WHERE filename = 'Synthetic Warehouse Dataset.xlsx'")

    file_id = "SYNTHETIC-WAREHOUSE-001"
    now = "2026-12-21T11:00:00+00:00"
    conn.execute(
        """
        INSERT INTO import_audit (
            file_id, version_no, filename, file_hash, upload_time, uploader, status,
            is_active, rows_read, rows_accepted, rows_flagged, rows_rejected,
            mapping_version, canonical_source, date_mode, net_weight_unit_confirmed,
            sheets_detected_json, mapping_json, summary_json, notes
        ) VALUES (?, 1, 'Synthetic Warehouse Dataset.xlsx', 'synthetic-only',
                  ?, 'Synthetic Data Seeder', 'APPROVED', 1, 26, 26, 0, 0,
                  'synthetic-v1', 'warehouse_tabs', 'approved_merge', 1,
                  '["Synthetic Arrivals","Synthetic Deliveries","Synthetic Stock"]',
                  '{}', '{}', 'Synthetic demonstration data; no Excel source used')
        """,
        (file_id, now),
    )

    parties = [
        ("PARTY-001", "C-001 Kokila Traders"),
        ("PARTY-002", "C-002 Sunrise Foods"),
        ("PARTY-003", "C-003 Blue Ocean Supplies"),
        ("PARTY-004", "C-004 Metro Wholesale"),
        ("PARTY-005", "C-005 Greenfield Retail"),
        ("PARTY-006", "C-006 Eastern Provision"),
        ("PARTY-007", "C-007 Starway Distributors"),
        ("PARTY-008", "C-008 Coastal Foods"),
        ("PARTY-009", "C-009 Unity Traders"),
        ("PARTY-010", "C-010 National Grocers"),
    ]
    trucks = [(f"TRUCK-{idx:02d}", f"MH{idx:02d} AB {1000 + idx}") for idx in range(1, 11)]
    for party_id, name in parties:
        conn.execute(
            """
            INSERT OR IGNORE INTO dim_party
            (party_id, file_id, canonical_name, raw_aliases_json, active_status)
            VALUES (?, ?, ?, '[]', 1)
            """,
            (party_id, file_id, name),
        )
        conn.execute(
            """
            INSERT OR IGNORE INTO wm_customers (customer_id, code, name)
            VALUES (?, ?, ?)
            """,
            (party_id, party_id.replace("PARTY-", "CUST-"), name),
        )
    for truck_id, plate in trucks:
        conn.execute(
            """
            INSERT OR IGNORE INTO dim_truck
            (truck_id, file_id, canonical_plate, raw_aliases_json, active_status)
            VALUES (?, ?, ?, '[]', 1)
            """,
            (truck_id, file_id, plate),
        )

    deliveries = [
        ("2026-12-02", "NEW SRS 3", parties[0][1], trucks[0][1], 24, 30.0),
        ("2026-12-04", "NEW SRS 1A", parties[1][1], trucks[1][1], 21, 25.0),
        ("2026-12-06", "OLD SRS 1A", parties[2][1], trucks[2][1], 28, 28.0),
        ("2026-12-08", "NEW SRS 3", parties[3][1], trucks[3][1], 22, 22.0),
        ("2026-12-10", "NEW SRS 1A", parties[4][1], trucks[4][1], 20, 20.0),
        ("2026-12-12", "OLD SRS 1A", parties[5][1], trucks[5][1], 25, 25.0),
        ("2026-12-14", "NEW SRS 3", parties[6][1], trucks[6][1], 18, 18.0),
        ("2026-12-16", "NEW SRS 1A", parties[7][1], trucks[7][1], 32, 32.0),
        ("2026-12-18", "OLD SRS 1A", parties[8][1], trucks[8][1], 25, 25.0),
        ("2026-12-20", "NEW SRS 3", parties[9][1], trucks[9][1], 25, 25.0),
    ]
    for idx, (date, warehouse, party, truck, bags, weight) in enumerate(deliveries, start=1):
        conn.execute(
            """
            INSERT OR REPLACE INTO fact_delivery (
                delivery_id, file_id, source_sheet, source_row, serial_no, raw_date,
                merged_cell_date, effective_date_strict, effective_date_merged, date_status,
                truck_no_raw, truck_canonical, party_name_raw, party_canonical, warehouse_raw,
                warehouse_id, inferred_wh_crossref, bag_count, net_weight, net_weight_unit,
                sales_in_company, value_amount, is_canonical_wh, is_canonical_overall,
                duplicate_sig_strict, duplicate_sig_merged, validation_status,
                validation_flags_json, entry_source, approval_status, is_voided
            ) VALUES (?, ?, 'Synthetic Deliveries', ?, ?, ?, ?, ?, ?, 'VALID',
                      ?, ?, ?, ?, ?, ?, '', ?, ?, 'MT', 'SRS', 0, 1, 0,
                      ?, ?, 'ACCEPTED', '[]', 'SYNTHETIC', 'APPROVED', 0)
            """,
            (f"SYN-{idx:03d}", file_id, idx, idx, date, date, date, date,
             truck, truck, party, party, warehouse, warehouse, bags, weight,
             f"{date}-{truck}", f"{date}-{truck}"),
        )

    for idx, (warehouse, qty) in enumerate([
        ("NEW SRS 3", 420.0), ("NEW SRS 1A", 365.0), ("OLD SRS 1A", 310.0)
    ], start=1):
        conn.execute(
            """
            INSERT OR REPLACE INTO fact_arrival (
                arrival_id, file_id, source_sheet, source_row, period_raw, period_start,
                period_end, warehouse_id, warehouse_raw, godown_qty, surveyor_qty,
                linked_delivery_qty, recomputed_linked_qty, bl_qty, validation_status,
                notes, entry_source, approval_status, is_voided
            ) VALUES (?, ?, 'Synthetic Arrivals', ?, 'December 2026', '2026-12-01',
                      '2026-12-31', ?, ?, ?, ?, 0, 0, ?, 'ACCEPTED',
                      'Synthetic arrival record', 'SYNTHETIC', 'APPROVED', 0)
            """,
            (f"ARR-SYN-{idx}", file_id, idx, warehouse, warehouse, qty, qty - 2.5, qty - 5.0),
        )

    # Three synthetic purchase shipments in the same format as Add Stock / Purchase Entry.
    stock_rows = [
        ("2026-12-10", "Synthetic Shipment 1", "SYN-SHIP-001", "NEW SRS 3", 250.0),
        ("2026-12-18", "Synthetic Shipment 2", "SYN-SHIP-002", "NEW SRS 1A", 120.0),
        ("2026-12-22", "Synthetic Shipment 3", "SYN-SHIP-003", "OLD SRS 1A", 95.0),
    ]
    for idx, (date, particulars, voucher_no, warehouse, inward) in enumerate(stock_rows, start=1):
        conn.execute(
            """
            INSERT OR REPLACE INTO fact_stock_movement (
                movement_id, file_id, source_sheet, source_row, section_type, company_name,
                movement_date, particulars_raw, particulars, voucher_type, voucher_no,
                row_role, inward_qty, inward_value, outward_qty, outward_value,
                closing_qty, closing_value, quantity_unit, value_currency,
                validation_status, validation_flags_json, product_name, warehouse_id,
                entry_source, approval_status, is_voided
            ) VALUES (?, ?, 'SRS stock summary', ?, 'STOCK_REGISTER', 'SRS',
                      ?, ?, ?, 'Purchase', ?, 'TRANSACTION',
                      ?, 0, NULL, NULL, NULL, NULL, 'MT', 'INR',
                      'ACCEPTED', '[]', 'Yellow Peas', ?,
                      'MANUAL_DASHBOARD', 'APPROVED', 0)
            """,
            (f"STOCK-SYN-SHIP-{idx}", file_id, idx, date, particulars, particulars,
             voucher_no, inward, warehouse),
        )

    sales_rows = [
        ("2026-12-03", "C-001 Kokila Traders", "SYN-DISP-001", "NEW SRS 3", 30.0),
        ("2026-12-05", "C-002 Sunrise Foods", "SYN-DISP-002", "NEW SRS 1A", 25.0),
        ("2026-12-07", "C-003 Blue Ocean Supplies", "SYN-DISP-003", "OLD SRS 1A", 28.0),
        ("2026-12-09", "C-004 Metro Wholesale", "SYN-DISP-004", "NEW SRS 3", 22.0),
        ("2026-12-11", "C-005 Greenfield Retail", "SYN-DISP-005", "NEW SRS 1A", 20.0),
        ("2026-12-13", "C-006 Eastern Provision", "SYN-DISP-006", "OLD SRS 1A", 25.0),
        ("2026-12-15", "C-007 Starway Distributors", "SYN-DISP-007", "NEW SRS 3", 18.0),
        ("2026-12-17", "C-008 Coastal Foods", "SYN-DISP-008", "NEW SRS 1A", 32.0),
        ("2026-12-19", "C-009 Unity Traders", "SYN-DISP-009", "OLD SRS 1A", 25.0),
        ("2026-12-21", "C-010 National Grocers", "SYN-DISP-010", "NEW SRS 3", 25.0),
    ]
    for idx, (date, particulars, voucher_no, warehouse, outward) in enumerate(sales_rows, start=1):
        conn.execute(
            """
            INSERT OR REPLACE INTO fact_stock_movement (
                movement_id, file_id, source_sheet, source_row, section_type, company_name,
                movement_date, particulars_raw, particulars, voucher_type, voucher_no,
                row_role, inward_qty, inward_value, outward_qty, outward_value,
                closing_qty, closing_value, quantity_unit, value_currency,
                validation_status, validation_flags_json, product_name, warehouse_id,
                entry_source, approval_status, is_voided
            ) VALUES (?, ?, 'SRS stock summary', ?, 'STOCK_REGISTER', 'SRS',
                      ?, ?, ?, 'Sales', ?, 'TRANSACTION',
                      NULL, NULL, ?, 0, NULL, NULL, 'MT', 'INR',
                      'ACCEPTED', '[]', 'Yellow Peas', ?,
                      'MANUAL_DASHBOARD', 'APPROVED', 0)
            """,
            (f"STOCK-SYN-SALE-{idx}", file_id, 100 + idx, date, particulars, particulars,
             voucher_no, outward, warehouse),
        )


def get_governance_settings(conn: sqlite3.Connection) -> GovernanceSettings:
    row = conn.execute(
        "SELECT setting_value FROM app_settings WHERE setting_key = 'governance'"
    ).fetchone()
    if not row:
        return GovernanceSettings()
    return GovernanceSettings.model_validate_json(row["setting_value"])


def save_governance_settings(
    conn: sqlite3.Connection, settings: GovernanceSettings, actor: str = "Administrator"
) -> GovernanceSettings:
    conn.execute(
        """
        INSERT INTO app_settings (setting_key, setting_value, updated_at, updated_by)
        VALUES ('governance', ?, datetime('now'), ?)
        ON CONFLICT(setting_key) DO UPDATE SET
            setting_value = excluded.setting_value,
            updated_at = excluded.updated_at,
            updated_by = excluded.updated_by
        """,
        (settings.model_dump_json(), actor),
    )
    return settings
