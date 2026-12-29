"""JSON shapes sent to the frontend (camelCase)."""
from __future__ import annotations

import json

from . import config
from .jobs import ACTIVE_STATES
from .models import Building, Element, IfcModel


def building_status(building: Building, models: list[IfcModel]) -> str:
    if any(m.status in ACTIVE_STATES for m in models):
        return "processing"
    if models and all(m.status == "error" for m in models):
        return "error"
    if building.placement_source is None:
        return "needs_placement"
    if any(m.status == "error" for m in models):
        return "error"
    return "placed"


def placement(building: Building) -> dict | None:
    if building.placement_source is None:
        return None
    return {
        "rdX": building.rd_x,
        "rdY": building.rd_y,
        "napZ": building.nap_z,
        "rotationDeg": building.rotation_deg,
        "source": building.placement_source,
        "geoidOffset": building.geoid_offset,
        "geoidExact": building.geoid_exact,
    }


def model_json(m: IfcModel) -> dict:
    done = m.status == "done"
    url = config.model_files_url(m.id)
    return {
        "id": m.id,
        "buildingId": m.building_id,
        "fileName": m.file_name,
        "fileSize": m.file_size,
        "status": m.status,
        "error": m.error,
        "schema": m.ifc_schema,
        "projectName": m.project_name,
        "discipline": m.discipline,
        "georefSource": m.georef_source,
        "georeference": json.loads(m.georef_json) if m.georef_json else None,
        "storeys": json.loads(m.storeys_json) if m.storeys_json else [],
        "grossFloorArea": m.gross_floor_area,
        "elementCount": m.element_count,
        "shellElementCount": m.shell_element_count,
        "tilesBytes": m.tiles_bytes,
        "footprint": json.loads(m.footprint_json) if m.footprint_json else None,
        "bounds": json.loads(m.bounds_json) if m.bounds_json else None,
        "processingSeconds": m.processing_seconds,
        "offset": {"x": m.offset_x, "y": m.offset_y, "z": m.offset_z, "rotationDeg": m.offset_rotation_deg},
        "tilesetUrl": f"{url}/tileset.json" if done else None,
        "fragUrl": f"{url}/model.frag" if done and m.frag_status == "done" else None,
        # running | done | error; null while the file itself is still being processed
        "viewerStatus": (m.frag_status or "error") if done else None,
        "viewerError": m.frag_error,
    }


def model_layer(m: IfcModel) -> dict:
    """What the map needs to draw one file."""
    done = m.status == "done"
    return {
        "id": m.id,
        "fileName": m.file_name,
        "status": m.status,
        "discipline": m.discipline,
        "tilesetUrl": f"{config.model_files_url(m.id)}/tileset.json" if done else None,
        "offset": {"x": m.offset_x, "y": m.offset_y, "z": m.offset_z, "rotationDeg": m.offset_rotation_deg},
        # Outline seen from above (metres around the building origin), to clip PDOK buildings.
        "footprint": json.loads(m.footprint_json) if done and m.footprint_json else None,
    }


def building_summary(b: Building, models: list[IfcModel]) -> dict:
    ordered = sorted(models, key=lambda m: m.created_at)
    return {
        "id": b.id,
        "name": b.name,
        "status": building_status(b, models),
        "fileCount": len(models),
        "placement": placement(b),
        "layers": [model_layer(m) for m in ordered],
    }


def building_detail(b: Building, models: list[IfcModel]) -> dict:
    return {
        **building_summary(b, models),
        "nameIsAuto": b.name_is_auto,
        "origin": None if b.origin_x is None else [b.origin_x, b.origin_y, b.origin_z],
        "models": [model_json(m) for m in sorted(models, key=lambda m: m.created_at)],
    }


def element_json(e: Element) -> dict:
    data = json.loads(e.data_json)
    return {
        "globalId": e.global_id,
        "modelId": e.model_id,
        "ifcClass": e.ifc_class,
        "name": e.name,
        "typeName": e.type_name,
        "storey": e.storey,
        "attributes": data.get("attributes", {}),
        "psets": data.get("psets", {}),
    }
