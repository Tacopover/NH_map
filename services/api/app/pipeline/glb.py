"""Write element meshes to a compact binary glTF with per-element feature IDs.

Each IFC element gets a feature ID (EXT_mesh_features) and a row in a property table
(EXT_structural_metadata) holding its GlobalId, IFC class and name. CesiumJS can then
pick an element and read its GlobalId, which the API uses to look up all properties.

Size matters for slow machines, so geometry is:
- quantised (KHR_mesh_quantization): positions as uint16 on the model's bounding box
  (sub-centimetre for sites up to ~650 m), normals as int8;
- reordered for the GPU vertex cache and compressed with EXT_meshopt_compression
  (decoded by CesiumJS in a worker). Serve the files gzipped for another ~2x.

The `meshoptimizer` package only ships as source and needs a C++ compiler to install
(on Windows: Visual Studio Build Tools). Without it the files are written uncompressed
and without the vertex-cache reordering: they still work, they are just ~2-3x larger.

Coordinates: IFC is Z-up; glTF is Y-up. Cesium turns Y-up glTF in 3D Tiles back to Z-up,
so we write (x, z, -y) relative to a local origin.
"""
from __future__ import annotations

import json
import struct
from collections import defaultdict
from dataclasses import dataclass

import numpy as np

from .geometry import ElementMesh

try:
    import meshoptimizer
except ImportError:  # optional, see module docstring
    meshoptimizer = None
HAVE_MESHOPT = meshoptimizer is not None

ALIGN = 8  # EXT_structural_metadata requires 8-byte aligned buffer views
ARRAY_BUFFER, ELEMENT_ARRAY_BUFFER = 34962, 34963
BYTE, UNSIGNED_SHORT, UNSIGNED_INT, FLOAT = 5120, 5123, 5125, 5126

if HAVE_MESHOPT:
    # EXT_meshopt_compression only knows vertex codec version 0.
    meshoptimizer.encode_vertex_version(0)


@dataclass
class GlbOptions:
    quantize: bool = True
    compress: bool = HAVE_MESHOPT  # meshopt; needs quantize for good results


class _Buffers:
    """Buffer 0 holds the bytes stored in the GLB. Buffer 1 is the meshopt 'fallback'
    buffer: it has no data, it only gives decoded views an address space."""

    def __init__(self, compress: bool) -> None:
        self.data = bytearray()
        self.fallback_length = 0
        self.views: list[dict] = []
        self.compress = compress

    def _append(self, payload: bytes) -> int:
        while len(self.data) % ALIGN:
            self.data.append(0)
        offset = len(self.data)
        self.data.extend(payload)
        return offset

    def add(self, payload: bytes, target: int | None = None) -> int:
        view = {"buffer": 0, "byteOffset": self._append(payload), "byteLength": len(payload)}
        if target is not None:
            view["target"] = target
        self.views.append(view)
        return len(self.views) - 1

    def add_vertices(self, array: np.ndarray) -> int:
        """array: (count, stride_bytes) uint8 view or any 2D array with 4-byte aligned rows."""
        array = np.ascontiguousarray(array)
        count = array.shape[0]
        stride = array.nbytes // count
        if not self.compress:
            view = self.views[self.add(array.tobytes(), ARRAY_BUFFER)]
            view["byteStride"] = stride
            return len(self.views) - 1
        encoded = meshoptimizer.encode_vertex_buffer(array.view(np.uint8).reshape(count, stride), count, stride)
        return self._add_compressed(encoded, stride * count, stride, count, "ATTRIBUTES", ARRAY_BUFFER)

    def add_indices(self, indices: np.ndarray, vertex_count: int) -> tuple[int, int]:
        """Returns (view, componentType)."""
        small = vertex_count <= 0xFFFF
        dtype, comp, size = (np.uint16, UNSIGNED_SHORT, 2) if small else (np.uint32, UNSIGNED_INT, 4)
        if not self.compress:
            return self.add(indices.astype(dtype).tobytes(), ELEMENT_ARRAY_BUFFER), comp
        encoded = meshoptimizer.encode_index_buffer(indices.astype(np.uint32), len(indices), vertex_count)
        view = self._add_compressed(encoded, size * len(indices), size, len(indices), "TRIANGLES", ELEMENT_ARRAY_BUFFER)
        return view, comp

    def _add_compressed(self, encoded: bytes, decoded_length: int, stride: int, count: int, mode: str, target: int) -> int:
        offset = self._append(encoded)
        while self.fallback_length % ALIGN:
            self.fallback_length += 1
        view = {
            "buffer": 1,
            "byteOffset": self.fallback_length,
            "byteLength": decoded_length,
            "target": target,
            "extensions": {"EXT_meshopt_compression": {
                "buffer": 0, "byteOffset": offset, "byteLength": len(encoded),
                "byteStride": stride, "count": count, "mode": mode,
            }},
        }
        if mode == "ATTRIBUTES":
            view["byteStride"] = stride
        self.fallback_length += decoded_length
        self.views.append(view)
        return len(self.views) - 1


