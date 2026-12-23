from __future__ import annotations

import datetime as dt
import uuid
from typing import Any

from fastapi import HTTPException


def _now() -> str:
    return dt.datetime.now(dt.timezone.utc).isoformat()


def seed_if_empty(conn) -> None:
    if conn.execute("SELECT COUNT(*) FROM wm_products").fetchone()[0] == 0:
        conn.execute(
            """
            INSERT INTO wm_products
            (product_id, code, name, category, hsn_code, gst_rate, price, low_stock)
            VALUES ('PROD-001', 'PROD-001', 'Yellow Peas', 'General', '', 0, 0, 0)
            """
        )
    if conn.execute("SELECT COUNT(*) FROM wm_suppliers").fetchone()[0] == 0:
        conn.execute(
            "INSERT INTO wm_suppliers (supplier_id, name) VALUES ('SUP-001', 'Default Supplier')"
        )


def overview(conn) -> dict[str, Any]:
    seed_if_empty(conn)
    today = dt.date.today().isoformat()
    total = conn.execute(
        "SELECT COALESCE(SUM(qty_available),0) FROM wm_batches"
    ).fetchone()[0]
    received = conn.execute(
        "SELECT COALESCE(SUM(quantity),0) FROM wm_shipments WHERE arrival_date = ?", (today,)
    ).fetchone()[0]
    dispatched = conn.execute(
        "SELECT COALESCE(SUM(quantity),0) FROM wm_dispatches WHERE dispatch_date = ?", (today,)
    ).fetchone()[0]
    pending = conn.execute(
        "SELECT COUNT(*) FROM wm_orders WHERE status IN ('PENDING','PARTIAL')"
    ).fetchone()[0]
    batches = [dict(r) for r in conn.execute(
        """
        SELECT b.batch_no, p.code AS product_code, p.name AS product_name,
               w.name AS warehouse_name, b.rack, b.arrival_date,
               b.qty_received, b.qty_available, b.damaged_qty
        FROM wm_batches b
        JOIN wm_products p ON p.product_id=b.product_id
        JOIN wm_warehouses w ON w.warehouse_id=b.warehouse_id
        ORDER BY b.arrival_date, b.batch_no
        """
    )]
    orders = [dict(r) for r in conn.execute(
        """
        SELECT o.order_id, o.order_no, o.order_date, c.code AS company_code,
               p.code AS product_code, p.name AS product_name, o.quantity,
               o.dispatched_qty, o.status
        FROM wm_orders o
        JOIN wm_companies c ON c.company_id=o.company_id
        JOIN wm_products p ON p.product_id=o.product_id
        ORDER BY o.created_at DESC LIMIT 100
        """
    )]
    return {
        "total_stock": total,
        "received_today": received,
        "dispatched_today": dispatched,
        "pending_orders": pending,
        "batches": batches,
        "orders": orders,
        "products": [dict(r) for r in conn.execute("SELECT * FROM wm_products ORDER BY name")],
        "suppliers": [dict(r) for r in conn.execute("SELECT * FROM wm_suppliers ORDER BY name")],
        "warehouses": [dict(r) for r in conn.execute("SELECT * FROM wm_warehouses ORDER BY code")],
        "companies": [dict(r) for r in conn.execute("SELECT * FROM wm_companies ORDER BY code")],
        "customers": [dict(r) for r in conn.execute("SELECT * FROM wm_customers ORDER BY name")],
    }


