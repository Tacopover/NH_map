"""Coordinate conversions for the Netherlands (pyproj with the NSGI grids).

RD <-> WGS84 (2D) uses PROJ's Helmert transformation "Amersfoort to WGS 84 (4)"; across
Noord-Holland it differs 3-13 cm from the RDNAPTRANS grid, and the browser uses the same one.
The NAP -> ellipsoid offset uses the NLGEO2018 geoid grid once it is downloaded with
`python tools/data/fetch_proj_grids.py`; without it a fixed value for Noord-Holland is used.
"""
from __future__ import annotations

import os
from functools import lru_cache

import pyproj

GRID_DIR = os.environ.get("NH_GRID_DIR", os.path.join(os.path.dirname(__file__), "..", "grids"))
GEOID_GRID = "nl_nsgi_nlgeo2018.tif"
# NLGEO2018 in Noord-Holland lies between ~42.1 m (Den Helder) and ~43.3 m (Amersfoort).
FALLBACK_GEOID_OFFSET = 42.9

if os.path.isdir(GRID_DIR):
    pyproj.datadir.append_data_dir(os.path.abspath(GRID_DIR))
pyproj.network.set_network_enabled(False)


def grids_available() -> bool:
    return os.path.isfile(os.path.join(GRID_DIR, GEOID_GRID))


@lru_cache
def _rd_to_wgs84() -> pyproj.Transformer:
    return pyproj.Transformer.from_crs("EPSG:28992", "EPSG:4326", always_xy=True)


@lru_cache
def _rdnap_to_ellipsoidal() -> pyproj.Transformer:
    return pyproj.Transformer.from_crs("EPSG:7415", "EPSG:4979", always_xy=True)


def rd_to_wgs84(x: float, y: float) -> tuple[float, float]:
    lon, lat = _rd_to_wgs84().transform(x, y)
    return lon, lat


def wgs84_to_rd(lon: float, lat: float) -> tuple[float, float]:
    x, y = _rd_to_wgs84().transform(lon, lat, direction="INVERSE")
    return x, y


def nap_to_ellipsoid_offset(x: float, y: float) -> tuple[float, bool]:
    """Ellipsoidal height minus NAP height at an RD point. Returns (offset, exact)."""
    if not grids_available():
        return FALLBACK_GEOID_OFFSET, False
    _, _, h = _rdnap_to_ellipsoidal().transform(x, y, 0.0)
    if h is None or h != h or abs(h) > 100:  # NaN or nonsense: point outside the grid
        return FALLBACK_GEOID_OFFSET, False
    return float(h), True
