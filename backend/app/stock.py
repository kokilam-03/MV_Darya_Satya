"""Warehouse stock flow: purchase -> transfer -> order -> truck dispatch.

SRS and Shadiram share one pool of stock. Each lot remembers which company bought
it, but any order may be filled from any lot. Stock is deducted only when a truck
is loaded. All quantities are in MT.
"""
from __future__ import annotations

import datetime as dt
import re
import uuid
from contextlib import contextmanager

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from .db import db_session

router = APIRouter(prefix="/api/stock-flow", tags=["stock-flow"])

SCHEMA = """
CREATE TABLE IF NOT EXISTS st_lots (
    lot_id TEXT PRIMARY KEY,
    purchase_id TEXT NOT NULL,
    product_id TEXT NOT NULL REFERENCES wm_products(product_id),
    warehouse_id TEXT NOT NULL REFERENCES wm_warehouses(warehouse_id),
    company_id TEXT NOT NULL REFERENCES wm_companies(company_id),
    purchase_date TEXT NOT NULL,
    qty_remaining REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS st_purchases (
    purchase_id TEXT PRIMARY KEY,
    product_id TEXT NOT NULL REFERENCES wm_products(product_id),
    warehouse_id TEXT NOT NULL REFERENCES wm_warehouses(warehouse_id),
    company_id TEXT NOT NULL REFERENCES wm_companies(company_id),
    supplier_name TEXT,
    purchase_date TEXT NOT NULL,
    quantity REAL NOT NULL,
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS st_transfers (
    transfer_id TEXT PRIMARY KEY,
    product_id TEXT NOT NULL REFERENCES wm_products(product_id),
    from_warehouse_id TEXT NOT NULL REFERENCES wm_warehouses(warehouse_id),
    to_warehouse_id TEXT NOT NULL REFERENCES wm_warehouses(warehouse_id),
    quantity REAL NOT NULL,
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS st_orders (
    order_id TEXT PRIMARY KEY,
    order_no INTEGER NOT NULL UNIQUE,
    company_id TEXT NOT NULL REFERENCES wm_companies(company_id),
    customer_name TEXT NOT NULL,
    product_id TEXT NOT NULL REFERENCES wm_products(product_id),
    quantity REAL NOT NULL,
    order_date TEXT NOT NULL,
    cancelled INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);
-- Warehouses chosen on an order; this stock is held for it until trucks take it.
CREATE TABLE IF NOT EXISTS st_order_sources (
    order_id TEXT NOT NULL REFERENCES st_orders(order_id),
    warehouse_id TEXT NOT NULL REFERENCES wm_warehouses(warehouse_id),
    quantity REAL NOT NULL,
    PRIMARY KEY (order_id, warehouse_id)
);
CREATE TABLE IF NOT EXISTS st_trucks (
    truck_id TEXT PRIMARY KEY,
    order_id TEXT NOT NULL REFERENCES st_orders(order_id),
    warehouse_id TEXT NOT NULL REFERENCES wm_warehouses(warehouse_id),
    truck_no TEXT NOT NULL,
    quantity REAL NOT NULL,
    status TEXT NOT NULL DEFAULT 'PLANNED',
    created_at TEXT NOT NULL,
    loaded_at TEXT,
    delivered_at TEXT
);
CREATE TABLE IF NOT EXISTS st_truck_lines (
    line_id TEXT PRIMARY KEY,
    truck_id TEXT NOT NULL REFERENCES st_trucks(truck_id),
    company_id TEXT NOT NULL REFERENCES wm_companies(company_id),
    quantity REAL NOT NULL
);
-- Which lots a loaded truck took, so an accidental load can be put back exactly.
CREATE TABLE IF NOT EXISTS st_truck_lots (
    truck_id TEXT NOT NULL REFERENCES st_trucks(truck_id),
    lot_id TEXT NOT NULL,
    quantity REAL NOT NULL
);
"""


def init_stock(conn) -> None:
    conn.executescript(SCHEMA)
    # Databases created before prices were recorded.
    columns = {r["name"] for r in conn.execute("PRAGMA table_info(st_purchases)")}
    for column in ("rate", "gst_rate", "cgst_rate", "sgst_rate", "igst_rate", "other_charges"):
        if column not in columns:
            conn.execute(f"ALTER TABLE st_purchases ADD COLUMN {column} REAL NOT NULL DEFAULT 0")
    if "gst_included" not in columns:
        conn.execute("ALTER TABLE st_purchases ADD COLUMN gst_included INTEGER NOT NULL DEFAULT 0")
    if "invoice_no" not in columns:
        conn.execute("ALTER TABLE st_purchases ADD COLUMN invoice_no TEXT NOT NULL DEFAULT ''")
    truck_columns = {r["name"] for r in conn.execute("PRAGMA table_info(st_trucks)")}
    for column in ("driver_name", "driver_phone"):
        if column not in truck_columns:
            conn.execute(f"ALTER TABLE st_trucks ADD COLUMN {column} TEXT NOT NULL DEFAULT ''")
    if "invoice_digits" not in {r["name"] for r in conn.execute("PRAGMA table_info(wm_companies)")}:
        _upgrade_invoice_format(conn)
    unnumbered = conn.execute(
        "SELECT purchase_id, company_id FROM st_purchases WHERE invoice_no='' ORDER BY purchase_date, created_at"
    ).fetchall()
    for row in unnumbered:
        conn.execute(
            "UPDATE st_purchases SET invoice_no=? WHERE purchase_id=?",
            (_next_invoice_no(conn, row["company_id"]), row["purchase_id"]),
        )


