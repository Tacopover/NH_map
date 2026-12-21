"""Read metadata, georeferencing, storeys and properties from an IFC file."""
from __future__ import annotations

import math
import os
import re
from dataclasses import dataclass, field

import ifcopenshell
import ifcopenshell.util.element as uel
import ifcopenshell.util.placement as upl
import ifcopenshell.util.unit as uunit

# Names exporters fill in when the user didn't.
PLACEHOLDER_NAMES = {"", "project name", "project number", "default", "unnamed", "untitled", "project", "0001"}

# RD New and RD New + NAP height.
RD_CRS_CODES = {"28992", "7415"}
# Plausible RD New coordinates (the Netherlands plus some margin).
RD_X_RANGE = (-7_000, 300_000)
RD_Y_RANGE = (289_000, 629_000)
NL_LON_RANGE = (3.2, 7.3)
NL_LAT_RANGE = (50.7, 53.7)

DISCIPLINE_PATTERNS = [
    ("Architecture", r"(^|[_\-. ])(arch|archi|architect|architectuur|bouwkund|bk|ark)"),
    ("Structure", r"(^|[_\-. ])(str|struct|constr|constructie|co|cn)([_\-. ]|$)|structural|constructie"),
    ("MEP", r"(mep|hvac|mech|mechanical|plumb|sanitair|install|w-?inst|e-?inst|elektr|electric|klimaat|ventilat|sprinkler)"),
]


@dataclass
class Georeference:
    """How the IFC's engineering coordinates map to RD New / NAP."""

    source: str  # map_conversion | rd_coordinates | site_latlon
    # Map coordinates of the engineering origin (0,0,0), in metres
    eastings: float
    northings: float
    height: float
    # Counter-clockwise angle (degrees) of the engineering X axis relative to map east
    x_axis_angle_deg: float = 0.0
    # Metres per engineering unit as applied by the map conversion
    scale: float = 1.0

    def to_map(self, x: float, y: float, z: float) -> tuple[float, float, float]:
        """Engineering coordinates (metres) -> RD x, RD y, NAP height."""
        a = math.radians(self.x_axis_angle_deg)
        s = self.scale
        return (
            self.eastings + s * (x * math.cos(a) - y * math.sin(a)),
            self.northings + s * (x * math.sin(a) + y * math.cos(a)),
            self.height + z,
        )


@dataclass
class StoreyInfo:
    global_id: str
    name: str
    elevation: float | None  # metres


@dataclass
class ElementInfo:
    global_id: str
    ifc_class: str
    name: str | None
    type_name: str | None
    storey: str | None
    attributes: dict
    psets: dict


@dataclass
class IfcMetadata:
    schema: str
    project_name: str
    length_unit_scale: float  # metres per project length unit
    discipline: str | None
    storeys: list[StoreyInfo] = field(default_factory=list)
    georeference: Georeference | None = None
    gross_floor_area: float | None = None
    warnings: list[str] = field(default_factory=list)


def _clean(text) -> str:
    return (text or "").strip()


def project_name(ifc: ifcopenshell.file, file_path: str) -> str:
    """Best human name: Revit puts the number in Name and the title in LongName."""
    candidates = []
    for project in ifc.by_type("IfcProject")[:1]:
        candidates += [_clean(project.LongName), _clean(project.Name)]
    for building in ifc.by_type("IfcBuilding")[:1]:
        candidates += [_clean(getattr(building, "LongName", None)), _clean(building.Name)]
    for name in candidates:
        if name.lower() not in PLACEHOLDER_NAMES and not re.fullmatch(r"[\d.\-_ ]+", name):
            return name
    return os.path.splitext(os.path.basename(file_path))[0]


def guess_discipline(file_name: str) -> str | None:
    stem = os.path.splitext(os.path.basename(file_name))[0].lower()
    for discipline, pattern in DISCIPLINE_PATTERNS:
        if re.search(pattern, stem):
            return discipline
    return None


def _angle_deg(compound) -> float | None:
    if not compound:
        return None
    parts = list(compound) + [0] * (4 - len(compound))
    d, m, s, ms = parts[:4]
    return d + m / 60 + s / 3600 + ms / 3.6e9


