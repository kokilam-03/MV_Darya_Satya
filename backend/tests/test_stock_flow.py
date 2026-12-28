import pytest
from fastapi.testclient import TestClient

from app import db
from app.main import app

SRS, SHD = "COMP-SRS", "COMP-SHADHORAM"
W1, W2, W3 = "WH-1", "WH-2", "WH-3"
P = "PROD-001"


@pytest.fixture()
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(db, "DB_PATH", tmp_path / "test.db")
    with TestClient(app) as c:
        yield c


def post(c, path, **body):
    return c.post(f"/api/stock-flow/{path}", json=body)


def buy(c, company, warehouse, qty):
    r = post(c, "purchases", company_id=company, product_id=P, warehouse_id=warehouse,
             quantity=qty, purchase_date="2026-12-01")
    assert r.status_code == 200, r.text


def state(c):
    return c.get("/api/stock-flow/state").json()


def on_hand(c, warehouse, company=None):
    return sum(s["quantity"] for s in state(c)["stock"]
               if s["warehouse_id"] == warehouse and company in (None, s["company_id"]))


def order(c, qty, company=SRS):
    post(c, "orders", company_id=company, customer_name="Kokila", product_id=P,
         quantity=qty, order_date="2026-12-24")
    return state(c)["orders"][0]["order_id"]


def truck(c, order_id, warehouse, qty):
    return post(c, f"orders/{order_id}/trucks", trucks=[{"warehouse_id": warehouse, "truck_no": "tn01", "quantity": qty}])


def test_order_uses_other_company_stock_and_splits_across_warehouses(client):
    buy(client, SHD, W1, 30)
    buy(client, SRS, W2, 20)
    oid = order(client, 50)
    assert truck(client, oid, W1, 30).status_code == 200
    assert truck(client, oid, W2, 20).status_code == 200
    assert on_hand(client, W1) == 30  # nothing deducted before loading
    for t in state(client)["trucks"]:
        ids = [t["truck_id"]]
        assert post(client, "trucks/load", truck_ids=ids).status_code == 200
        assert post(client, "trucks/load", truck_ids=ids).status_code == 400
        assert post(client, "trucks/deliver", truck_ids=ids).status_code == 200
    result = state(client)["orders"][0]
    assert (result["status"], result["company_id"], result["delivered"]) == ("DELIVERED", SRS, 50)
    assert on_hand(client, W1) == 0 and on_hand(client, W2) == 0


def test_oldest_stock_is_loaded_first(client):
    buy(client, SHD, W1, 40)  # bought first
    buy(client, SRS, W1, 20)
    oid = order(client, 30)
    truck(client, oid, W1, 30)
    post(client, "trucks/load", truck_ids=[state(client)["trucks"][0]["truck_id"]])
    assert on_hand(client, W1, SHD) == 10 and on_hand(client, W1, SRS) == 20


def test_short_order_keeps_balance_pending_and_stock_is_not_promised_twice(client):
    buy(client, SRS, W1, 30)
    first = order(client, 50)  # order is accepted although stock is short
    second = order(client, 10, SHD)
    assert truck(client, first, W1, 40).status_code == 400
    assert truck(client, first, W1, 30).status_code == 200
    assert truck(client, second, W1, 1).status_code == 400
    assert next(o for o in state(client)["orders"] if o["order_id"] == first)["unassigned"] == 20


def test_transfer_keeps_total_and_owner(client):
    buy(client, SRS, W1, 100)
    body = dict(product_id=P, from_warehouse_id=W1, to_warehouse_id=W3)
    assert post(client, "transfers", quantity=101, **body).status_code == 400
    assert post(client, "transfers", quantity=40, **body).status_code == 200
    assert on_hand(client, W1, SRS) == 60 and on_hand(client, W3, SRS) == 40
    purchase = state(client)["purchases"][0]
    assert not purchase["can_delete"]
    assert client.delete(f"/api/stock-flow/purchases/{purchase['purchase_id']}").status_code == 400


def test_entries_survive_restart(client):
    buy(client, SRS, W1, 5)
    with TestClient(app):
        pass
    assert on_hand(client, W1) == 5


def test_master_data_add_and_list(client):
    assert client.post("/api/master-data/customers", json={"code": "C1", "name": "Kokila"}).status_code == 200
    assert client.get("/api/master-data").json()["customers"][0]["name"] == "Kokila"