def _upgrade_invoice_format(conn) -> None:
    """Runs once: invoice numbers become SRS-001 and SHI-001."""
    conn.execute("ALTER TABLE wm_companies ADD COLUMN invoice_digits INTEGER NOT NULL DEFAULT 3")
    old = {r["company_id"]: r["invoice_series"] for r in conn.execute("SELECT company_id, invoice_series FROM wm_companies")}
    conn.execute("UPDATE wm_companies SET invoice_series='SHI' WHERE company_id='COMP-SHADHORAM' AND invoice_series='SHD'")
    # Re-number only the numbers that were generated automatically in the old four-digit style.
    automatic = [
        r for r in conn.execute("SELECT purchase_id, company_id, invoice_no FROM st_purchases ORDER BY purchase_date, created_at")
        if re.fullmatch(re.escape(old.get(r["company_id"], "")) + r"-\d{4}", r["invoice_no"])
    ]
    for row in automatic:
        conn.execute("UPDATE st_purchases SET invoice_no='' WHERE purchase_id=?", (row["purchase_id"],))


def _now() -> str:
    return dt.datetime.now(dt.timezone.utc).isoformat()


def _id() -> str:
    return str(uuid.uuid4())


def _qty(value: float) -> float:
    return round(float(value), 3)


@contextmanager
def _write():
    """One writer at a time, so two users cannot take the same stock."""
    with db_session() as conn:
        conn.execute("BEGIN IMMEDIATE")
        yield conn


def _require(conn, table: str, column: str, value: str, label: str) -> None:
    if not conn.execute(f"SELECT 1 FROM {table} WHERE {column}=?", (value,)).fetchone():
        raise HTTPException(400, f"Unknown {label}.")


def _free_stock(conn, warehouse_id: str, product_id: str) -> float:
    """Stock in a warehouse that is not already promised to a planned truck."""
    on_hand = conn.execute(
        "SELECT COALESCE(SUM(qty_remaining),0) FROM st_lots WHERE warehouse_id=? AND product_id=?",
        (warehouse_id, product_id),
    ).fetchone()[0]
    planned = conn.execute(
        """SELECT COALESCE(SUM(t.quantity),0) FROM st_trucks t
           JOIN st_orders o ON o.order_id=t.order_id
           WHERE t.warehouse_id=? AND o.product_id=? AND t.status='PLANNED'""",
        (warehouse_id, product_id),
    ).fetchone()[0]
    return _qty(on_hand - planned)


def _reserved(conn, warehouse_id: str, product_id: str, exclude_order: str = "") -> float:
    """Stock held in a warehouse for orders that do not have trucks for it yet."""
    rows = conn.execute(
        """SELECT s.quantity, (SELECT COALESCE(SUM(t.quantity),0) FROM st_trucks t
                  WHERE t.order_id=s.order_id AND t.warehouse_id=s.warehouse_id) AS on_trucks
           FROM st_order_sources s JOIN st_orders o ON o.order_id=s.order_id
           WHERE s.warehouse_id=? AND o.product_id=? AND o.cancelled=0 AND o.order_id!=?""",
        (warehouse_id, product_id, exclude_order),
    ).fetchall()
    return _qty(sum(max(0, r["quantity"] - r["on_trucks"]) for r in rows))


def _available(conn, warehouse_id: str, product_id: str, exclude_order: str = "") -> float:
    free = _free_stock(conn, warehouse_id, product_id)
    return _qty(max(0, free - _reserved(conn, warehouse_id, product_id, exclude_order)))


