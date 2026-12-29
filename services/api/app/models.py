"""Database tables. See docs/poc-plan.md, 'Data model'."""
from __future__ import annotations

import uuid
from datetime import UTC, datetime

from sqlmodel import Field, SQLModel


def new_id() -> str:
    return uuid.uuid4().hex[:12]


def now() -> datetime:
    return datetime.now(UTC)


class Building(SQLModel, table=True):
    id: str = Field(default_factory=new_id, primary_key=True)
    name: str
    # True while the name comes from the IFC; editing it makes it False.
    name_is_auto: bool = True
    created_at: datetime = Field(default_factory=now)

    # Where the building's engineering origin sits on the map (RD New / NAP).
    rd_x: float | None = None
    rd_y: float | None = None
    nap_z: float | None = None
    rotation_deg: float | None = None  # clockwise from RD grid north
    placement_source: str | None = None  # map_conversion | rd_coordinates | site_latlon | manual
    geoid_offset: float | None = None  # ellipsoidal height - NAP at the placement
    geoid_exact: bool = False

    # Point in IFC engineering coordinates (metres) that is the tilesets' local origin.
    # Shared by all files of the building so they stay aligned.
    origin_x: float | None = None
    origin_y: float | None = None
    origin_z: float | None = None


class IfcModel(SQLModel, table=True):
    id: str = Field(default_factory=new_id, primary_key=True)
    building_id: str = Field(foreign_key="building.id", index=True, ondelete="CASCADE")
    file_name: str
    file_size: int = 0
    created_at: datetime = Field(default_factory=now)

    # queued -> reading -> geometry -> tiles -> viewer -> done | error
    status: str = "queued"
    error: str | None = None

    ifc_schema: str | None = None
    project_name: str | None = None
    discipline: str | None = None
    georef_source: str | None = None
    georef_json: str | None = None  # the IFC's own georeference, for "reset"
    storeys_json: str | None = None
    gross_floor_area: float | None = None
    element_count: int | None = None
    shell_element_count: int | None = None
    tiles_bytes: int | None = None
    frag_status: str | None = None  # viewer file: running | done | error
    frag_error: str | None = None  # why the viewer file could not be made, for the user
    footprint_json: str | None = None  # convex hull [[x, y], ...] in metres around the origin
    bounds_json: str | None = None  # [[minx,miny,minz],[maxx,maxy,maxz]] around the origin
    processing_seconds: float | None = None

    # Nudge of this file relative to the building, in the building's own axes (x along the
    # building's rotated east axis, y along its north axis), so it turns with the building.
    offset_x: float = 0.0
    offset_y: float = 0.0
    offset_z: float = 0.0
    offset_rotation_deg: float = 0.0


class Element(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    model_id: str = Field(foreign_key="ifcmodel.id", index=True, ondelete="CASCADE")
    global_id: str = Field(index=True)
    ifc_class: str
    name: str | None = None
    type_name: str | None = None
    storey: str | None = None
    data_json: str = "{}"  # {"attributes": {...}, "psets": {...}}
