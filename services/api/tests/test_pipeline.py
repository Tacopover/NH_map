"""Pipeline tests on a small IFC built in code (no sample files needed)."""
import json
import struct

import ifcopenshell
import numpy as np
import pytest

from app.pipeline.convert import convert_to_tiles
from app.pipeline.lod import shell_global_ids
from tests.ifc_factory import make_ifc


def _read_glb_json(path):
    with open(path, "rb") as fh:
        data = fh.read()
    length, _ = struct.unpack_from("<II", data, 12)
    return json.loads(data[20:20 + length])


@pytest.fixture
def sample(tmp_path):
    path = tmp_path / "walls.ifc"
    ids = make_ifc(path)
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


@pytest.mark.parametrize("have_meshopt", [True, False])
def test_glb_with_and_without_meshoptimizer(sample, tmp_path, monkeypatch, have_meshopt):
    """meshoptimizer is optional (it needs a compiler on Windows); without it the tiles are plain."""
    from app.pipeline import glb
    if have_meshopt and not glb.HAVE_MESHOPT:
        pytest.skip("meshoptimizer not installed")
    monkeypatch.setattr(glb, "HAVE_MESHOPT", have_meshopt)
    path, _ = sample
    out = tmp_path / "tiles"
    convert_to_tiles(str(path), str(out))
    gltf = _read_glb_json(out / "full.glb")
    used = gltf.get("extensionsUsed", [])
    assert ("EXT_meshopt_compression" in used) == have_meshopt
    assert len(gltf["buffers"]) == (2 if have_meshopt else 1)
    assert set(gltf["meshes"][0]["primitives"][0]["attributes"]) == {"POSITION", "NORMAL", "_FEATURE_ID_0"}
