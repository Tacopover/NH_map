"""Triangulate IFC elements with IfcOpenShell."""
from __future__ import annotations

import math
import multiprocessing
from dataclasses import dataclass, field

import ifcopenshell
import ifcopenshell.geom
import numpy as np

# Not drawn on the map: voids, spaces (would hide everything inside) and 2D annotations.
EXCLUDED_CLASSES = ("IfcOpeningElement", "IfcSpace", "IfcAnnotation", "IfcGrid")

RGBA = tuple[float, float, float, float]
DEFAULT_COLOR: RGBA = (0.8, 0.8, 0.8, 1.0)


@dataclass
class ElementMesh:
    """Triangles of one IFC element in IFC world coordinates (metres, Z up)."""

    global_id: str
    ifc_class: str
    name: str | None
    positions: np.ndarray  # (n, 3) float64
    normals: np.ndarray  # (n, 3) float32
    triangles: np.ndarray  # (m, 3) uint32
    triangle_colors: list[RGBA] = field(default_factory=list)  # one per triangle


def _color(material) -> RGBA:
    try:
        r, g, b = material.diffuse.components
    except Exception:
        return DEFAULT_COLOR
    t = material.transparency
    alpha = 1.0 if t is None or math.isnan(t) else max(0.0, min(1.0, 1.0 - t))
    return (float(r), float(g), float(b), alpha)


def flat_shade(verts: np.ndarray, faces: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Give every triangle its face normal (IFC geometry is mostly planar and hard-edged).

    Vertices are only duplicated where faces with different normals meet, so flat
    surfaces stay welded and the mesh stays small.
    """
    a, b, c = verts[faces[:, 0]], verts[faces[:, 1]], verts[faces[:, 2]]
    n = np.cross(b - a, c - a)
    length = np.linalg.norm(n, axis=1, keepdims=True)
    n = np.divide(n, length, out=np.zeros_like(n), where=length > 0)
    corner_vertex = faces.reshape(-1)
    corner_normal = np.repeat(n, 3, axis=0)
    keys = np.column_stack([corner_vertex, np.round(corner_normal * 1000).astype(np.int64)])
    _, first, inverse = np.unique(keys, axis=0, return_index=True, return_inverse=True)
    new_verts = verts[corner_vertex[first]]
    new_normals = corner_normal[first].astype(np.float32)
    new_faces = inverse.reshape(-1, 3).astype(np.uint32)
    return new_verts, new_normals, new_faces


def iter_element_meshes(ifc: ifcopenshell.file):
    """Yield an ElementMesh for every element with 3D geometry."""
    settings = ifcopenshell.geom.settings()
    settings.set("use-world-coords", True)
    iterator = ifcopenshell.geom.iterator(
        settings, ifc, multiprocessing.cpu_count(), exclude=EXCLUDED_CLASSES
    )
    if not iterator.initialize():
        return
    while True:
        shape = iterator.get()
        geom = shape.geometry
        verts = np.asarray(geom.verts, dtype=np.float64).reshape(-1, 3)
        faces = np.asarray(geom.faces, dtype=np.uint32).reshape(-1, 3)
        if len(faces):
            verts, normals, faces = flat_shade(verts, faces)
            colors = [_color(m) for m in geom.materials] or [DEFAULT_COLOR]
            mat_ids = list(geom.material_ids) or [0] * len(faces)
            element = ifc.by_id(shape.id)
            yield ElementMesh(
                global_id=shape.guid,
                ifc_class=element.is_a(),
                name=getattr(element, "Name", None),
                positions=verts,
                normals=normals,
                triangles=faces,
                triangle_colors=[colors[i] if 0 <= i < len(colors) else DEFAULT_COLOR for i in mat_ids],
            )
        if not iterator.next():
            break


def bounds(meshes: list[ElementMesh]) -> tuple[np.ndarray, np.ndarray]:
    """Axis-aligned bounds (min, max) of all meshes in IFC world coordinates."""
    lo = np.min([m.positions.min(axis=0) for m in meshes], axis=0)
    hi = np.max([m.positions.max(axis=0) for m in meshes], axis=0)
    return lo, hi