def _take_lots(conn, warehouse_id: str, product_id: str, quantity: float):
    """Deduct from lots, oldest purchase first (FIFO). Returns the lots used."""
    lots = conn.execute(
        """SELECT * FROM st_lots WHERE warehouse_id=? AND product_id=? AND qty_remaining>0
           ORDER BY purchase_date, rowid""",
        (warehouse_id, product_id),
    ).fetchall()
    remaining = _qty(quantity)
    used = []
    for lot in lots:
        if remaining <= 0:
            break
        take = _qty(min(remaining, lot["qty_remaining"]))
        conn.execute(
            "UPDATE st_lots SET qty_remaining=? WHERE lot_id=?",
            (_qty(lot["qty_remaining"] - take), lot["lot_id"]),
        )
        used.append((lot, take))
        remaining = _qty(remaining - take)
    if remaining > 0:
        raise HTTPException(400, "Not enough stock in this warehouse.")
    return used


class PurchaseIn(BaseModel):
    company_id: str
    product_id: str
    warehouse_id: str
    quantity: float = Field(ge=0.001)
    purchase_date: dt.date
    supplier_name: str = ""
    invoice_no: str = Field(default="", max_length=40)  # blank: numbered automatically
    rate: float = Field(default=0, ge=0)  # price per MT, in rupees
    cgst_rate: float = Field(default=0, ge=0, le=50)  # central GST %
    sgst_rate: float = Field(default=0, ge=0, le=50)  # state GST %
    igst_rate: float = Field(default=0, ge=0, le=100)  # used instead of both for another state
    gst_included: bool = False  # True when the price per MT already contains GST


class TransferIn(BaseModel):
    product_id: str
    from_warehouse_id: str
    to_warehouse_id: str
    quantity: float = Field(ge=0.001)


class SourceIn(BaseModel):
    warehouse_id: str
    quantity: float = Field(ge=0.001)


class OrderIn(BaseModel):
    company_id: str
    customer_name: str
    product_id: str
    quantity: float = Field(ge=0.001)
    order_date: dt.date
    sources: list[SourceIn] = []  # warehouses chosen for this order


class TruckIn(BaseModel):
    warehouse_id: str
    truck_no: str
    quantity: float = Field(ge=0.001)
    driver_name: str = Field("", max_length=60)
    driver_phone: str = Field("", max_length=20)


class TrucksIn(BaseModel):
    trucks: list[TruckIn] = Field(min_length=1, max_length=50)


class TruckIdsIn(BaseModel):
    truck_ids: list[str] = Field(min_length=1, max_length=200)


@router.get("/state")
def state():
    with db_session() as conn:
        def rows(sql: str) -> list[dict]:
            return [dict(r) for r in conn.execute(sql).fetchall()]

        stock = rows(
            """SELECT warehouse_id, product_id, company_id, ROUND(SUM(qty_remaining),3) AS quantity,
               MIN(purchase_date) AS oldest_date
               FROM st_lots GROUP BY warehouse_id, product_id, company_id HAVING SUM(qty_remaining)>0"""
        )
        trucks = rows("SELECT * FROM st_trucks ORDER BY created_at")
        lines = rows("SELECT truck_id, company_id, quantity FROM st_truck_lines")
        for truck in trucks:
            truck["lines"] = [l for l in lines if l["truck_id"] == truck["truck_id"]]
        orders = rows("SELECT * FROM st_orders ORDER BY order_no DESC")
        sources = rows("SELECT order_id, warehouse_id, quantity FROM st_order_sources")
        for order in orders:
            order["sources"] = [x for x in sources if x["order_id"] == order["order_id"]]
            own = [t for t in trucks if t["order_id"] == order["order_id"]]
            planned = _qty(sum(t["quantity"] for t in own if t["status"] == "PLANNED"))
            sent = _qty(sum(t["quantity"] for t in own if t["status"] != "PLANNED"))
            delivered = _qty(sum(t["quantity"] for t in own if t["status"] == "DELIVERED"))
            unassigned = 0 if order["cancelled"] else _qty(order["quantity"] - planned - sent)
            if order["cancelled"]:
                status = "CANCELLED"
            elif delivered >= order["quantity"]:
                status = "DELIVERED"
            elif own:
                status = "IN_DISPATCH"
            else:
                status = "NEW"
            order.update(planned=planned, sent=sent, delivered=delivered, unassigned=unassigned, status=status)
        companies = rows(
            "SELECT company_id, name, address, gstin, invoice_series, invoice_digits FROM wm_companies ORDER BY rowid"
        )
        for company in companies:
            company["next_invoice_no"] = _next_invoice_no(conn, company["company_id"])
        return {
            "companies": companies,
            "warehouses": rows("SELECT warehouse_id, name FROM wm_warehouses WHERE active=1 ORDER BY code"),
            "products": rows("SELECT product_id, name, gst_rate FROM wm_products WHERE active=1 ORDER BY name"),
            "customers": rows("SELECT name FROM wm_customers WHERE active=1 ORDER BY name"),
            "stock": stock,
            "orders": orders,
            "trucks": trucks,
            "purchases": rows(
                """SELECT p.*, (SELECT ROUND(COALESCE(SUM(l.qty_remaining),0),3) FROM st_lots l
                       WHERE l.purchase_id=p.purchase_id AND l.warehouse_id=p.warehouse_id) = p.quantity AS can_delete
                   FROM st_purchases p ORDER BY created_at DESC"""
            ),
            "transfers": rows("SELECT * FROM st_transfers ORDER BY created_at DESC"),
        }


