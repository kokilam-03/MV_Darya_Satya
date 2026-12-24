"""SQLite connection and the master-data tables. Stock tables live in stock.py."""
from __future__ import annotations

import os
import sqlite3
from contextlib import contextmanager
from pathlib import Path
from typing import Iterator

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = Path(os.environ.get("DARYA_DATA_DIR", str(BASE_DIR / "data")))
DB_PATH = Path(os.environ.get("DARYA_DB_PATH", str(DATA_DIR / "darya_satya.db")))

SCHEMA_SQL = """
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
"""


@contextmanager
def db_session() -> Iterator[sqlite3.Connection]:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(DB_PATH), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    conn.execute("PRAGMA journal_mode = WAL;")
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db() -> None:
    with db_session() as conn:
        conn.executescript(SCHEMA_SQL)
        for code in ("1", "2", "3"):
            conn.execute(
                "INSERT OR IGNORE INTO wm_warehouses (warehouse_id, code, name) VALUES (?, ?, ?)",
                (f"WH-{code}", code, f"Warehouse {code}"),
            )
        conn.execute(
            """
            INSERT OR IGNORE INTO wm_companies (company_id, code, name, invoice_series)
            VALUES ('COMP-SRS', 'SRS', 'SRS', 'SRS'),
                   ('COMP-SHADHORAM', 'SHADIRAM', 'Shadiram', 'SHD')
            """
        )
        # Databases created earlier used another spelling.
        conn.execute(
            "UPDATE wm_companies SET code='SHADIRAM', name='Shadiram' WHERE company_id='COMP-SHADHORAM'"
        )
        if not conn.execute("SELECT 1 FROM wm_products LIMIT 1").fetchone():
            conn.execute(
                "INSERT INTO wm_products (product_id, code, name, category) "
                "VALUES ('PROD-001', 'PROD-001', 'Yellow Peas', 'General')"
            )