def _true_north_angle(ifc: ifcopenshell.file) -> float:
    """Counter-clockwise angle (deg) of engineering X relative to east, from TrueNorth."""
    for ctx in ifc.by_type("IfcGeometricRepresentationContext"):
        if ctx.is_a("IfcGeometricRepresentationSubContext") or not ctx.TrueNorth:
            continue
        x, y = ctx.TrueNorth.DirectionRatios[:2]
        # TrueNorth is the direction of north in engineering coordinates.
        return math.degrees(math.atan2(x, y))
    return 0.0


def _map_conversion(ifc: ifcopenshell.file, unit_scale: float) -> Georeference | None:
    """IFC4 IfcMapConversion, or the IFC2x3 ePSet_MapConversion workaround."""
    params = None
    crs_name = ""
    try:
        conversions = ifc.by_type("IfcMapConversion")
    except RuntimeError:
        conversions = []
    if conversions:
        mc = conversions[0]
        params = {
            "Eastings": mc.Eastings, "Northings": mc.Northings, "OrthogonalHeight": mc.OrthogonalHeight,
            "XAxisAbscissa": mc.XAxisAbscissa, "XAxisOrdinate": mc.XAxisOrdinate, "Scale": mc.Scale,
        }
        crs_name = _clean(getattr(mc.TargetCRS, "Name", ""))
    else:
        for obj in ifc.by_type("IfcProject") + ifc.by_type("IfcSite"):
            psets = uel.get_psets(obj)
            if "ePSet_MapConversion" in psets:
                params = psets["ePSet_MapConversion"]
                crs_name = _clean(str(psets.get("ePSet_ProjectedCRS", {}).get("Name", "")))
                break
    if not params or params.get("Eastings") is None or params.get("Northings") is None:
        return None
    if crs_name and not any(code in crs_name for code in RD_CRS_CODES):
        return None  # another CRS than RD New; not supported in the POC
    ax = params.get("XAxisAbscissa") or 1.0
    ay = params.get("XAxisOrdinate") or 0.0
    scale = params.get("Scale") or 1.0
    # IfcOpenShell already gives geometry in metres, so the map conversion's Scale
    # (map units per project unit) becomes Scale / unit_scale per metre. Exporters often
    # write Scale=1 for mm models; a result far from 1 means exactly that, so ignore it.
    effective_scale = scale / unit_scale
    if not 0.5 < effective_scale < 2.0:
        effective_scale = 1.0
    return Georeference(
        source="map_conversion",
        eastings=float(params["Eastings"]),
        northings=float(params["Northings"]),
        height=float(params.get("OrthogonalHeight") or 0.0),
        x_axis_angle_deg=math.degrees(math.atan2(ay, ax)),
        scale=effective_scale,
    )


def _site_latlon(ifc: ifcopenshell.file, unit_scale: float) -> Georeference | None:
    """IfcSite RefLatitude/RefLongitude, only when it lies in the Netherlands."""
    from ..geo import wgs84_to_rd  # local import: pyproj is heavier

    for site in ifc.by_type("IfcSite"):
        lat, lon = _angle_deg(site.RefLatitude), _angle_deg(site.RefLongitude)
        if lat is None or lon is None:
            continue
        if not (NL_LAT_RANGE[0] <= lat <= NL_LAT_RANGE[1] and NL_LON_RANGE[0] <= lon <= NL_LON_RANGE[1]):
            continue
        x, y = wgs84_to_rd(lon, lat)
        # The reference point is the site's placement origin; shift it to the engineering origin.
        origin = upl.get_local_placement(site.ObjectPlacement)[:3, 3] * unit_scale if site.ObjectPlacement else (0, 0, 0)
        angle = _true_north_angle(ifc)
        geo = Georeference("site_latlon", x, y, float(site.RefElevation or 0) * unit_scale, angle)
        ox, oy, _ = geo.to_map(-origin[0], -origin[1], 0)
        geo.eastings, geo.northings, geo.height = ox, oy, geo.height - float(origin[2])
        return geo
    return None


