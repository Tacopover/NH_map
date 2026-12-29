"""Background processing of uploaded IFC files.

One worker thread handles files one at a time, so processing a big model never starves
the API and files of the same building see each other's results (shared origin).
"""
from __future__ import annotations

import json
import logging
import os
import re
import shutil
import subprocess
import time
import traceback
from concurrent.futures import ThreadPoolExecutor
from dataclasses import asdict

import ifcopenshell
import numpy as np
from sqlmodel import Session, delete, select

from . import config
from .db import engine
from .geo import nap_to_ellipsoid_offset
from .models import Building, Element, IfcModel
from .pipeline.convert import default_origin, footprint, write_tiles
from .pipeline.extract import georeference_from_coordinates, iter_elements, read_metadata
from .pipeline.geometry import bounds, iter_element_meshes
from .pipeline.lod import shell_global_ids

log = logging.getLogger("nh.jobs")
_executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="ifc-worker")

ACTIVE_STATES = ("queued", "reading", "geometry", "tiles", "viewer")


def enqueue(model_id: str) -> None:
    _executor.submit(_run, model_id)


def resume_pending() -> None:
    """Re-queue files that were waiting or half-done when the server stopped."""
    with Session(engine) as s:
        for model in s.exec(select(IfcModel).where(IfcModel.status.in_(ACTIVE_STATES))):
            model.status = "queued"
            s.add(model)
            s.commit()
            enqueue(model.id)
        waiting = select(IfcModel.id).where(IfcModel.status == "done", IfcModel.frag_status == "running")
        for model_id in s.exec(waiting).all():
            enqueue_viewer_file(model_id)


def _set_status(model_id: str, status: str, **fields) -> None:
    with Session(engine) as s:
        model = s.get(IfcModel, model_id)
        if model is None:
            raise LookupError("model was deleted")
        model.status = status
        for k, v in fields.items():
            setattr(model, k, v)
        s.add(model)
        s.commit()


def _run(model_id: str) -> None:
    started = time.time()
    try:
        process_model(model_id)
        _set_status(model_id, "done", processing_seconds=round(time.time() - started, 1))
    except LookupError:
        log.info("model %s deleted during processing", model_id)
    except Exception as exc:  # noqa: BLE001 - report any failure on the file
        log.error("processing %s failed:\n%s", model_id, traceback.format_exc())
        try:
            _set_status(model_id, "error", error=str(exc) or exc.__class__.__name__)
        except LookupError:
            pass