def _invoice_used(conn, company_id: str, invoice_no: str, ignore_id: str = "") -> bool:
    return bool(conn.execute(
        "SELECT 1 FROM st_purchases WHERE company_id=? AND LOWER(invoice_no)=LOWER(?) AND purchase_id!=?",
        (company_id, invoice_no, ignore_id),
    ).fetchone())


def _next_invoice_no(conn, company_id: str) -> str:
    """The company's prefix, then one more than the highest number already used with it."""
    company = conn.execute(
        "SELECT invoice_series, invoice_digits FROM wm_companies WHERE company_id=?", (company_id,)
    ).fetchone()
    pattern = re.compile(re.escape(company["invoice_series"]) + r"-(\d+)", re.IGNORECASE)
    used = [
        int(match.group(1))
        for r in conn.execute("SELECT invoice_no FROM st_purchases WHERE company_id=?", (company_id,))
        if (match := pattern.fullmatch(r["invoice_no"]))
    ]
    return f"{company['invoice_series']}-{max(used, default=0) + 1:0{company['invoice_digits']}d}"


def _checked_invoice_no(conn, company_id: str, typed: str, ignore_id: str = "") -> str:
    invoice_no = typed.strip()
    if not invoice_no:
        return _next_invoice_no(conn, company_id)
    if _invoice_used(conn, company_id, invoice_no, ignore_id):
        raise HTTPException(400, f"Invoice number {invoice_no} is already used by this company.")
    return invoice_no


def _check_gst(body: PurchaseIn) -> None:
    if body.igst_rate and (body.cgst_rate or body.sgst_rate):
        raise HTTPException(400, "Use either IGST or CGST and SGST, not both.")
    if body.cgst_rate != body.sgst_rate:
        raise HTTPException(400, "Central and State GST must be equal.")


class InvoiceFormatIn(BaseModel):
    prefix: str = Field(min_length=1, max_length=12)
    digits: int = Field(ge=1, le=8)


@router.put("/companies/{company_id}/invoice-format")
def set_invoice_format(company_id: str, body: InvoiceFormatIn):
    prefix = body.prefix.strip().upper().rstrip("-")
    if not prefix:
        raise HTTPException(400, "Prefix is required.")
    with _write() as conn:
        _require(conn, "wm_companies", "company_id", company_id, "company")
        conn.execute(
            "UPDATE wm_companies SET invoice_series=?, invoice_digits=? WHERE company_id=?",
            (prefix, body.digits, company_id),
        )
        return {"status": "saved"}