def create_shipment(conn, payload: dict[str, Any]) -> dict[str, Any]:
    required = ("arrival_date", "supplier_id", "product_id", "quantity", "warehouse_id")
    missing = [k for k in required if payload.get(k) in (None, "")]
    if missing:
        raise HTTPException(status_code=400, detail=f"Missing fields: {', '.join(missing)}")
    qty = float(payload["quantity"])
    damaged = float(payload.get("damaged_qty", 0))
    if qty <= 0 or damaged < 0 or damaged > qty:
        raise HTTPException(status_code=400, detail="Invalid quantity or damaged quantity.")
    shipment_no = payload.get("shipment_no") or f"SHIP-{dt.datetime.now().strftime('%Y%m%d-%H%M%S')}"
    batch_no = payload.get("batch_no") or f"BATCH-{dt.datetime.now().strftime('%Y%m%d-%H%M%S')}"
    shipment_id = str(uuid.uuid4())
    batch_id = str(uuid.uuid4())
    now = _now()
    try:
        conn.execute(
            """
            INSERT INTO wm_shipments
            (shipment_id, shipment_no, arrival_date, supplier_id, product_id, quantity,
             damaged_qty, warehouse_id, rack, batch_no, created_by, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (shipment_id, shipment_no, payload["arrival_date"], payload["supplier_id"],
             payload["product_id"], qty, damaged, payload["warehouse_id"],
             payload.get("rack"), batch_no, payload.get("created_by", "Administrator"), now),
        )
        saleable = qty - damaged
        conn.execute(
            """
            INSERT INTO wm_batches
            (batch_id, batch_no, shipment_id, product_id, warehouse_id, rack, arrival_date,
             qty_received, qty_available, damaged_qty)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (batch_id, batch_no, shipment_id, payload["product_id"], payload["warehouse_id"],
             payload.get("rack"), payload["arrival_date"], qty, saleable, damaged),
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Unable to create shipment: {exc}")
    return {"shipment_id": shipment_id, "batch_no": batch_no}


def create_order(conn, payload: dict[str, Any]) -> dict[str, Any]:
    required = ("order_date", "company_id", "customer_id", "product_id", "quantity")
    missing = [k for k in required if payload.get(k) in (None, "")]
    if missing:
        raise HTTPException(status_code=400, detail=f"Missing fields: {', '.join(missing)}")
    qty = float(payload["quantity"])
    if qty <= 0:
        raise HTTPException(status_code=400, detail="Quantity must be greater than zero.")
    order_no = payload.get("order_no") or f"ORD-{dt.datetime.now().strftime('%Y%m%d-%H%M%S')}"
    order_id = str(uuid.uuid4())
    now = _now()
    conn.execute(
        """
        INSERT INTO wm_orders
        (order_id, order_no, order_date, company_id, customer_id, product_id, quantity,
         dispatched_qty, status, created_by, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 0, 'PENDING', ?, ?)
        """,
        (order_id, order_no, payload["order_date"], payload["company_id"],
         payload["customer_id"], payload["product_id"], qty,
         payload.get("created_by", "Administrator"), now),
    )
    allocate_fifo(conn, order_id)
    return {"order_id": order_id, "order_no": order_no}


def allocate_fifo(conn, order_id: str) -> None:
    order = conn.execute(
        "SELECT * FROM wm_orders WHERE order_id=?", (order_id,)
    ).fetchone()
    if not order:
        raise HTTPException(status_code=404, detail="Order not found.")
    remaining = float(order["quantity"]) - float(order["dispatched_qty"])
    already = conn.execute(
        "SELECT COALESCE(SUM(quantity),0) FROM wm_allocations WHERE order_id=? AND status='ALLOCATED'",
        (order_id,),
    ).fetchone()[0]
    remaining -= float(already)
    if remaining <= 0:
        conn.execute("UPDATE wm_orders SET status='ALLOCATED' WHERE order_id=?", (order_id,))
        return
    batches = conn.execute(
        """
        SELECT * FROM wm_batches
        WHERE product_id=? AND qty_available>0
        ORDER BY arrival_date, batch_no
        """,
        (order["product_id"],),
    ).fetchall()
    for batch in batches:
        if remaining <= 0:
            break
        take = min(remaining, float(batch["qty_available"]))
        conn.execute(
            """
            INSERT INTO wm_allocations (allocation_id, order_id, batch_id, quantity, status)
            VALUES (?, ?, ?, ?, 'ALLOCATED')
            """,
            (str(uuid.uuid4()), order_id, batch["batch_id"], take),
        )
        conn.execute(
            "UPDATE wm_batches SET qty_available=qty_available-? WHERE batch_id=?",
            (take, batch["batch_id"]),
        )
        remaining -= take
    allocated = conn.execute(
        "SELECT COALESCE(SUM(quantity),0) FROM wm_allocations WHERE order_id=? AND status='ALLOCATED'",
        (order_id,),
    ).fetchone()[0]
    status = "ALLOCATED" if float(allocated) >= float(order["quantity"]) else "PENDING"
    conn.execute("UPDATE wm_orders SET status=? WHERE order_id=?", (status, order_id))


def create_dispatch(conn, payload: dict[str, Any]) -> dict[str, Any]:
    order_id = payload.get("order_id")
    qty = float(payload.get("quantity", 0))
    if not order_id or qty <= 0:
        raise HTTPException(status_code=400, detail="order_id and positive quantity are required.")
    order = conn.execute("SELECT * FROM wm_orders WHERE order_id=?", (order_id,)).fetchone()
    if not order:
        raise HTTPException(status_code=404, detail="Order not found.")
    available_alloc = conn.execute(
        "SELECT COALESCE(SUM(quantity),0) FROM wm_allocations WHERE order_id=? AND status='ALLOCATED'",
        (order_id,),
    ).fetchone()[0]
    if qty > float(available_alloc):
        raise HTTPException(status_code=400, detail="Dispatch quantity exceeds allocated stock.")
    dispatch_id = str(uuid.uuid4())
    dispatch_no = payload.get("dispatch_no") or f"DISP-{dt.datetime.now().strftime('%Y%m%d-%H%M%S')}"
    now = _now()
    conn.execute(
        """
        INSERT INTO wm_dispatches
        (dispatch_id, dispatch_no, order_id, dispatch_date, vehicle_no, quantity,
         status, created_by, created_at)
        VALUES (?, ?, ?, ?, ?, ?, 'DISPATCHED', ?, ?)
        """,
        (dispatch_id, dispatch_no, order_id, payload.get("dispatch_date", dt.date.today().isoformat()),
         payload.get("vehicle_no"), qty, payload.get("created_by", "Administrator"), now),
    )
    remaining = qty
    allocations = conn.execute(
        """
        SELECT a.*, b.warehouse_id FROM wm_allocations a
        JOIN wm_batches b ON b.batch_id=a.batch_id
        WHERE a.order_id=? AND a.status='ALLOCATED' AND a.quantity>0
        ORDER BY b.arrival_date, b.batch_no
        """,
        (order_id,),
    ).fetchall()
    for allocation in allocations:
        if remaining <= 0:
            break
        take = min(remaining, float(allocation["quantity"]))
        conn.execute(
            """
            INSERT INTO wm_dispatch_lines
            (dispatch_line_id, dispatch_id, batch_id, warehouse_id, quantity)
            VALUES (?, ?, ?, ?, ?)
            """,
            (str(uuid.uuid4()), dispatch_id, allocation["batch_id"], allocation["warehouse_id"], take),
        )
        conn.execute(
            "UPDATE wm_allocations SET quantity=quantity-?, status=CASE WHEN quantity-? <= 0 THEN 'DISPATCHED' ELSE 'ALLOCATED' END WHERE allocation_id=?",
            (take, take, allocation["allocation_id"]),
        )
        remaining -= take
    dispatched = float(order["dispatched_qty"]) + qty
    status = "COMPLETED" if dispatched >= float(order["quantity"]) else "PARTIAL"
    conn.execute(
        "UPDATE wm_orders SET dispatched_qty=?, status=? WHERE order_id=?",
        (dispatched, status, order_id),
    )

    product = conn.execute("SELECT * FROM wm_products WHERE product_id=?", (order["product_id"],)).fetchone()
    company = conn.execute("SELECT * FROM wm_companies WHERE company_id=?", (order["company_id"],)).fetchone()
    invoice_no = payload.get("invoice_no")
    if not invoice_no:
        count = conn.execute(
            "SELECT COUNT(*) FROM wm_invoices i JOIN wm_companies c ON c.company_id=i.company_id WHERE i.company_id=?",
            (order["company_id"],),
        ).fetchone()[0]
        invoice_no = f"{company['invoice_series']}-{int(count)+1:06d}"
    discount = float(payload.get("discount", 0))
    if discount < 0:
        raise HTTPException(status_code=400, detail="Discount cannot be negative.")
    subtotal = qty * float(product["price"])
    if discount > subtotal:
        raise HTTPException(status_code=400, detail="Discount cannot exceed subtotal.")
    taxable = subtotal - discount
    gst_amount = taxable * float(product["gst_rate"]) / 100.0
    conn.execute(
        """
        INSERT INTO wm_invoices
        (invoice_id, invoice_no, dispatch_id, order_id, company_id, invoice_date,
         subtotal, gst_amount, grand_total, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'ISSUED', ?)
        """,
        (str(uuid.uuid4()), invoice_no, dispatch_id, order_id, order["company_id"],
         payload.get("dispatch_date", dt.date.today().isoformat()), taxable, gst_amount,
         taxable + gst_amount, now),
    )
    return {"dispatch_id": dispatch_id, "dispatch_no": dispatch_no, "invoice_no": invoice_no}


def preview_dispatch(conn, payload: dict[str, Any]) -> dict[str, Any]:
    order_id = payload.get("order_id")
    qty = float(payload.get("quantity", 0))
    discount = float(payload.get("discount", 0))
    if not order_id or qty <= 0:
        raise HTTPException(status_code=400, detail="order_id and positive quantity are required.")
    if discount < 0:
        raise HTTPException(status_code=400, detail="Discount cannot be negative.")
    order = conn.execute(
        """
        SELECT o.*, p.code AS product_code, p.name AS product_name, p.hsn_code,
               p.gst_rate, p.price,
               c.code AS selling_company_code, c.name AS selling_company_name,
               c.address AS selling_company_address, c.gstin AS selling_company_gstin,
               c.invoice_series,
               cu.code AS customer_code, cu.name AS customer_name,
               cu.address AS customer_address, cu.gstin AS customer_gstin
        FROM wm_orders o
        JOIN wm_products p ON p.product_id=o.product_id
        JOIN wm_companies c ON c.company_id=o.company_id
        LEFT JOIN wm_customers cu ON cu.customer_id=o.customer_id
        WHERE o.order_id=?
        """,
        (order_id,),
    ).fetchone()
    if not order:
        raise HTTPException(status_code=404, detail="Order not found.")
    allocated = conn.execute(
        """
        SELECT COALESCE(SUM(a.quantity),0)
        FROM wm_allocations a
        WHERE a.order_id=? AND a.status='ALLOCATED'
        """,
        (order_id,),
    ).fetchone()[0]
    if qty > float(allocated):
        raise HTTPException(status_code=400, detail="Dispatch quantity exceeds allocated stock.")

    remaining = qty
    batches = []
    for allocation in conn.execute(
        """
        SELECT a.quantity, b.batch_no, b.arrival_date, w.name AS warehouse_name
        FROM wm_allocations a
        JOIN wm_batches b ON b.batch_id=a.batch_id
        JOIN wm_warehouses w ON w.warehouse_id=b.warehouse_id
        WHERE a.order_id=? AND a.status='ALLOCATED' AND a.quantity>0
        ORDER BY b.arrival_date, b.batch_no
        """,
        (order_id,),
    ).fetchall():
        if remaining <= 0:
            break
        take = min(remaining, float(allocation["quantity"]))
        batches.append({
            "batch_no": allocation["batch_no"],
            "arrival_date": allocation["arrival_date"],
            "warehouse": allocation["warehouse_name"],
            "quantity": take,
        })
        remaining -= take

    subtotal = qty * float(order["price"])
    if discount > subtotal:
        raise HTTPException(status_code=400, detail="Discount cannot exceed subtotal.")
    taxable = subtotal - discount
    gst_amount = taxable * float(order["gst_rate"]) / 100.0
    return {
        "preview": True,
        "seller": {
            "code": order["selling_company_code"],
            "name": order["selling_company_name"],
            "address": order["selling_company_address"],
            "gstin": order["selling_company_gstin"],
            "invoice_series": order["invoice_series"],
        },
        "customer": {
            "code": order["customer_code"],
            "name": order["customer_name"],
            "address": order["customer_address"],
            "gstin": order["customer_gstin"],
        },
        "product": {
            "code": order["product_code"],
            "name": order["product_name"],
            "hsn_code": order["hsn_code"],
            "gst_rate": float(order["gst_rate"]),
            "price": float(order["price"]),
        },
        "dispatch": {
            "date": payload.get("dispatch_date"),
            "vehicle_no": payload.get("vehicle_no"),
            "quantity": qty,
        },
        "batches": batches,
        "totals": {
            "subtotal": round(subtotal, 2),
            "discount": round(discount, 2),
            "taxable_amount": round(taxable, 2),
            "gst_amount": round(gst_amount, 2),
            "grand_total": round(taxable + gst_amount, 2),
        },
    }
