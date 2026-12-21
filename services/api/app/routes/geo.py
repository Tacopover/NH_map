from __future__ import annotations

from fastapi import APIRouter, Query

from ..geo import nap_to_ellipsoid_offset

router = APIRouter(prefix="/api/geo", tags=["geo"])


@router.get("/geoid")
def geoid(
    rdX: float = Query(ge=-7000, le=300000),  # noqa: N803 - camelCase like the rest of the API
    rdY: float = Query(ge=289000, le=629000),  # noqa: N803
) -> dict:
    """NAP -> ellipsoid offset at an RD point, so the placement tool can preview heights
    exactly before the placement is saved."""
    offset, exact = nap_to_ellipsoid_offset(rdX, rdY)
    return {"geoidOffset": offset, "geoidExact": exact}