def process_model(model_id: str) -> None:
    path = config.upload_path(model_id)

    # 1. Metadata and properties
    _set_status(model_id, "reading")
    with Session(engine) as s:
        file_name = s.get(IfcModel, model_id).file_name
    ifc = ifcopenshell.open(path)
    meta = read_metadata(ifc, file_name)
    with Session(engine) as s:
        s.exec(delete(Element).where(Element.model_id == model_id))
        rows = [
            Element(
                model_id=model_id, global_id=e.global_id, ifc_class=e.ifc_class, name=e.name,
                type_name=e.type_name, storey=e.storey,
                data_json=json.dumps({"attributes": e.attributes, "psets": e.psets}, default=str),
            )
            for e in iter_elements(ifc)
        ]
        s.add_all(rows)
        model = s.get(IfcModel, model_id)
        model.ifc_schema = meta.schema
        model.project_name = meta.project_name
        model.discipline = model.discipline or meta.discipline
        model.storeys_json = json.dumps([asdict(st) for st in meta.storeys])
        model.gross_floor_area = meta.gross_floor_area
        building = s.get(Building, model.building_id)
        if building.name_is_auto and meta.project_name:
            building.name = meta.project_name
        s.add_all([model, building])
        s.commit()

    # 2. Geometry
    _set_status(model_id, "geometry")
    meshes = list(iter_element_meshes(ifc))
    if not meshes:
        raise ValueError("The IFC file contains no 3D geometry")
    lo, hi = bounds(meshes)
    georef = meta.georeference or georeference_from_coordinates(lo, hi)

    with Session(engine) as s:
        model = s.get(IfcModel, model_id)
        building = s.get(Building, model.building_id)
        if building.origin_x is None:
            o = default_origin(lo, hi)
            building.origin_x, building.origin_y, building.origin_z = (float(v) for v in o)
        origin = np.array([building.origin_x, building.origin_y, building.origin_z])
        if georef:
            model.georef_source = georef.source
            rd_x, rd_y, nap_z = georef.to_map(*origin)
            model.georef_json = json.dumps({
                "rdX": round(rd_x, 3), "rdY": round(rd_y, 3), "napZ": round(nap_z, 3),
                "rotationDeg": round(-georef.x_axis_angle_deg, 6),
            })
            # The first georeferenced file places the building, unless someone placed it by hand.
            if building.placement_source is None:
                building.rd_x, building.rd_y, building.nap_z = rd_x, rd_y, nap_z
                building.rotation_deg = -georef.x_axis_angle_deg
                building.placement_source = georef.source
                building.geoid_offset, building.geoid_exact = nap_to_ellipsoid_offset(rd_x, rd_y)
        model.element_count = len(meshes)
        s.add_all([model, building])
        s.commit()

    # 3. Map tiles
    _set_status(model_id, "tiles")
    out_dir = config.model_files_dir(model_id)
    shutil.rmtree(out_dir, ignore_errors=True)
    stats = write_tiles(meshes, shell_global_ids(ifc), origin, out_dir)
    _set_status(
        model_id, "viewer",
        shell_element_count=stats["shell_elements"],
        tiles_bytes=stats["bytes"],
        bounds_json=json.dumps(stats["bounds_local"]),
        footprint_json=json.dumps(footprint(meshes, origin)),
    )
    del meshes, ifc

    # 4. Fragments for the detail viewer (failure here does not fail the file)
    make_viewer_file(model_id, "viewer")


def make_viewer_file(model_id: str, status: str) -> None:
    """Convert the IFC to a .frag file. `status` is what the file itself keeps meanwhile."""
    _set_status(model_id, status, frag_status="running", frag_error=None)
    out_dir = config.model_files_dir(model_id)
    os.makedirs(out_dir, exist_ok=True)
    try:
        subprocess.run(
            [config.NODE, config.FRAG_CONVERTER, config.upload_path(model_id), os.path.join(out_dir, "model.frag")],
            check=True, capture_output=True, encoding="utf-8", errors="replace", timeout=60 * 30,
        )
    except (subprocess.SubprocessError, OSError) as exc:
        stderr = getattr(exc, "stderr", None) or ""
        log.warning("viewer file for %s failed: %s\n%s", model_id, exc, stderr[-2000:])
        _set_status(model_id, status, frag_status="error", frag_error=_viewer_error(exc, stderr))
    else:
        _set_status(model_id, status, frag_status="done")


def _viewer_error(exc: Exception, stderr: str) -> str:
    """What went wrong, in words that help the user fix it."""
    if isinstance(exc, FileNotFoundError):
        return "Node.js was not found. Install it, then restart the API."
    if "ERR_MODULE_NOT_FOUND" in stderr:
        return 'The viewer converter is not installed. Run "npm install" in the tools/frag folder.'
    if isinstance(exc, subprocess.TimeoutExpired):
        return "The conversion took more than 30 minutes."
    if "heap out of memory" in stderr:
        return "The conversion ran out of memory."
    # Node prints the reason as "SomeError: message", above the stack trace.
    reason = next((line.strip() for line in stderr.splitlines() if re.match(r"\s*\w*Error\b.*: ", line)), None)
    return (reason or str(exc))[:300]


def enqueue_viewer_file(model_id: str) -> None:
    """Make only the viewer file (again); the file stays on the map meanwhile."""
    _executor.submit(_run_viewer_file, model_id)


def _run_viewer_file(model_id: str) -> None:
    try:
        make_viewer_file(model_id, "done")
    except LookupError:
        log.info("model %s deleted during processing", model_id)
    except Exception:  # noqa: BLE001 - never leave it "running"
        log.error("viewer file for %s failed:\n%s", model_id, traceback.format_exc())
        _set_status(model_id, "done", frag_status="error", frag_error="Unexpected error, see the API window.")