def georeference_from_coordinates(lo, hi) -> Georeference | None:
    """Dutch models are often drawn directly in RD coordinates without a map conversion."""
    cx, cy = (lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2
    in_rd = RD_X_RANGE[0] <= cx <= RD_X_RANGE[1] and RD_Y_RANGE[0] <= cy <= RD_Y_RANGE[1]
    # Must be far from (0,0): a 300 km building is not a thing.
    if in_rd and math.hypot(cx, cy) > 10_000:
        return Georeference("rd_coordinates", 0.0, 0.0, 0.0)
    return None


def storeys(ifc: ifcopenshell.file, unit_scale: float) -> list[StoreyInfo]:
    result = []
    for st in ifc.by_type("IfcBuildingStorey"):
        elevation = None
        if st.ObjectPlacement:
            elevation = float(upl.get_local_placement(st.ObjectPlacement)[2, 3]) * unit_scale
        elif st.Elevation is not None:
            elevation = float(st.Elevation) * unit_scale
        result.append(StoreyInfo(st.GlobalId, _clean(st.Name) or st.GlobalId, elevation))
    return sorted(result, key=lambda s: (s.elevation is None, s.elevation or 0))


def gross_floor_area(ifc: ifcopenshell.file) -> float | None:
    """Sum of GrossFloorArea over spaces (or storeys), when the model carries quantities."""
    for cls, qto_names in (("IfcSpace", ("Qto_SpaceBaseQuantities", "BaseQuantities")),
                           ("IfcBuildingStorey", ("Qto_BuildingStoreyBaseQuantities", "BaseQuantities"))):
        total, found = 0.0, False
        for el in ifc.by_type(cls):
            qtos = uel.get_psets(el, qtos_only=True)
            for name in qto_names:
                value = qtos.get(name, {}).get("GrossFloorArea")
                if isinstance(value, (int, float)):
                    total += value
                    found = True
                    break
        if found:
            return round(total, 2)
    return None


def read_metadata(ifc: ifcopenshell.file, file_name: str) -> IfcMetadata:
    """file_name: the name the user gave the file (used for fallbacks and discipline)."""
    unit_scale = uunit.calculate_unit_scale(ifc)
    meta = IfcMetadata(
        schema=ifc.schema,
        project_name=project_name(ifc, file_name),
        length_unit_scale=unit_scale,
        discipline=guess_discipline(file_name),
        storeys=storeys(ifc, unit_scale),
        gross_floor_area=gross_floor_area(ifc),
    )
    meta.georeference = _map_conversion(ifc, unit_scale) or _site_latlon(ifc, unit_scale)
    return meta


_ATTRIBUTES = ("Description", "ObjectType", "Tag", "PredefinedType")


def _value(v):
    """Make property values JSON-friendly."""
    if isinstance(v, float):
        return round(v, 6)
    if isinstance(v, (str, int, bool)) or v is None:
        return v
    if isinstance(v, (list, tuple)):
        return [_value(x) for x in v]
    if isinstance(v, dict):
        return {k: _value(x) for k, x in v.items() if k != "id"}
    return str(v)


def iter_elements(ifc: ifcopenshell.file):
    """Every product with a GlobalId (elements and spatial structure) with its properties."""
    for el in ifc.by_type("IfcProduct"):
        if el.is_a("IfcOpeningElement") or el.is_a("IfcAnnotation"):
            continue
        container = uel.get_container(el) if el.is_a("IfcElement") else None
        el_type = uel.get_type(el)
        attributes = {a: _value(getattr(el, a, None)) for a in _ATTRIBUTES if getattr(el, a, None) not in (None, "")}
        yield ElementInfo(
            global_id=el.GlobalId,
            ifc_class=el.is_a(),
            name=_clean(el.Name) or None,
            type_name=_clean(el_type.Name) if el_type else None,
            storey=_clean(container.Name) if container is not None and container.is_a("IfcBuildingStorey") else None,
            attributes=attributes,
            psets={name: _value(props) for name, props in uel.get_psets(el).items()},
        )
