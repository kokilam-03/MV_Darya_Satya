"""Setup screen: products, warehouses, suppliers, companies and customers."""
from __future__ import annotations

from fastapi import APIRouter, HTTPException

from .db import db_session

router = APIRouter(prefix="/api/master-data", tags=["master-data"])


@router.get("")
def list_master_data():
    with db_session() as conn:
        return {
            kind: [dict(r) for r in conn.execute(f"SELECT * FROM wm_{kind} ORDER BY name")]
            for kind in ("products", "warehouses", "suppliers", "companies", "customers")
        }


@router.post("/{kind}")
def api_create_master_data(kind: str, payload: dict):
    import uuid as uuid_module

    allowed = {"products", "warehouses", "suppliers", "companies", "customers"}
    if kind not in allowed:
        raise HTTPException(status_code=404, detail="Unknown master-data type.")
    with db_session() as conn:
        try:
            if kind == "products":
                code = str(payload.get("code", "")).strip()
                name = str(payload.get("name", "")).strip()
                if not code or not name:
                    raise HTTPException(status_code=400, detail="Product code and name are required.")
                conn.execute(
                    """
                    INSERT INTO wm_products
                    (product_id, code, name, category, hsn_code, gst_rate, price, low_stock)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (str(uuid_module.uuid4()), code, name, payload.get("category") or "",
                     payload.get("hsn_code") or "", float(payload.get("gst_rate") or 0),
                     float(payload.get("price") or 0), float(payload.get("low_stock") or 0)),
                )
            elif kind == "warehouses":
                code = str(payload.get("code", "")).strip()
                name = str(payload.get("name", "")).strip()
                if not code or not name:
                    raise HTTPException(status_code=400, detail="Warehouse code and name are required.")
                conn.execute(
                    "INSERT INTO wm_warehouses (warehouse_id, code, name) VALUES (?, ?, ?)",
                    (str(uuid_module.uuid4()), code, name),
                )
            elif kind == "suppliers":
                name = str(payload.get("name", "")).strip()
                if not name:
                    raise HTTPException(status_code=400, detail="Supplier name is required.")
                conn.execute(
                    """
                    INSERT INTO wm_suppliers (supplier_id, name, address, gstin)
                    VALUES (?, ?, ?, ?)
                    """,
                    (str(uuid_module.uuid4()), name, payload.get("address") or "",
                     payload.get("gstin") or ""),
                )
            elif kind == "companies":
                code = str(payload.get("code", "")).strip()
                name = str(payload.get("name", "")).strip()
                if not code or not name:
                    raise HTTPException(status_code=400, detail="Company code and name are required.")
                invoice_series = str(payload.get("invoice_series", "")).strip() or code
                conn.execute(
                    """
                    INSERT INTO wm_companies
                    (company_id, code, name, address, gstin, invoice_series)
                    VALUES (?, ?, ?, ?, ?, ?)
                    """,
                    (str(uuid_module.uuid4()), code, name, payload.get("address") or "",
                     payload.get("gstin") or "", invoice_series),
                )
            else:
                code = str(payload.get("code", "")).strip()
                name = str(payload.get("name", "")).strip()
                if not code or not name:
                    raise HTTPException(status_code=400, detail="Customer code and name are required.")
                conn.execute(
                    """
                    INSERT INTO wm_customers
                    (customer_id, code, name, address, gstin)
                    VALUES (?, ?, ?, ?, ?)
                    """,
                    (str(uuid_module.uuid4()), code, name, payload.get("address") or "",
                     payload.get("gstin") or ""),
                )
        except HTTPException:
            raise
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"Unable to save {kind[:-1]}: {exc}")
    return {"status": "created"}


@router.put("/{kind}/{record_id}")
def api_update_master_data(kind: str, record_id: str, payload: dict):
    tables = {
        "products": ("wm_products", "product_id", {
            "code": "code", "name": "name", "category": "category",
            "hsn_code": "hsn_code", "gst_rate": "gst_rate",
            "price": "price", "low_stock": "low_stock",
        }),
        "warehouses": ("wm_warehouses", "warehouse_id", {"code": "code", "name": "name"}),
        "suppliers": ("wm_suppliers", "supplier_id", {"name": "name", "address": "address", "gstin": "gstin"}),
        "companies": ("wm_companies", "company_id", {
            "code": "code", "name": "name", "address": "address",
            "gstin": "gstin", "invoice_series": "invoice_series",
        }),
        "customers": ("wm_customers", "customer_id", {
            "code": "code", "name": "name", "address": "address", "gstin": "gstin",
        }),
    }
    if kind not in tables:
        raise HTTPException(status_code=404, detail="Unknown master-data type.")
    table, id_column, fields = tables[kind]
    updates = []
    params = []
    for request_field, db_field in fields.items():
        if request_field not in payload:
            continue
        value = payload[request_field]
        if request_field in {"gst_rate", "price", "low_stock"}:
            value = float(value or 0)
        elif isinstance(value, str):
            value = value.strip()
        updates.append(f"{db_field} = ?")
        params.append(value)
    if not updates:
        raise HTTPException(status_code=400, detail="No editable fields supplied.")
    params.append(record_id)
    with db_session() as conn:
        cur = conn.execute(
            f"UPDATE {table} SET {', '.join(updates)} WHERE {id_column} = ?",
            params,
        )
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Record not found.")
    return {"status": "updated"}
