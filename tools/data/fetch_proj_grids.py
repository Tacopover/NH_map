"""Download the Dutch transformation grids (NSGI) used by the API.

  nl_nsgi_rdtrans2018.tif  RD New <-> ETRS89 horizontal correction grid (RDNAPTRANS 2018)
  nl_nsgi_nlgeo2018.tif    NLGEO2018 geoid: NAP height <-> ellipsoidal height

Source: the official PROJ-data repository (same files as cdn.proj.org).
Usage (any OS):  python tools/data/fetch_proj_grids.py [destination folder]
"""
from __future__ import annotations

import sys
import urllib.request
from pathlib import Path

BASE = "https://raw.githubusercontent.com/OSGeo/PROJ-data/master/nl_nsgi/"
FILES = ["nl_nsgi_rdtrans2018.tif", "nl_nsgi_nlgeo2018.tif"]


def main() -> None:
    default = Path(__file__).resolve().parents[2] / "services" / "api" / "grids"
    dest = Path(sys.argv[1]) if len(sys.argv) > 1 else default
    dest.mkdir(parents=True, exist_ok=True)
    for name in FILES:
        target = dest / name
        if target.is_file() and target.stat().st_size > 0:
            print(f"{name}: already there")
            continue
        partial = target.with_suffix(".part")
        print(f"{name}: downloading...")
        with urllib.request.urlopen(BASE + name, timeout=60) as response, open(partial, "wb") as out:
            while chunk := response.read(1 << 16):
                out.write(chunk)
        partial.replace(target)
    print(f"grids in {dest}")


if __name__ == "__main__":
    main()
