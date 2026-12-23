# MV DARYA SATYA — Yellow Peas Arrival, Delivery & Stock Intelligence Dashboard

Enterprise business intelligence web application built strictly to the **MV DARYA SATYA Project Requirements & Development Specification (v1.0)**.

## Technology Stack

- **Frontend:** React 19, TypeScript, Vite 8, Tailwind CSS v4, Recharts 3, Lucide Icons
- **Backend:** Python 3.14, FastAPI, Uvicorn, Pydantic v2
- **Excel Processing:** `openpyxl` (dual-pass formula + cached value inspection and merged-cell extraction) + `pandas`
- **Database:** SQLite star-schema & staging audit persistence (`import_audit`, `fact_arrival`, `fact_delivery`, `fact_stock_movement`, `dim_date`, `dim_party`, `dim_truck`, `dim_warehouse`, `sheet_footer_summary`, `validation_issue`, `audit_log`)
- **Automated Testing:** `pytest` + FastAPI `TestClient`

## Governance & Operational Modes

1. **Canonical Source Mode (`warehouse_tabs` vs `overall`)** — prevents double-counting `Overall` (827 rows / 27,144.96 MT) with warehouse sheets (`New SRS -3`, `New SRS -1A`, `Old SRS -1A` = 828 rows / 27,146.33 MT), while flagging the 1.37 MT cross-sheet difference.
2. **Date Resolution Mode (`strict_raw` vs `approved_merge`)** — treats blank Excel cells inside vertically merged date ranges as missing by default (`strict_raw`, excluding them from dated trend charts per UAT rules) or applies the explicitly approved Excel unmerge rule (`approved_merge`), while always preserving raw invalid values such as `'22-10-20225'`.
3. **Unit Confirmation Governance** — preserves delivery `NET WEIGHT` as unconfirmed numeric until formally signed off as `MT` in Governance Settings; flags footer unit conflicts (`0.860 KGS` vs `MT` in `New SRS -1A`).
4. **Role View Modes (`Administrator`, `Management`, `Operations`, `Accounts / Stock`)** — enforces upload/threshold permissions and financial ledger value visibility.

## Running Locally

### 1. Backend API (serves both `/api/*` and the built React SPA)
```powershell
cd backend
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

### 2. Frontend Development Server (optional hot reload)
```powershell
cd frontend
npm run dev
```

### 3. Production Frontend Build
```powershell
cd frontend
npm run build
```

### 4. Automated UAT Test Suite
```powershell
cd backend
python -m pytest -v tests/test_etl_and_api.py
```
