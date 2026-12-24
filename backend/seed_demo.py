"""Fill an empty database with sample data:  python seed_demo.py

It refuses to run when purchases or orders already exist, so real entries are never mixed
with samples. To remove the samples, stop the app and delete data/darya_satya.db.
"""
from __future__ import annotations

import datetime as dt
import sys

from app.db import db_session, init_db
from app.stock import (
    OrderIn, PurchaseIn, TransferIn, TruckIdsIn, TruckIn, TrucksIn,
    add_order, add_purchase, add_transfer, add_trucks, deliver_trucks, init_stock, load_trucks,
)

SRS, SHD = "COMP-SRS", "COMP-SHADHORAM"
W1, W2, W3 = "WH-1", "WH-2", "WH-3"
YELLOW, GREEN, CHANA, LENTIL, TOOR = "PROD-001", "PROD-002", "PROD-003", "PROD-004", "PROD-005"

RATES = {YELLOW: 38000, GREEN: 52000, CHANA: 61000, LENTIL: 68000, TOOR: 95000}  # made-up price per MT
PRODUCTS = [(GREEN, "Green Peas"), (CHANA, "Chickpeas"), (LENTIL, "Red Lentils"), (TOOR, "Toor Dal")]

# shipment, date, product, [(company, warehouse, MT)]
SHIPMENTS = [
    ("Shipment 1", "2026-12-02", YELLOW, [(SRS, W1, 300), (SHD, W2, 200)]),
    ("Shipment 2", "2026-12-06", GREEN, [(SHD, W1, 120), (SRS, W3, 80)]),
    ("Shipment 3", "2026-12-10", CHANA, [(SRS, W2, 150)]),
    ("Shipment 4", "2026-12-15", LENTIL, [(SHD, W3, 120)]),
    ("Shipment 5", "2026-12-20", TOOR, [(SRS, W1, 60), (SHD, W2, 40)]),
]

# date, company, customer, product, MT, [(warehouse, truck, MT, how far it has gone)]
ORDERS = [
    # Sold and delivered
    ("2026-12-08", SRS, "Saravana Demo Traders", YELLOW, 50,
     [(W1, "TN 67 B 2800", 25, "DELIVERED"), (W1, "TN 74 BC 5215", 25, "DELIVERED")]),
    ("2026-12-12", SHD, "Murugan Demo Stores", GREEN, 30, [(W1, "TN 69 AA 7252", 30, "DELIVERED")]),
    ("2026-12-18", SRS, "Lakshmi Demo Agencies", CHANA, 40,
     [(W2, "TN 72 F 3555", 20, "DELIVERED"), (W2, "TN 28 AP 0967", 20, "DELIVERED")]),
    # Loaded and on the road
    ("2026-12-22", SHD, "Vel Demo Mills", LENTIL, 45,
     [(W3, "TN 45 CD 1188", 25, "LOADED"), (W3, "TN 45 CD 2290", 20, "LOADED")]),
    # Part sent, part still waiting for dispatch
    ("2026-12-23", SRS, "Annai Demo Foods", YELLOW, 100,
     [(W1, "TN 33 AK 4410", 25, "DELIVERED"), (W1, "TN 33 AK 4521", 25, "PLANNED")]),
    # Stock out entered, dispatch not started
    ("2026-12-24", SHD, "Kumaran Demo Traders", TOOR, 35, []),
    ("2026-12-24", SRS, "Selvam Demo Wholesale", GREEN, 60, []),
    # More than we hold, so the balance has to wait
    ("2026-12-24", SRS, "Bharathi Demo Exports", CHANA, 140, []),
]


def main() -> None:
    init_db()
    with db_session() as conn:
        init_stock(conn)
        if conn.execute("SELECT 1 FROM st_purchases UNION SELECT 1 FROM st_orders").fetchone():
            sys.exit("The database already has purchases or orders. Nothing was added.")
        for product_id, name in PRODUCTS:
            conn.execute(
                "INSERT OR IGNORE INTO wm_products (product_id, code, name) VALUES (?,?,?)",
                (product_id, product_id, name),
            )
        for number, customer in enumerate(sorted({o[2] for o in ORDERS}), start=1):
            conn.execute(
                "INSERT OR IGNORE INTO wm_customers (customer_id, code, name) VALUES (?,?,?)",
                (f"DEMO-{number}", f"DEMO-{number}", customer),
            )

    for shipment, date, product, lots in SHIPMENTS:
        for company, warehouse, quantity in lots:
            add_purchase(PurchaseIn(company_id=company, product_id=product, warehouse_id=warehouse,
                                    quantity=quantity, purchase_date=dt.date.fromisoformat(date),
                                    supplier_name=f"{shipment} (sample)", rate=RATES[product]))

    add_transfer(TransferIn(product_id=YELLOW, from_warehouse_id=W2, to_warehouse_id=W3, quantity=50))

    for date, company, customer, product, quantity, trucks in ORDERS:
        add_order(OrderIn(company_id=company, customer_name=customer, product_id=product,
                          quantity=quantity, order_date=dt.date.fromisoformat(date)))
        with db_session() as conn:
            order_id = conn.execute("SELECT order_id FROM st_orders ORDER BY order_no DESC").fetchone()[0]
        for warehouse, truck_no, amount, stage in trucks:
            add_trucks(order_id, TrucksIn(trucks=[TruckIn(warehouse_id=warehouse, truck_no=truck_no, quantity=amount)]))
            with db_session() as conn:
                truck_id = conn.execute(
                    "SELECT truck_id FROM st_trucks WHERE order_id=? AND truck_no=?", (order_id, truck_no)
                ).fetchone()[0]
            if stage in ("LOADED", "DELIVERED"):
                load_trucks(TruckIdsIn(truck_ids=[truck_id]))
            if stage == "DELIVERED":
                deliver_trucks(TruckIdsIn(truck_ids=[truck_id]))

    print(f"Added {len(SHIPMENTS)} shipments, {len(PRODUCTS) + 1} products and {len(ORDERS)} orders.")


if __name__ == "__main__":
    main()