def _string_column(buffers: _Buffers, values: list[str]) -> dict:
    encoded = [v.encode("utf-8") for v in values]
    offsets = np.zeros(len(encoded) + 1, dtype=np.uint32)
    offsets[1:] = np.cumsum([len(e) for e in encoded])
    return {
        "values": buffers.add(b"".join(encoded)),
        "stringOffsets": buffers.add(offsets.tobytes()),
        "stringOffsetType": "UINT32",
    }


def _optimize(pos: np.ndarray, nrm: np.ndarray, fid: np.ndarray, idx: np.ndarray):
    """Reorder triangles for the vertex cache and vertices for fetch locality (smaller after encoding)."""
    if not HAVE_MESHOPT:
        return pos, nrm, fid, idx
    n = len(pos)
    tris = np.empty_like(idx)
    meshoptimizer.optimize_vertex_cache(tris, idx, len(idx), n)
    remap = np.empty(n, dtype=np.uint32)
    used = meshoptimizer.optimize_vertex_fetch_remap(remap, tris, len(tris), n)
    order = np.empty(used, dtype=np.int64)
    valid = remap != 0xFFFFFFFF
    order[remap[valid]] = np.nonzero(valid)[0]
    return pos[order], nrm[order], fid[order], remap[tris].astype(np.uint32)


def _group_by_color(meshes: list[ElementMesh], origin: np.ndarray):
    """Merge triangles of all elements per colour: one draw call per material."""
    groups: dict[tuple, dict[str, list]] = defaultdict(lambda: {"pos": [], "nrm": [], "fid": [], "idx": []})
    vertex_counts: dict[tuple, int] = defaultdict(int)
    for feature_id, mesh in enumerate(meshes):
        local = mesh.positions - origin
        yup = np.column_stack([local[:, 0], local[:, 2], -local[:, 1]])
        nrm = np.column_stack([mesh.normals[:, 0], mesh.normals[:, 2], -mesh.normals[:, 1]]).astype(np.float32)
        by_color: dict[tuple, list[int]] = defaultdict(list)
        for t, c in enumerate(mesh.triangle_colors):
            by_color[tuple(round(x, 3) for x in c)].append(t)
        for color, tri_ids in by_color.items():
            tris = mesh.triangles[tri_ids]
            used, remap = np.unique(tris, return_inverse=True)
            g = groups[color]
            g["pos"].append(yup[used])
            g["nrm"].append(nrm[used])
            g["fid"].append(np.full(len(used), feature_id, dtype=np.float32))
            g["idx"].append(remap.reshape(-1, 3).astype(np.uint32) + vertex_counts[color])
            vertex_counts[color] += len(used)
    return {
        color: tuple(np.concatenate(g[k]) for k in ("pos", "nrm", "fid")) + (np.concatenate(g["idx"]).reshape(-1),)
        for color, g in groups.items()
    }


