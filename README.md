# Darya Stock

Warehouse stock app for SRS and Shadiram. All quantities are in MT.

## Start

```powershell
.\start_dashboard.ps1
```

Then open http://127.0.0.1:8000. Press Ctrl+C to stop.

## First time on a new computer

Install Python and Node.js, then:

```powershell
pip install -r backend/requirements.txt
cd frontend
npm install
npm run build
cd ..
```

Run `npm run build` again after changing anything in `frontend`.

## How stock works

1. **Stock in:** record which company bought the product and which warehouse holds it.
2. **Transfer:** move stock between warehouses.
3. **Orders:** enter the company, customer and quantity. No approval is needed.
4. **Dispatch:** add trucks, each loading from one warehouse, then confirm loaded and delivered.

Stock reduces when a truck is marked loaded, oldest purchase first (FIFO). Warehouses chosen on an order are held for it. An order is accepted even when stock is short, after a warning; the balance stays pending.

Data is saved in `backend/data/darya_satya.db`. Back up that file.

## Tests

```powershell
cd backend
python -m pytest
```
