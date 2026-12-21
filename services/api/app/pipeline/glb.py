"""Write element meshes to a binary glTF with per-element feature IDs.

Each IFC element gets a feature ID (EXT_mesh_features) and a row in a property table
(EXT_structural_metadata) holding its GlobalId, IFC class and name. CesiumJS can then
pick an element and read its GlobalId, which the API uses to look up all properties.

Coordinates: IFC is Z-up; glTF is Y-up. Cesium turns Y-up glTF in 3D Tiles back to Z-up,
so we write (x, z, -y) relative to a local origin to keep float32 precision.
"""
from __future__ import annotations

import json
import struct
from collections import defaultdict

import numpy as np

from .geometry import ElementMesh

ALIGN = 8  # EXT_structural_metadata requires 8-byte aligned buffer views


class _BinBuilder:
    def __init__(self) -> None:
        self.data = bytearray()
        self.views: list[dict] = []

    def add(self, payload: bytes, target: int | None = None) -> int:
        while len(self.data) % ALIGN:
            self.data.append(0)
        view = {"buffer": 0, "byteOffset": len(self.data), "byteLength": len(payload)}
        if target is not None:
            view["target"] = target
        self.data.extend(payload)
        self.views.append(view)
        return len(self.views) - 1


def _string_column(bin_: _BinBuilder, values: list[str]) -> dict:
    encoded = [v.encode("utf-8") for v in values]
    offsets = np.zeros(len(encoded) + 1, dtype=np.uint32)
    offsets[1:] = np.cumsum([len(e) for e in encoded])
    return {
        "values": bin_.add(b"".join(encoded)),
        "stringOffsets": bin_.add(offsets.tobytes()),
        "stringOffsetType": "UINT32",
    }


def write_glb(meshes: list[ElementMesh], origin: np.ndarray, path: str) -> dict:
    """Write meshes to `path`. Returns simple stats."""
    # Group triangles by colour so each material becomes one draw call.
    groups: dict[tuple, dict[str, list]] = defaultdict(lambda: {"pos": [], "nrm": [], "fid": [], "idx": []})
    vertex_counts: dict[tuple, int] = defaultdict(int)
    for feature_id, mesh in enumerate(meshes):
        local = mesh.positions - origin
        yup = np.column_stack([local[:, 0], local[:, 2], -local[:, 1]]).astype(np.float32)
        nrm = np.column_stack([mesh.normals[:, 0], mesh.normals[:, 2], -mesh.normals[:, 1]]).astype(np.float32)
        tri_colors = mesh.triangle_colors
        by_color: dict[tuple, list[int]] = defaultdict(list)
        for t, c in enumerate(tri_colors):
            by_color[tuple(round(x, 3) for x in c)].append(t)
        for color, tri_ids in by_color.items():
            tris = mesh.triangles[tri_ids]
            used, remap = np.unique(tris, return_inverse=True)
            g = groups[color]
            base = vertex_counts[color]
            g["pos"].append(yup[used])
            g["nrm"].append(nrm[used])
            g["fid"].append(np.full(len(used), feature_id, dtype=np.float32))
            g["idx"].append(remap.reshape(-1, 3).astype(np.uint32) + base)
            vertex_counts[color] += len(used)

    bin_ = _BinBuilder()
    accessors: list[dict] = []
    materials: list[dict] = []
    primitives: list[dict] = []

    def accessor(view: int, comp: int, count: int, type_: str, **extra) -> int:
        accessors.append({"bufferView": view, "componentType": comp, "count": count, "type": type_, **extra})
        return len(accessors) - 1

    for color, g in groups.items():
        pos = np.concatenate(g["pos"])
        nrm = np.concatenate(g["nrm"])
        fid = np.concatenate(g["fid"])
        idx = np.concatenate(g["idx"]).reshape(-1)
        a_pos = accessor(bin_.add(pos.tobytes(), 34962), 5126, len(pos), "VEC3",
                         min=pos.min(axis=0).tolist(), max=pos.max(axis=0).tolist())
        a_nrm = accessor(bin_.add(nrm.tobytes(), 34962), 5126, len(nrm), "VEC3")
        a_fid = accessor(bin_.add(fid.tobytes(), 34962), 5126, len(fid), "SCALAR")
        a_idx = accessor(bin_.add(idx.tobytes(), 34963), 5125, len(idx), "SCALAR")
        r, gg, b, a = color
        material = {
            "pbrMetallicRoughness": {"baseColorFactor": [r, gg, b, a], "metallicFactor": 0.0, "roughnessFactor": 0.9},
            "doubleSided": True,
        }
        if a < 0.999:
            material["alphaMode"] = "BLEND"
        materials.append(material)
        primitives.append({
            "attributes": {"POSITION": a_pos, "NORMAL": a_nrm, "_FEATURE_ID_0": a_fid},
            "indices": a_idx,
            "material": len(materials) - 1,
            "extensions": {"EXT_mesh_features": {"featureIds": [
                {"featureCount": len(meshes), "attribute": 0, "propertyTable": 0}
            ]}},
        })

    property_table = {
        "class": "element",
        "count": len(meshes),
        "properties": {
            "globalId": _string_column(bin_, [m.global_id for m in meshes]),
            "ifcClass": _string_column(bin_, [m.ifc_class for m in meshes]),
            "name": _string_column(bin_, [m.name or "" for m in meshes]),
        },
    }
    while len(bin_.data) % 4:
        bin_.data.append(0)

    gltf = {
        "asset": {"version": "2.0", "generator": "nh-map ifc pipeline"},
        "extensionsUsed": ["EXT_mesh_features", "EXT_structural_metadata"],
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [{"mesh": 0}],
        "meshes": [{"primitives": primitives}],
        "materials": materials,
        "accessors": accessors,
        "bufferViews": bin_.views,
        "buffers": [{"byteLength": len(bin_.data)}],
        "extensions": {"EXT_structural_metadata": {
            "schema": {"id": "ifc", "classes": {"element": {"properties": {
                "globalId": {"type": "STRING"},
                "ifcClass": {"type": "STRING"},
                "name": {"type": "STRING"},
            }}}},
            "propertyTables": [property_table],
        }},
    }
    json_bytes = json.dumps(gltf, separators=(",", ":")).encode("utf-8")
    json_bytes += b" " * ((4 - len(json_bytes) % 4) % 4)
    total = 12 + 8 + len(json_bytes) + 8 + len(bin_.data)
    with open(path, "wb") as fh:
        fh.write(struct.pack("<III", 0x46546C67, 2, total))
        fh.write(struct.pack("<II", len(json_bytes), 0x4E4F534A))
        fh.write(json_bytes)
        fh.write(struct.pack("<II", len(bin_.data), 0x004E4942))
        fh.write(bin_.data)
    return {"features": len(meshes), "primitives": len(primitives), "bytes": total}
