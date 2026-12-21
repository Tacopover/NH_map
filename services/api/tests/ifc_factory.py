"""Build small IFC files in code for tests."""
from __future__ import annotations

import ifcopenshell
import ifcopenshell.api
import numpy as np


def make_ifc(path, *, project_name="Test project", long_name=None, wall_origin=(0.0, 0.0, 0.0),
             map_conversion=None, mm=False):
    """Two walls (one external) on one storey.

    map_conversion: dict(eastings, northings, height, angle_deg) adds an IfcMapConversion to EPSG:28992.
    wall_origin: where the walls are drawn in engineering coordinates (metres).
    """
    f = ifcopenshell.file(schema="IFC4")
    run = ifcopenshell.api.run
    project = run("root.create_entity", f, ifc_class="IfcProject", name=project_name)
    if long_name:
        project.LongName = long_name
    # IfcOpenShell's default unit is the millimetre, so always be explicit.
    length = run("unit.add_si_unit", f, unit_type="LENGTHUNIT", prefix="MILLI" if mm else None)
    run("unit.assign_unit", f, units=[length])
    scale = 1000.0 if mm else 1.0
    ctx = run("context.add_context", f, context_type="Model")
    body = run("context.add_context", f, context_type="Model", context_identifier="Body",
               target_view="MODEL_VIEW", parent=ctx)
    if map_conversion:
        crs = f.create_entity("IfcProjectedCRS", Name="EPSG:28992")
        a = np.radians(map_conversion.get("angle_deg", 0.0))
        f.create_entity(
            "IfcMapConversion", SourceCRS=ctx, TargetCRS=crs,
            Eastings=map_conversion["eastings"], Northings=map_conversion["northings"],
            OrthogonalHeight=map_conversion.get("height", 0.0),
            XAxisAbscissa=float(np.cos(a)), XAxisOrdinate=float(np.sin(a)),
            Scale=map_conversion.get("scale"),
        )
    site = run("root.create_entity", f, ifc_class="IfcSite")
    building = run("root.create_entity", f, ifc_class="IfcBuilding", name="Building A")
    storey = run("root.create_entity", f, ifc_class="IfcBuildingStorey", name="Ground floor")
    run("aggregate.assign_object", f, relating_object=project, products=[site])
    run("aggregate.assign_object", f, relating_object=site, products=[building])
    run("aggregate.assign_object", f, relating_object=building, products=[storey])

    def wall(name, dx, external):
        w = run("root.create_entity", f, ifc_class="IfcWall", name=name)
        rep = run("geometry.add_wall_representation", f, context=body,
                  length=5 * scale, height=3 * scale, thickness=0.2 * scale)
        run("geometry.assign_representation", f, product=w, representation=rep)
        m = np.eye(4)
        m[:3, 3] = (np.array(wall_origin) + (dx, 0, 0)) * scale
        run("geometry.edit_object_placement", f, product=w, matrix=m, is_si=False)
        run("spatial.assign_container", f, relating_structure=storey, products=[w])
        pset = run("pset.add_pset", f, product=w, name="Pset_WallCommon")
        run("pset.edit_pset", f, pset=pset, properties={"IsExternal": external, "FireRating": "60"})
        return w

    outer = wall("outer", 0, True)
    inner = wall("inner", 10, False)
    f.write(str(path))
    return outer.GlobalId, inner.GlobalId
