"""FastAPI application entrypoint.

uvicorn app.main:app --reload
"""

import logging

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from app.config import get_settings
from app.routers import analytics, datasets, meta

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")

settings = get_settings()
app = FastAPI(
    title="HeatIQ API",
    version="0.1.0",
    description="Thermal recovery analytics for data centers.",
)

# CORS only matters in dev, where Vite (port 5173) and the API (8000) are
# different origins. In production the API serves the built frontend from the
# same origin, so the browser never makes a cross-origin call.
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(meta.router)
app.include_router(datasets.router)
app.include_router(analytics.router)

# --- Serve the React build in production ------------------------------------
# One container serving both API and static files is the simplest possible
# Azure Container Apps deployment: one image, one URL, no CORS, one thing to
# scale. Split them later only if you have a reason (e.g. a CDN).
if settings.static_dir.exists():
    app.mount("/assets", StaticFiles(directory=settings.static_dir / "assets"), name="assets")

    @app.get("/{full_path:path}", include_in_schema=False)
    def spa(full_path: str) -> FileResponse:
        # Single-page-app fallback: /dashboard, /forecast etc. are React
        # Router routes, not files. Return index.html and let React route.
        candidate = settings.static_dir / full_path
        if full_path and candidate.is_file() and settings.static_dir in candidate.resolve().parents:
            return FileResponse(candidate)
        return FileResponse(settings.static_dir / "index.html")
