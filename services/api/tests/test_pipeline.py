"""Pipeline tests on a small IFC built in code (no sample files needed)."""
import json
import struct

import ifcopenshell
import ifcopenshell.api
import numpy as np
import pytest

from app.pipeline.convert import convert_to_tiles
from app.pipeline.lod import shell_global_ids


def _make_ifc(path):
    f = ifcopenshell.file(schema="IFC4")
    project = ifcopenshell.api.run("root.create_entity", f, ifc_class="IfcProject", name="Test project")
    ifcopenshell.api.run("unit.assign_unit", f)
    ctx = ifcopenshell.api.run("context.add_context", f, context_type="Model")
    body = ifcopenshell.api.run("context.add_context", f, context_type="Model", context_identifier="Body",
                                target_view="MODEL_VIEW", parent=ctx)
    site = ifcopenshell.api.run("root.create_entity", f, ifc_class="IfcSite")
    building = ifcopenshell.api.run("root.create_entity", f, ifc_class="IfcBuilding")
    storey = ifcopenshell.api.run("root.create_entity", f, ifc_class="IfcBuildingStorey")
    ifcopenshell.api.run("aggregate.assign_object", f, relating_object=project, products=[site])
    ifcopenshell.api.run("aggregate.assign_object", f, relating_object=site, products=[building])
    ifcopenshell.api.run("aggregate.assign_object", f, relating_object=building, products=[storey])

    def wall(name, x, external):
        w = ifcopenshell.api.run("root.create_entity", f, ifc_class="IfcWall", name=name)
        rep = ifcopenshell.api.run("geometry.add_wall_representation", f, context=body, length=5, height=3, thickness=0.2)
        ifcopenshell.api.run("geometry.assign_representation", f, product=w, representation=rep)
        m = np.eye(4); m[0, 3] = x
        ifcopenshell.api.run("geometry.edit_object_placement", f, product=w, matrix=m)
        ifcopenshell.api.run("spatial.assign_container", f, relating_structure=storey, products=[w])
        pset = ifcopenshell.api.run("pset.add_pset", f, product=w, name="Pset_WallCommon")
        ifcopenshell.api.run("pset.edit_pset", f, pset=pset, properties={"IsExternal": external})
        return w

    outer = wall("outer", 0, True)
    inner = wall("inner", 10, False)
    f.write(str(path))
    return outer.GlobalId, inner.GlobalId


def _read_glb_json(path):
    with open(path, "rb") as fh:
        data = fh.read()
    length, _ = struct.unpack_from("<II", data, 12)
    return json.loads(data[20:20 + length])


@pytest.fixture
def sample(tmp_path):
    path = tmp_path / "walls.ifc"
    ids = _make_ifc(path)
    return path, ids


def test_shell_contains_only_external_wall(sample):
    path, (outer, inner) = sample
    ids = shell_global_ids(ifcopenshell.open(str(path)))
    assert outer in ids
    assert inner not in ids


def test_convert_writes_tileset_with_feature_ids(sample, tmp_path):
    path, (outer, inner) = sample
    out = tmp_path / "tiles"
    stats = convert_to_tiles(str(path), str(out))
    assert stats["elements"] == 2
    assert stats["shell_elements"] == 1

    tileset = json.loads((out / "tileset.json").read_text())
    assert tileset["root"]["content"]["uri"] == "shell.glb"
    assert tileset["root"]["children"][0]["content"]["uri"] == "full.glb"

    gltf = _read_glb_json(out / "full.glb")
    prim = gltf["meshes"][0]["primitives"][0]
    assert "_FEATURE_ID_0" in prim["attributes"]
    table = gltf["extensions"]["EXT_structural_metadata"]["propertyTables"][0]
    assert table["count"] == 2
    assert set(table["properties"]) == {"globalId", "ifcClass", "name"}


def test_origin_is_footprint_centre_at_lowest_point(sample, tmp_path):
    path, _ = sample
    stats = convert_to_tiles(str(path), str(tmp_path / "tiles"))
    lo, hi = (np.array(b) for b in stats["bounds_local"])
    assert lo[2] == pytest.approx(0)
    assert (lo[0] + hi[0]) / 2 == pytest.approx(0)
