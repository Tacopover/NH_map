"""NH Map API. Run with: uvicorn app.main:app --reload (from services/api)."""
from __future__ import annotations

import os

from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles

DATA_DIR = os.environ.get("NH_DATA_DIR", os.path.abspath(os.path.join(os.path.dirname(__file__), "../../../data")))
os.makedirs(os.path.join(DATA_DIR, "files"), exist_ok=True)

app = FastAPI(title="NH Map API")


@app.get("/api/health")
def health() -> dict:
    return {"status": "ok"}


# Converted tilesets and viewer files, e.g. /files/models/<id>/tileset.json
app.mount("/files", StaticFiles(directory=os.path.join(DATA_DIR, "files")), name="files")