@router.post("/purchases")
def add_purchase(body: PurchaseIn):
    _check_gst(body)
    with _write() as conn:
        _require(conn, "wm_companies", "company_id", body.company_id, "company")
        _require(conn, "wm_products", "product_id", body.product_id, "product")
        _require(conn, "wm_warehouses", "warehouse_id", body.warehouse_id, "warehouse")
        purchase_id, quantity, date = _id(), _qty(body.quantity), body.purchase_date.isoformat()
        invoice_no = _checked_invoice_no(conn, body.company_id, body.invoice_no)
        conn.execute(
            """INSERT INTO st_purchases (purchase_id, product_id, warehouse_id, company_id,
               supplier_name, purchase_date, quantity, created_at, rate, gst_rate,
               cgst_rate, sgst_rate, igst_rate, gst_included, invoice_no)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (purchase_id, body.product_id, body.warehouse_id, body.company_id,
             body.supplier_name.strip(), date, quantity, _now(), round(body.rate, 2),
             body.cgst_rate + body.sgst_rate + body.igst_rate,
             body.cgst_rate, body.sgst_rate, body.igst_rate, int(body.gst_included), invoice_no),
        )
        conn.execute(
            "INSERT INTO st_lots VALUES (?,?,?,?,?,?,?)",
            (_id(), purchase_id, body.product_id, body.warehouse_id, body.company_id, date, quantity),
        )
        return {"purchase_id": purchase_id, "invoice_no": invoice_no}


@router.put("/purchases/{purchase_id}")
def edit_purchase(purchase_id: str, body: PurchaseIn):
    """Price and paperwork can always change. Stock can change only as far as it is still there."""
    _check_gst(body)
    with _write() as conn:
        old = conn.execute("SELECT * FROM st_purchases WHERE purchase_id=?", (purchase_id,)).fetchone()
        if not old:
            raise HTTPException(404, "Purchase not found.")
        _require(conn, "wm_companies", "company_id", body.company_id, "company")
        _require(conn, "wm_products", "product_id", body.product_id, "product")
        _require(conn, "wm_warehouses", "warehouse_id", body.warehouse_id, "warehouse")
        invoice_no = _checked_invoice_no(conn, body.company_id, body.invoice_no or old["invoice_no"], purchase_id)
        quantity, date = _qty(body.quantity), body.purchase_date.isoformat()
        lots = conn.execute("SELECT * FROM st_lots WHERE purchase_id=?", (purchase_id,)).fetchall()
        moved = (body.company_id, body.product_id, body.warehouse_id) != (
            old["company_id"], old["product_id"], old["warehouse_id"])
        change = _qty(quantity - old["quantity"])
        free = _free_stock(conn, old["warehouse_id"], old["product_id"])
        here = [l for l in lots if l["warehouse_id"] == old["warehouse_id"]]

        if moved:
            untouched = len(lots) == 1 and len(here) == 1 and here[0]["qty_remaining"] == old["quantity"]
            if not untouched or free < old["quantity"]:
                raise HTTPException(400, "Some of this stock is already used, so company, product and warehouse cannot change.")
            conn.execute(
                "UPDATE st_lots SET company_id=?, product_id=?, warehouse_id=?, purchase_date=?, qty_remaining=? WHERE lot_id=?",
                (body.company_id, body.product_id, body.warehouse_id, date, quantity, here[0]["lot_id"]),
            )
        else:
            if change < 0:
                spare = _qty(max(0, min(sum(l["qty_remaining"] for l in here), free)))
                if -change > spare:
                    lowest = _qty(old["quantity"] - spare)
                    raise HTTPException(400, f"Quantity cannot go below {lowest:g} MT, because that much is already used.")
                remaining = -change
                for lot in here:
                    take = _qty(min(remaining, lot["qty_remaining"]))
                    conn.execute("UPDATE st_lots SET qty_remaining=? WHERE lot_id=?", (_qty(lot["qty_remaining"] - take), lot["lot_id"]))
                    remaining = _qty(remaining - take)
            elif change > 0:
                conn.execute(
                    "INSERT INTO st_lots VALUES (?,?,?,?,?,?,?)",
                    (_id(), purchase_id, body.product_id, body.warehouse_id, body.company_id, date, change),
                )
            conn.execute("UPDATE st_lots SET purchase_date=? WHERE purchase_id=?", (date, purchase_id))

        conn.execute(
            """UPDATE st_purchases SET company_id=?, product_id=?, warehouse_id=?, supplier_name=?,
               purchase_date=?, quantity=?, rate=?, gst_rate=?, cgst_rate=?, sgst_rate=?, igst_rate=?,
               gst_included=?, invoice_no=? WHERE purchase_id=?""",
            (body.company_id, body.product_id, body.warehouse_id, body.supplier_name.strip(), date, quantity,
             round(body.rate, 2), body.cgst_rate + body.sgst_rate + body.igst_rate, body.cgst_rate,
             body.sgst_rate, body.igst_rate, int(body.gst_included), invoice_no, purchase_id),
        )
        return {"status": "updated"}


@router.delete("/purchases/{purchase_id}")
def delete_purchase(purchase_id: str):
    """Undo a wrong entry, allowed only while none of it has moved."""
    with _write() as conn:
        purchase = conn.execute("SELECT * FROM st_purchases WHERE purchase_id=?", (purchase_id,)).fetchone()
        if not purchase:
            raise HTTPException(404, "Purchase not found.")
        lots = conn.execute("SELECT * FROM st_lots WHERE purchase_id=?", (purchase_id,)).fetchall()
        untouched = (
            all(l["warehouse_id"] == purchase["warehouse_id"] for l in lots)
            and _qty(sum(l["qty_remaining"] for l in lots)) == purchase["quantity"]
        )
        if not untouched:
            raise HTTPException(400, "Some of this stock has already moved, so it cannot be deleted.")
        if _free_stock(conn, purchase["warehouse_id"], purchase["product_id"]) < purchase["quantity"]:
            raise HTTPException(400, "A planned truck needs this stock. Cancel the truck first.")
        conn.execute("DELETE FROM st_lots WHERE purchase_id=?", (purchase_id,))
        conn.execute("DELETE FROM st_purchases WHERE purchase_id=?", (purchase_id,))
        return {"status": "deleted"}


@router.post("/transfers")
def add_transfer(body: TransferIn):
    if body.from_warehouse_id == body.to_warehouse_id:
        raise HTTPException(400, "Choose two different warehouses.")
    with _write() as conn:
        _require(conn, "wm_warehouses", "warehouse_id", body.from_warehouse_id, "warehouse")
        _require(conn, "wm_warehouses", "warehouse_id", body.to_warehouse_id, "warehouse")
        quantity = _qty(body.quantity)
        free = _available(conn, body.from_warehouse_id, body.product_id)
        if quantity > free:
            raise HTTPException(400, f"Only {free:g} MT is free to move from this warehouse.")
        # The owner company and purchase date travel with the stock.
        for lot, take in _take_lots(conn, body.from_warehouse_id, body.product_id, quantity):
            conn.execute(
                "INSERT INTO st_lots VALUES (?,?,?,?,?,?,?)",
                (_id(), lot["purchase_id"], body.product_id, body.to_warehouse_id,
                 lot["company_id"], lot["purchase_date"], take),
            )
        conn.execute(
            "INSERT INTO st_transfers VALUES (?,?,?,?,?,?)",
            (_id(), body.product_id, body.from_warehouse_id, body.to_warehouse_id, quantity, _now()),
        )
        return {"status": "transferred"}


def _checked_order(body: OrderIn) -> tuple[str, float]:
    customer = body.customer_name.strip()
    if not customer:
        raise HTTPException(400, "Customer name is required.")
    quantity = _qty(body.quantity)
    if len({x.warehouse_id for x in body.sources}) != len(body.sources):
        raise HTTPException(400, "Each warehouse can be chosen only once.")
    if _qty(sum(x.quantity for x in body.sources)) > quantity:
        raise HTTPException(400, "Warehouse quantities are more than the order quantity.")
    return customer, quantity


def _save_sources(conn, order_id: str, body: OrderIn) -> None:
    for source in body.sources:
        _require(conn, "wm_warehouses", "warehouse_id", source.warehouse_id, "warehouse")
        free = _available(conn, source.warehouse_id, body.product_id, order_id)
        if _qty(source.quantity) > free:
            raise HTTPException(400, f"We do not have that much stock: only {free:g} MT is available in this warehouse.")
        conn.execute(
            "INSERT INTO st_order_sources VALUES (?,?,?)", (order_id, source.warehouse_id, _qty(source.quantity))
        )


@router.post("/orders")
def add_order(body: OrderIn):
    customer, quantity = _checked_order(body)
    with _write() as conn:
        _require(conn, "wm_companies", "company_id", body.company_id, "company")
        _require(conn, "wm_products", "product_id", body.product_id, "product")
        order_no = conn.execute("SELECT COALESCE(MAX(order_no),0)+1 FROM st_orders").fetchone()[0]
        order_id = _id()
        conn.execute(
            "INSERT INTO st_orders VALUES (?,?,?,?,?,?,?,0,?)",
            (order_id, order_no, body.company_id, customer, body.product_id,
             quantity, body.order_date.isoformat(), _now()),
        )
        _save_sources(conn, order_id, body)
        return {"order_no": order_no}


def _open_order(conn, order_id: str):
    """An order that may still be changed or cancelled: nothing has been loaded for it."""
    order = conn.execute("SELECT * FROM st_orders WHERE order_id=?", (order_id,)).fetchone()
    if not order or order["cancelled"]:
        raise HTTPException(404, "Order not found.")
    if conn.execute("SELECT 1 FROM st_trucks WHERE order_id=? AND status!='PLANNED'", (order_id,)).fetchone():
        raise HTTPException(400, "A truck is already loaded for this order, so it cannot be changed or cancelled.")
    return order


@router.put("/orders/{order_id}")
def change_order(order_id: str, body: OrderIn):
    """The order keeps its number and date. Trucks not yet loaded are removed if the goods change."""
    customer, quantity = _checked_order(body)
    with _write() as conn:
        order = _open_order(conn, order_id)
        _require(conn, "wm_companies", "company_id", body.company_id, "company")
        _require(conn, "wm_products", "product_id", body.product_id, "product")
        old = {
            r["warehouse_id"]: r["quantity"]
            for r in conn.execute("SELECT * FROM st_order_sources WHERE order_id=?", (order_id,))
        }
        new = {x.warehouse_id: _qty(x.quantity) for x in body.sources}
        goods_changed = (body.product_id, quantity, new) != (order["product_id"], order["quantity"], old)
        conn.execute(
            "UPDATE st_orders SET company_id=?, customer_name=?, product_id=?, quantity=? WHERE order_id=?",
            (body.company_id, customer, body.product_id, quantity, order_id),
        )
        if goods_changed:
            conn.execute("DELETE FROM st_trucks WHERE order_id=?", (order_id,))
            conn.execute("DELETE FROM st_order_sources WHERE order_id=?", (order_id,))
            _save_sources(conn, order_id, body)
        return {"status": "changed"}


@router.post("/orders/{order_id}/cancel")
def cancel_order(order_id: str):
    with _write() as conn:
        _open_order(conn, order_id)
        conn.execute("DELETE FROM st_trucks WHERE order_id=?", (order_id,))
        conn.execute("UPDATE st_orders SET cancelled=1 WHERE order_id=?", (order_id,))
        return {"status": "cancelled"}


class DriverIn(BaseModel):
    driver_name: str = Field("", max_length=60)
    driver_phone: str = Field("", max_length=20)


def _driver(name: str, phone: str) -> tuple[str, str]:
    phone = phone.strip()
    if phone and not re.fullmatch(r"\+?[0-9][0-9 -]{5,}", phone):
        raise HTTPException(400, f"Phone number {phone} is not correct. Use digits only.")
    return name.strip(), phone


def _plan_truck(conn, order, truck: TruckIn) -> None:
    truck_no = truck.truck_no.strip().upper()
    if not truck_no:
        raise HTTPException(400, "Every truck needs a truck number.")
    quantity, warehouse = _qty(truck.quantity), truck.warehouse_id
    on_trucks: dict[str, float] = {}
    for r in conn.execute("SELECT warehouse_id, quantity FROM st_trucks WHERE order_id=?", (order["order_id"],)):
        on_trucks[r["warehouse_id"]] = _qty(on_trucks.get(r["warehouse_id"], 0) + r["quantity"])
    pending = _qty(order["quantity"] - sum(on_trucks.values()))
    if quantity > pending:
        raise HTTPException(400, f"Only {pending:g} MT of this order is left to assign.")

    chosen = {
        r["warehouse_id"]: r["quantity"]
        for r in conn.execute("SELECT * FROM st_order_sources WHERE order_id=?", (order["order_id"],))
    }
    if chosen:
        # What was not given a warehouse on the order may be loaded from anywhere.
        unchosen = order["quantity"] - sum(chosen.values())
        unchosen_used = sum(max(0, q - chosen.get(w, 0)) for w, q in on_trucks.items())
        allowed = _qty(max(0, chosen.get(warehouse, 0) - on_trucks.get(warehouse, 0)) + max(0, unchosen - unchosen_used))
        if quantity > allowed:
            raise HTTPException(400, f"The order allows only {allowed:g} MT more from this warehouse.")

    free = _available(conn, warehouse, order["product_id"], order["order_id"])
    if quantity > free:
        raise HTTPException(400, f"Only {free:g} MT is free in this warehouse.")
    conn.execute(
        """INSERT INTO st_trucks (truck_id, order_id, warehouse_id, truck_no, quantity, created_at, driver_name, driver_phone)
           VALUES (?,?,?,?,?,?,?,?)""",
        (_id(), order["order_id"], warehouse, truck_no, quantity, _now(), *_driver(truck.driver_name, truck.driver_phone)),
    )


@router.post("/orders/{order_id}/trucks")
def add_trucks(order_id: str, body: TrucksIn):
    """Add one or many trucks. If one is not possible, none are added."""
    with _write() as conn:
        order = conn.execute("SELECT * FROM st_orders WHERE order_id=?", (order_id,)).fetchone()
        if not order or order["cancelled"]:
            raise HTTPException(404, "Order not found.")
        for truck in body.trucks:
            _plan_truck(conn, order, truck)
        return {"status": "planned", "trucks": len(body.trucks)}


@router.put("/trucks/{truck_id}/driver")
def set_driver(truck_id: str, body: DriverIn):
    name, phone = _driver(body.driver_name, body.driver_phone)
    with _write() as conn:
        truck = conn.execute("SELECT * FROM st_trucks WHERE truck_id=?", (truck_id,)).fetchone()
        if not truck:
            raise HTTPException(404, "Truck not found.")
        if truck["status"] == "DELIVERED":
            _today_only(truck, "delivered_at", "delivery")
        conn.execute("UPDATE st_trucks SET driver_name=?, driver_phone=? WHERE truck_id=?", (name, phone, truck_id))
        return {"status": "saved"}


def _truck(conn, truck_id: str, expected: str):
    truck = conn.execute(
        """SELECT t.*, o.product_id FROM st_trucks t
           JOIN st_orders o ON o.order_id=t.order_id WHERE t.truck_id=?""",
        (truck_id,),
    ).fetchone()
    if not truck:
        raise HTTPException(404, "Truck not found.")
    if truck["status"] != expected:
        raise HTTPException(400, f"Truck {truck['truck_no']} is already {truck['status'].lower()}.")
    return truck


@router.post("/trucks/load")
def load_trucks(body: TruckIdsIn):
    with _write() as conn:
        for truck_id in body.truck_ids:
            truck = _truck(conn, truck_id, "PLANNED")
            used: dict[str, float] = {}
            for lot, take in _take_lots(conn, truck["warehouse_id"], truck["product_id"], truck["quantity"]):
                used[lot["company_id"]] = _qty(used.get(lot["company_id"], 0) + take)
                conn.execute("INSERT INTO st_truck_lots VALUES (?,?,?)", (truck_id, lot["lot_id"], take))
            for company_id, quantity in used.items():
                conn.execute("INSERT INTO st_truck_lines VALUES (?,?,?,?)", (_id(), truck_id, company_id, quantity))
            conn.execute("UPDATE st_trucks SET status='LOADED', loaded_at=? WHERE truck_id=?", (_now(), truck_id))
        return {"status": "LOADED"}


@router.post("/trucks/deliver")
def deliver_trucks(body: TruckIdsIn):
    with _write() as conn:
        for truck_id in body.truck_ids:
            _truck(conn, truck_id, "LOADED")
            conn.execute(
                "UPDATE st_trucks SET status='DELIVERED', delivered_at=? WHERE truck_id=?", (_now(), truck_id)
            )
        return {"status": "DELIVERED"}


def _today_only(truck, column: str, word: str) -> None:
    """A step can be undone only on the day it was done."""
    done = dt.datetime.fromisoformat(truck[column]).astimezone().date()
    if done != dt.date.today():
        raise HTTPException(400, f"Only today's entries can be changed. Truck {truck['truck_no']} was {word} on {done}.")


def _return_stock(conn, truck) -> None:
    """Put a loaded truck's goods back into the lots they came from."""
    taken = conn.execute("SELECT lot_id, quantity FROM st_truck_lots WHERE truck_id=?", (truck["truck_id"],)).fetchall()
    back = [(r["lot_id"], r["quantity"]) for r in taken]
    if not back:
        # Loaded before lots were recorded: refill that company's used lots, newest first.
        lines = conn.execute("SELECT company_id, quantity FROM st_truck_lines WHERE truck_id=?", (truck["truck_id"],))
        for line in lines.fetchall():
            lots = conn.execute(
                """SELECT l.lot_id, p.quantity - l.qty_remaining AS used FROM st_lots l
                   JOIN st_purchases p ON p.purchase_id=l.purchase_id
                   WHERE l.warehouse_id=? AND l.product_id=? AND l.company_id=?
                   ORDER BY l.purchase_date DESC, l.rowid DESC""",
                (truck["warehouse_id"], truck["product_id"], line["company_id"]),
            ).fetchall()
            if not lots:
                raise HTTPException(400, f"Truck {truck['truck_no']} cannot be undone: its purchase no longer exists.")
            left = _qty(line["quantity"])
            for lot in lots:
                give = _qty(max(0, min(left, lot["used"])))
                if give:
                    back.append((lot["lot_id"], give))
                    left = _qty(left - give)
            if left > 0:
                back.append((lots[-1]["lot_id"], left))
    for lot_id, quantity in back:
        conn.execute("UPDATE st_lots SET qty_remaining=ROUND(qty_remaining+?,3) WHERE lot_id=?", (quantity, lot_id))
    conn.execute("DELETE FROM st_truck_lots WHERE truck_id=?", (truck["truck_id"],))
    conn.execute("DELETE FROM st_truck_lines WHERE truck_id=?", (truck["truck_id"],))


@router.post("/trucks/undo")
def undo_trucks(body: TruckIdsIn):
    """Move trucks back one step: delivered to on the road, or loaded to waiting."""
    with _write() as conn:
        for truck_id in body.truck_ids:
            truck = conn.execute(
                """SELECT t.*, o.product_id FROM st_trucks t
                   JOIN st_orders o ON o.order_id=t.order_id WHERE t.truck_id=?""",
                (truck_id,),
            ).fetchone()
            if not truck:
                raise HTTPException(404, "Truck not found.")
            if truck["status"] == "DELIVERED":
                _today_only(truck, "delivered_at", "delivered")
                conn.execute("UPDATE st_trucks SET status='LOADED', delivered_at=NULL WHERE truck_id=?", (truck_id,))
            elif truck["status"] == "LOADED":
                _today_only(truck, "loaded_at", "loaded")
                _return_stock(conn, truck)
                conn.execute("UPDATE st_trucks SET status='PLANNED', loaded_at=NULL WHERE truck_id=?", (truck_id,))
            else:
                raise HTTPException(400, f"Truck {truck['truck_no']} is not loaded yet. You can remove it instead.")
        return {"status": "undone"}


@router.delete("/trucks/{truck_id}")
def cancel_truck(truck_id: str):
    with _write() as conn:
        _truck(conn, truck_id, "PLANNED")
        conn.execute("DELETE FROM st_trucks WHERE truck_id=?", (truck_id,))
        return {"status": "cancelled"}
