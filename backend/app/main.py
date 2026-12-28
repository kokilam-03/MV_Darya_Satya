from __future__ import annotations

from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from .db import db_session, init_db
from .export import router as export_router
from .master_data import router as master_data_router
from .stock import init_stock, router as stock_router


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    with db_session() as conn:
        init_stock(conn)
    yield


app = FastAPI(title="Darya Stock API", version="2.0.0", lifespan=lifespan)
app.include_router(master_data_router)
app.include_router(stock_router)
app.include_router(export_router)

# Serve the built frontend (run "npm run build" first).
FRONTEND_DIST = Path(__file__).resolve().parents[2] / "frontend" / "dist"
if FRONTEND_DIST.exists():
    app.mount("/assets", StaticFiles(directory=str(FRONTEND_DIST / "assets")), name="assets")

    @app.get("/{full_path:path}")
    def serve_spa(full_path: str):
        if full_path.startswith("api/"):
            raise HTTPException(status_code=404, detail="API route not found")
        target = (FRONTEND_DIST / full_path).resolve()
        if target.is_relative_to(FRONTEND_DIST) and target.is_file():
            return FileResponse(str(target))
        return FileResponse(str(FRONTEND_DIST / "index.html"))