def test_price_and_gst_options_are_saved(client):
    body = dict(company_id=SRS, product_id=P, warehouse_id=W1, quantity=10,
                purchase_date="2026-12-01", rate=38000)
    assert post(client, "purchases", cgst_rate=2.5, igst_rate=5, **body).status_code == 400
    assert post(client, "purchases", cgst_rate=2.5, sgst_rate=3, **body).status_code == 400
    assert post(client, "purchases", cgst_rate=2.5, sgst_rate=2.5, gst_included=True, **body).status_code == 200
    saved = state(client)["purchases"][0]
    assert (saved["cgst_rate"], saved["sgst_rate"], saved["gst_rate"], saved["gst_included"]) == (2.5, 2.5, 5, 1)


def test_invoice_numbers_and_editing_a_purchase(client):
    body = dict(company_id=SRS, product_id=P, warehouse_id=W1, purchase_date="2026-12-01")
    assert post(client, "purchases", quantity=100, **body).json()["invoice_no"] == "SRS-001"
    assert post(client, "purchases", quantity=5, invoice_no="srs-001", **body).status_code == 400
    purchase_id = state(client)["purchases"][0]["purchase_id"]
    url = f"/api/stock-flow/purchases/{purchase_id}"
    post(client, "transfers", product_id=P, from_warehouse_id=W1, to_warehouse_id=W2, quantity=60)

    assert client.put(url, json={**body, "quantity": 100, "rate": 500, "invoice_no": "MY-7"}).status_code == 200
    assert client.put(url, json={**body, "quantity": 59}).status_code == 400  # 60 MT has moved
    assert client.put(url, json={**body, "quantity": 100, "company_id": SHD}).status_code == 400
    assert client.put(url, json={**body, "quantity": 70}).status_code == 200
    assert on_hand(client, W1) == 10 and on_hand(client, W2) == 60
    assert client.put(url, json={**body, "quantity": 80}).status_code == 200
    saved = state(client)["purchases"][0]
    assert (saved["quantity"], saved["invoice_no"], on_hand(client, W1)) == (80, "MY-7", 20)


def test_invoice_format_comes_from_settings(client):
    def add(company):
        return post(client, "purchases", company_id=company, product_id=P, warehouse_id=W1,
                    quantity=1, purchase_date="2026-12-01").json()["invoice_no"]

    assert [add(SRS), add(SRS), add(SHD)] == ["SRS-001", "SRS-002", "SHI-001"]
    url = f"/api/stock-flow/companies/{SRS}/invoice-format"
    assert client.put(url, json={"prefix": "srsx-", "digits": 4}).status_code == 200
    assert add(SRS) == "SRSX-0001"
    assert state(client)["companies"][0]["next_invoice_no"] == "SRSX-0002"


def test_chosen_warehouses_are_held_and_many_trucks_are_all_or_nothing(client):
    buy(client, SRS, W1, 50)
    buy(client, SRS, W2, 50)
    body = dict(company_id=SRS, customer_name="Kokila", product_id=P, order_date="2026-12-24")
    assert post(client, "orders", quantity=80, sources=[{"warehouse_id": W1, "quantity": 60}], **body).status_code == 400
    assert post(client, "orders", quantity=40, sources=[{"warehouse_id": W1, "quantity": 40}], **body).status_code == 200
    held = state(client)["orders"][0]["order_id"]
    # Another order cannot take what is held.
    assert post(client, "orders", quantity=20, sources=[{"warehouse_id": W1, "quantity": 20}], **body).status_code == 400
    assert truck(client, held, W2, 10).status_code == 400  # not a chosen warehouse

    lorry = {"warehouse_id": W1, "truck_no": "tn01", "quantity": 20}
    url = f"orders/{held}/trucks"
    assert post(client, url, trucks=[lorry, {**lorry, "quantity": 30}]).status_code == 400
    assert state(client)["trucks"] == []
    assert post(client, url, trucks=[lorry, lorry]).status_code == 200
    ids = [t["truck_id"] for t in state(client)["trucks"]]
    assert post(client, "trucks/load", truck_ids=ids).status_code == 200
    assert on_hand(client, W1) == 10


def test_today_can_be_undone_and_stock_returns_to_the_same_lots(client):
    buy(client, SHD, W1, 40)
    buy(client, SRS, W1, 20)
    oid = order(client, 50)
    truck(client, oid, W1, 50)
    ids = [state(client)["trucks"][0]["truck_id"]]
    post(client, "trucks/load", truck_ids=ids)
    post(client, "trucks/deliver", truck_ids=ids)
    assert post(client, "trucks/undo", truck_ids=ids).status_code == 200
    assert state(client)["trucks"][0]["status"] == "LOADED"
    assert post(client, "trucks/undo", truck_ids=ids).status_code == 200
    assert state(client)["trucks"][0]["status"] == "PLANNED"
    assert on_hand(client, W1, SHD) == 40 and on_hand(client, W1, SRS) == 20
    assert post(client, "trucks/undo", truck_ids=ids).status_code == 400


