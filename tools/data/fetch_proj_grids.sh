#!/usr/bin/env bash
# Download the Dutch transformation grids (NSGI) used by the API for accurate RD/NAP <-> ETRS89:
#   nl_nsgi_rdtrans2018.tif  RD New <-> ETRS89 horizontal correction grid (RDNAPTRANS 2018)
#   nl_nsgi_nlgeo2018.tif    NLGEO2018 geoid: NAP height <-> ellipsoidal height
# Source: the official PROJ-data repository (same files as cdn.proj.org).
set -euo pipefail
dest="${1:-$(dirname "$0")/../../services/api/grids}"
mkdir -p "$dest"
for f in nl_nsgi_rdtrans2018.tif nl_nsgi_nlgeo2018.tif; do
  if [ ! -s "$dest/$f" ]; then
    curl -fsSL -o "$dest/$f" "https://raw.githubusercontent.com/OSGeo/PROJ-data/master/nl_nsgi/$f"
  fi
done
echo "grids in $dest"
