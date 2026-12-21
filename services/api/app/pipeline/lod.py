"""Decide which elements belong to the coarse 'shell' level of detail."""
from __future__ import annotations

import ifcopenshell
import ifcopenshell.util.element

# Classes that make up the outside of a building.
SHELL_CLASSES = {
    "IfcWall", "IfcWallStandardCase", "IfcCurtainWall", "IfcRoof", "IfcSlab",
    "IfcWindow", "IfcDoor", "IfcPlate", "IfcMember",
}
# For these, an explicit IsExternal=False keeps them out of the shell.
EXTERNAL_CHECKED = {"IfcWall", "IfcWallStandardCase", "IfcWindow", "IfcDoor", "IfcPlate", "IfcMember", "IfcSlab"}


def _is_external(element) -> bool | None:
    for pset in ifcopenshell.util.element.get_psets(element, psets_only=True).values():
        if "IsExternal" in pset and pset["IsExternal"] is not None:
            return bool(pset["IsExternal"])
    return None


def shell_global_ids(ifc: ifcopenshell.file) -> set[str]:
    """GlobalIds of elements shown when the building is seen from a distance."""
    ids: set[str] = set()
    for cls in SHELL_CLASSES:
        try:
            elements = ifc.by_type(cls, include_subtypes=False)
        except RuntimeError:  # class not in this schema
            continue
        for el in elements:
            if cls in EXTERNAL_CHECKED and _is_external(el) is False:
                # Slabs: keep roofs and ground floors even when flagged internal
                if cls == "IfcSlab" and getattr(el, "PredefinedType", None) in ("ROOF", "BASESLAB"):
                    ids.add(el.GlobalId)
                continue
            ids.add(el.GlobalId)
    return ids
