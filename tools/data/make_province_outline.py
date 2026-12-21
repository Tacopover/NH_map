"""Download the Noord-Holland province boundary from PDOK and save a simplified GeoJSON.

Usage: python tools/data/make_province_outline.py apps/web/public/data/noord-holland.geojson
"""
import json
import sys
import urllib.request

from shapely.geometry import mapping, shape

URL = (
    "https://api.pdok.nl/kadaster/bestuurlijkegebieden/ogc/v1/collections/"
    "provinciegebied/items?f=json&limit=20"
)
TOLERANCE_DEG = 0.0005  # ~35-55 m, fine for an outline at province zoom


def main(out_path: str) -> None:
    with urllib.request.urlopen(URL) as resp:
        data = json.load(resp)
    feature = next(f for f in data["features"] if f["properties"]["naam"] == "Noord-Holland")
    geom = shape(feature["geometry"]).simplify(TOLERANCE_DEG, preserve_topology=True)
    minx, miny, maxx, maxy = geom.bounds
    out = {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "properties": {"naam": "Noord-Holland", "bbox": [minx, miny, maxx, maxy]},
                "geometry": mapping(geom),
            }
        ],
    }
    with open(out_path, "w") as fh:
        json.dump(out, fh, separators=(",", ":"))
    print(f"bounds {minx:.4f},{miny:.4f},{maxx:.4f},{maxy:.4f}; {len(json.dumps(out))} bytes")


if __name__ == "__main__":
    main(sys.argv[1])
