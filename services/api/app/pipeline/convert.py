"""Convert one IFC file to a map tileset.

Usage: python -m app.pipeline.convert model.ifc out_dir [--origin x y z]
"""
from __future__ import annotations

import argparse
import json
import os
import time

import ifcopenshell
import numpy as np
from shapely.geometry import MultiPoint

from .geometry import ElementMesh, bounds, iter_element_meshes
from .glb import write_glb
from .lod import shell_global_ids
from .tileset import write_tileset


def default_origin(lo: np.ndarray, hi: np.ndarray) -> np.ndarray:
    """Centre of the footprint at the lowest point."""
    return np.array([(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, lo[2]])


def footprint(meshes: list[ElementMesh], origin: np.ndarray) -> list[list[float]]:
    """Convex hull of the model seen from above, in metres around the origin."""
    pts = np.concatenate([m.positions[:, :2] for m in meshes]) - origin[:2]
    # Thin out huge models: the hull only needs the extreme points.
    if len(pts) > 200_000:
        pts = pts[np.random.default_rng(0).choice(len(pts), 200_000, replace=False)]
    hull = MultiPoint(pts).convex_hull
    coords = list(hull.exterior.coords) if hull.geom_type == "Polygon" else list(hull.coords)
    return [[round(x, 3), round(y, 3)] for x, y in coords]


def write_tiles(meshes: list[ElementMesh], shell_ids: set[str], origin: np.ndarray, out_dir: str) -> dict:
    """Write shell.glb, full.glb and tileset.json to out_dir."""
    os.makedirs(out_dir, exist_ok=True)
    lo, hi = bounds(meshes)
    shell = [m for m in meshes if m.global_id in shell_ids]
    full_stats = write_glb(meshes, origin, os.path.join(out_dir, "full.glb"))
    shell_stats = write_glb(shell, origin, os.path.join(out_dir, "shell.glb")) if shell else None
    write_tileset(os.path.join(out_dir, "tileset.json"), lo - origin, hi - origin,
                  "shell.glb" if shell else None, "full.glb")
    return {
        "bounds_local": [(lo - origin).round(3).tolist(), (hi - origin).round(3).tolist()],
        "elements": len(meshes),
        "shell_elements": len(shell),
        "full": full_stats,
        "shell": shell_stats,
        "bytes": full_stats["bytes"] + (shell_stats["bytes"] if shell_stats else 0),
    }


def convert_to_tiles(ifc_path: str, out_dir: str, origin: np.ndarray | None = None) -> dict:
    """Stand-alone conversion. `origin` is the point in IFC engineering coordinates that
    becomes (0,0,0) of the tileset; files of one building must share it."""
    t0 = time.time()
    ifc = ifcopenshell.open(ifc_path)
    meshes = list(iter_element_meshes(ifc))
    if not meshes:
        raise ValueError("IFC file contains no 3D geometry")
    if origin is None:
        origin = default_origin(*bounds(meshes))
    stats = write_tiles(meshes, shell_global_ids(ifc), origin, out_dir)
    return {"origin": origin.tolist(), **stats, "seconds": round(time.time() - t0, 2)}


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("ifc")
    p.add_argument("out_dir")
    p.add_argument("--origin", nargs=3, type=float)
    a = p.parse_args()
    origin = np.array(a.origin) if a.origin else None
    print(json.dumps(convert_to_tiles(a.ifc, a.out_dir, origin), indent=1))


if __name__ == "__main__":
    main()