def test_yesterdays_delivery_cannot_be_changed(client):
    buy(client, SRS, W1, 10)
    oid = order(client, 10)
    truck(client, oid, W1, 10)
    ids = [state(client)["trucks"][0]["truck_id"]]
    post(client, "trucks/load", truck_ids=ids)
    post(client, "trucks/deliver", truck_ids=ids)
    with db.db_session() as conn:
        conn.execute("UPDATE st_trucks SET delivered_at='2020-01-01T10:00:00+00:00'")
    r = post(client, "trucks/undo", truck_ids=ids)
    assert r.status_code == 400 and "today" in r.json()["detail"]
    assert state(client)["trucks"][0]["status"] == "DELIVERED"


def test_truck_loaded_before_lots_were_recorded_can_still_be_undone(client):
    buy(client, SHD, W1, 40)
    buy(client, SRS, W1, 20)
    oid = order(client, 50)
    truck(client, oid, W1, 50)
    ids = [state(client)["trucks"][0]["truck_id"]]
    post(client, "trucks/load", truck_ids=ids)
    with db.db_session() as conn:
        conn.execute("DELETE FROM st_truck_lots")
    assert post(client, "trucks/undo", truck_ids=ids).status_code == 200
    assert on_hand(client, W1, SHD) == 40 and on_hand(client, W1, SRS) == 20


def test_order_can_be_changed_or_cancelled_until_a_truck_is_loaded(client):
    buy(client, SRS, W1, 100)
    oid = order(client, 50)
    body = dict(company_id=SRS, customer_name="Kokila", product_id=P, order_date="2026-12-24",
                sources=[{"warehouse_id": W1, "quantity": 60}])
    change = lambda **extra: client.put(f"/api/stock-flow/orders/{oid}", json={**body, **extra})
    assert truck(client, oid, W1, 50).status_code == 200

    assert change(quantity=60).status_code == 200  # planned truck is removed
    result = state(client)["orders"][0]
    assert (result["quantity"], result["unassigned"], state(client)["trucks"]) == (60, 60, [])

    assert truck(client, oid, W1, 60).status_code == 200
    assert change(quantity=60, customer_name="Ravi").status_code == 200  # only the name: truck stays
    assert len(state(client)["trucks"]) == 1
    too_much = [{"warehouse_id": W1, "quantity": 101}]
    assert change(quantity=101, sources=too_much).status_code == 400
    assert len(state(client)["trucks"]) == 1  # nothing was lost by the refused change

    ids = [state(client)["trucks"][0]["truck_id"]]
    assert post(client, "trucks/load", truck_ids=ids).status_code == 200
    assert change(quantity=40).status_code == 400
    assert post(client, f"orders/{oid}/cancel").status_code == 400

    second = order(client, 10)
    assert truck(client, second, W1, 10).status_code == 200
    assert post(client, f"orders/{second}/cancel").status_code == 200
    assert [t["order_id"] for t in state(client)["trucks"]] == [oid]


def test_driver_name_and_phone_are_kept_on_each_truck(client):
    buy(client, SRS, W1, 100)
    oid = order(client, 50)
    add = lambda phone: post(client, f"orders/{oid}/trucks", trucks=[
        {"warehouse_id": W1, "truck_no": "tn01", "quantity": 25, "driver_name": " Kumar ", "driver_phone": phone}])
    assert add("abc").status_code == 400 and state(client)["trucks"] == []
    assert add("98765 43210").status_code == 200
    truck_row = lambda: state(client)["trucks"][0]
    assert (truck_row()["driver_name"], truck_row()["driver_phone"]) == ("Kumar", "98765 43210")

    url = f"/api/stock-flow/trucks/{truck_row()['truck_id']}/driver"
    assert client.put(url, json={"driver_name": "Ravi", "driver_phone": "+91 90000 11111"}).status_code == 200
    assert truck_row()["driver_name"] == "Ravi"
    assert client.put(url, json={"driver_phone": "12"}).status_code == 400
    assert truck(client, oid, W1, 10).status_code == 200  # a driver is optional