def write_glb(meshes: list[ElementMesh], origin: np.ndarray, path: str, options: GlbOptions | None = None) -> dict:
    """Write meshes to `path`. Returns simple stats."""
    options = options or GlbOptions()
    compress = options.compress and options.quantize and HAVE_MESHOPT
    groups = _group_by_color(meshes, origin)

    all_pos = np.concatenate([g[0] for g in groups.values()])
    lo, hi = all_pos.min(axis=0), all_pos.max(axis=0)
    step = np.maximum(hi - lo, 1e-6) / 65535.0  # metres per quantisation step

    buffers = _Buffers(compress)
    accessors: list[dict] = []
    materials: list[dict] = []
    primitives: list[dict] = []

    def accessor(view: int, comp: int, count: int, type_: str, **extra) -> int:
        accessors.append({"bufferView": view, "componentType": comp, "count": count, "type": type_, **extra})
        return len(accessors) - 1

    triangle_count = 0
    for color, (pos, nrm, fid, idx) in groups.items():
        pos, nrm, fid, idx = _optimize(pos, nrm, fid, idx)
        n = len(pos)
        triangle_count += len(idx) // 3
        if options.quantize:
            q = np.zeros((n, 4), dtype=np.uint16)  # padded to 8 bytes per vertex
            q[:, :3] = np.clip(np.round((pos - lo) / step), 0, 65535)
            a_pos = accessor(buffers.add_vertices(q), UNSIGNED_SHORT, n, "VEC3",
                             min=q[:, :3].min(axis=0).tolist(), max=q[:, :3].max(axis=0).tolist())
            qn = np.zeros((n, 4), dtype=np.int8)  # padded to 4 bytes per vertex
            qn[:, :3] = np.clip(np.round(nrm * 127), -127, 127)
            a_nrm = accessor(buffers.add_vertices(qn), BYTE, n, "VEC3", normalized=True)
        else:
            p32 = pos.astype(np.float32)
            a_pos = accessor(buffers.add_vertices(p32), FLOAT, n, "VEC3",
                             min=p32.min(axis=0).tolist(), max=p32.max(axis=0).tolist())
            a_nrm = accessor(buffers.add_vertices(nrm), FLOAT, n, "VEC3")
        a_fid = accessor(buffers.add_vertices(fid.reshape(-1, 1)), FLOAT, n, "SCALAR")
        idx_view, idx_comp = buffers.add_indices(idx, n)
        a_idx = accessor(idx_view, idx_comp, len(idx), "SCALAR")

        r, g, b, a = color
        material = {
            "pbrMetallicRoughness": {"baseColorFactor": [r, g, b, a], "metallicFactor": 0.0, "roughnessFactor": 0.9},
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
            "globalId": _string_column(buffers, [m.global_id for m in meshes]),
            "ifcClass": _string_column(buffers, [m.ifc_class for m in meshes]),
            "name": _string_column(buffers, [m.name or "" for m in meshes]),
        },
    }
    while len(buffers.data) % 4:
        buffers.data.append(0)

    node: dict = {"mesh": 0}
    if options.quantize:
        node["translation"] = lo.tolist()
        node["scale"] = step.tolist()

    used = ["EXT_mesh_features", "EXT_structural_metadata"]
    required = []
    if options.quantize:
        used.append("KHR_mesh_quantization")
        required.append("KHR_mesh_quantization")
    gltf_buffers: list[dict] = [{"byteLength": len(buffers.data)}]
    if compress:
        used.append("EXT_meshopt_compression")
        required.append("EXT_meshopt_compression")
        gltf_buffers.append({
            "byteLength": buffers.fallback_length,
            "extensions": {"EXT_meshopt_compression": {"fallback": True}},
        })

    gltf = {
        "asset": {"version": "2.0", "generator": "nh-map ifc pipeline"},
        "extensionsUsed": used,
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [node],
        "meshes": [{"primitives": primitives}],
        "materials": materials,
        "accessors": accessors,
        "bufferViews": buffers.views,
        "buffers": gltf_buffers,
        "extensions": {"EXT_structural_metadata": {
            "schema": {"id": "ifc", "classes": {"element": {"properties": {
                "globalId": {"type": "STRING"},
                "ifcClass": {"type": "STRING"},
                "name": {"type": "STRING"},
            }}}},
            "propertyTables": [property_table],
        }},
    }
    if required:
        gltf["extensionsRequired"] = required
    json_bytes = json.dumps(gltf, separators=(",", ":")).encode("utf-8")
    json_bytes += b" " * ((4 - len(json_bytes) % 4) % 4)
    total = 12 + 8 + len(json_bytes) + 8 + len(buffers.data)
    with open(path, "wb") as fh:
        fh.write(struct.pack("<III", 0x46546C67, 2, total))
        fh.write(struct.pack("<II", len(json_bytes), 0x4E4F534A))
        fh.write(json_bytes)
        fh.write(struct.pack("<II", len(buffers.data), 0x004E4942))
        fh.write(buffers.data)
    return {"features": len(meshes), "primitives": len(primitives), "triangles": triangle_count, "bytes": total}
