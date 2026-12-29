from __future__ import annotations

import logging
import os
import shutil
from typing import Literal

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from pydantic import BaseModel, Field
from sqlmodel import Session, select

from .. import config, jobs
from ..db import get_session
from ..geo import nap_to_ellipsoid_offset
from ..models import Building, IfcModel
from ..serializers import building_detail, building_summary, model_json

log = logging.getLogger("nh")
router = APIRouter(prefix="/api/buildings", tags=["buildings"])


class BuildingCreate(BaseModel):
    name: str | None = None


class PlacementIn(BaseModel):
    rdX: float
    rdY: float
    napZ: float
    rotationDeg: float = 0.0
    # "manual" unless the client put the building back on a file's own georeference.
    source: Literal["manual", "map_conversion", "rd_coordinates", "site_latlon"] = "manual"


class BuildingPatch(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    placement: PlacementIn | None = None


def _models(s: Session, building_id: str) -> list[IfcModel]:
    return list(s.exec(select(IfcModel).where(IfcModel.building_id == building_id)))


def _get(s: Session, building_id: str) -> Building:
    building = s.get(Building, building_id)
    if building is None:
        raise HTTPException(404, "Building not found")
    return building


@router.get("")
def list_buildings(s: Session = Depends(get_session)) -> list[dict]:
    buildings = s.exec(select(Building)).all()
    models = s.exec(select(IfcModel)).all()
    by_building: dict[str, list[IfcModel]] = {}
    for m in models:
        by_building.setdefault(m.building_id, []).append(m)
    return [building_summary(b, by_building.get(b.id, [])) for b in buildings]


@router.post("", status_code=201)
def create_building(body: BuildingCreate, s: Session = Depends(get_session)) -> dict:
    name = (body.name or "").strip()
    building = Building(name=name or "New building", name_is_auto=not name)
    s.add(building)
    s.commit()
    s.refresh(building)
    return building_detail(building, [])


@router.get("/{building_id}")
def get_building(building_id: str, s: Session = Depends(get_session)) -> dict:
    building = _get(s, building_id)
    return building_detail(building, _models(s, building_id))


@router.patch("/{building_id}")
def update_building(building_id: str, body: BuildingPatch, s: Session = Depends(get_session)) -> dict:
    building = _get(s, building_id)
    if body.name is not None:
        building.name = body.name.strip()
        building.name_is_auto = False
    if body.placement is not None:
        p = body.placement
        building.rd_x, building.rd_y, building.nap_z, building.rotation_deg = p.rdX, p.rdY, p.napZ, p.rotationDeg
        building.placement_source = p.source
        building.geoid_offset, building.geoid_exact = nap_to_ellipsoid_offset(p.rdX, p.rdY)
    s.add(building)
    s.commit()
    s.refresh(building)
    return building_detail(building, _models(s, building_id))


@router.delete("/{building_id}", status_code=204)
def delete_building(building_id: str, s: Session = Depends(get_session)) -> None:
    building = _get(s, building_id)
    for m in _models(s, building_id):
        _remove_model_files(m.id)
        s.delete(m)
    s.delete(building)
    s.commit()


@router.post("/{building_id}/models", status_code=201)
def upload_models(
    building_id: str,
    files: list[UploadFile] = File(...),
    s: Session = Depends(get_session),
) -> list[dict]:
    _get(s, building_id)
    created = []
    for upload in files:
        name = os.path.basename(upload.filename or "model.ifc")
        if not name.lower().endswith(".ifc"):
            raise HTTPException(400, f"{name} is not an .ifc file")
        model = IfcModel(building_id=building_id, file_name=name)
        dest = config.upload_path(model.id)
        size = 0
        with open(dest, "wb") as fh:
            while chunk := upload.file.read(1024 * 1024):
                size += len(chunk)
                if size > config.MAX_UPLOAD_BYTES:
                    fh.close()
                    os.remove(dest)
                    raise HTTPException(413, f"{name} is larger than {config.MAX_UPLOAD_BYTES // 2**20} MB")
                fh.write(chunk)
        model.file_size = size
        s.add(model)
        s.commit()
        s.refresh(model)
        created.append(model)
    for model in created:
        jobs.enqueue(model.id)
    return [model_json(m) for m in created]


@router.post("/{building_id}/viewer-files", status_code=202)
def retry_viewer_files(building_id: str, s: Session = Depends(get_session)) -> dict:
    """Make the missing viewer files of this building again, from the uploaded IFC files."""
    building = _get(s, building_id)
    retry = [m for m in _models(s, building_id) if m.status == "done" and m.frag_status not in ("done", "running")]
    for m in retry:
        m.frag_status, m.frag_error = "running", None
        s.add(m)
    s.commit()
    for m in retry:
        jobs.enqueue_viewer_file(m.id)
    return building_detail(building, _models(s, building_id))


def _remove_model_files(model_id: str) -> None:
    shutil.rmtree(config.model_files_dir(model_id), ignore_errors=True)
    try:
        os.remove(config.upload_path(model_id))
    except FileNotFoundError:
        pass
    except OSError as e:  # e.g. Windows: file still open elsewhere
        log.warning("could not remove %s: %s", config.upload_path(model_id), e)
