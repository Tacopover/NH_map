"""Write a two-level 3D Tiles tileset (shell -> full) for one IFC model."""
from __future__ import annotations

import json

import numpy as np

# Error (metres) made by showing the shell instead of the full model. Together with the
# viewer's maximumScreenSpaceError this decides at what distance the full model loads.
SHELL_GEOMETRIC_ERROR = 4.0
# Error of not showing the model at all. Large, so the shell shows from far away.
TILESET_GEOMETRIC_ERROR = 200.0


def _box(lo: np.ndarray, hi: np.ndarray) -> list[float]:
    """3D Tiles oriented box in the tileset's local Z-up frame."""
    c = (lo + hi) / 2
    h = (hi - lo) / 2 + 0.01
    return [c[0], c[1], c[2], h[0], 0, 0, 0, h[1], 0, 0, 0, h[2]]


def write_tileset(path: str, local_lo: np.ndarray, local_hi: np.ndarray,
                  shell_uri: str | None, full_uri: str) -> None:
    box = {"box": [float(v) for v in _box(local_lo, local_hi)]}
    full = {"boundingVolume": box, "geometricError": 0.0, "content": {"uri": full_uri}}
    if shell_uri:
        root = {
            "boundingVolume": box,
            "geometricError": SHELL_GEOMETRIC_ERROR,
            "refine": "REPLACE",
            "content": {"uri": shell_uri},
            "children": [full],
        }
    else:
        root = {**full, "refine": "REPLACE"}
    tileset = {
        "asset": {"version": "1.1", "gltfUpAxis": "Y"},
        "geometricError": TILESET_GEOMETRIC_ERROR,
        "root": root,
    }
    with open(path, "w") as fh:
        json.dump(tileset, fh, indent=1)
