"""NH Map API. Run with: uvicorn app.main:app --reload (from services/api)."""
from __future__ import annotations

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.staticfiles import StaticFiles

from . import config, jobs
from .db import init_db
from .geo import grids_available
from .pipeline.glb import HAVE_MESHOPT
from .routes import buildings, geo, models

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("nh")


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    if not grids_available():
        log.warning("NSGI grids missing: run python tools/data/fetch_proj_grids.py for exact NAP heights")
    if not HAVE_MESHOPT:
        log.warning("meshoptimizer not installed: model tiles are written uncompressed (larger downloads)")
    if not config.viewer_converter_installed():
        log.warning('Viewer files cannot be made: run "npm install" in the tools/frag folder')
    jobs.resume_pending()
    yield


app = FastAPI(title="NH Map API", lifespan=lifespan)
# glTF and JSON compress well (~2-3x); a CDN does this in production.
app.add_middleware(GZipMiddleware, minimum_size=1024)
app.include_router(buildings.router)
app.include_router(models.router)
app.include_router(geo.router)


@app.get("/api/health")
def health() -> dict:
    return {"status": "ok", "grids": grids_available(), "compression": HAVE_MESHOPT,
            "viewerFiles": config.viewer_converter_installed()}


# Converted tilesets and viewer files, e.g. /files/models/<id>/tileset.json
app.mount("/files", StaticFiles(directory=config.FILES_DIR), name="files")
