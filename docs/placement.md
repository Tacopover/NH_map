# Placement tool

Opens from the building card (**Move / place**, or **Place on map** for a building without georeferencing) and from the upload dialog when a new building needs placing.

## How a model is put on the map

- A building has one **origin**: a point in the IFC's own engineering coordinates, shared by all its files (the centre of the first file's bounding box, at its lowest point). The map tiles are written around it.
- The building's **placement** says where that origin goes: RD X, RD Y (EPSG:28992), height in m NAP, and a rotation in degrees clockwise from RD grid north.
- Each file can have an **offset** from the building placement (x, y, z, rotation). The x/y are in the building's own axes, so the offset turns with the building.
- In the browser (`geo/transforms.ts`): file placement = building placement + offset; model matrix = east-north-up frame at the file origin (NAP + geoid offset as ellipsoidal height) × rotation about the vertical (placement rotation + RD grid convergence).
- The geoid offset (NAP → ellipsoid, NLGEO2018) is computed by the API for each saved placement. While the model is being moved, the panel asks `/api/geo/geoid` again after every move of more than 100 m.

## Controls

| Control | What it does |
|---|---|
| Drag the model or the blue dot | Moves it over a horizontal plane at the model's base height |
| Drag the white dot / the ring | Rotates about the origin; Shift snaps to 5° |
| RD X, RD Y, Height, Rotation fields | Live while dragging; typing a valid value moves the model at once. Comma or dot both work. |
| Arrow keys | Nudge 10 cm relative to the screen (Shift: 1 m) |
| Q / E | Turn 1° (Shift: 15°) |
| Page Up / Page Down | Height ±10 cm (Shift: 1 m) |
| Ground here / Put on ground | PDOK terrain height under the origin, in m NAP |
| Pick point on map | The next click puts the origin there (a new building is also put on the ground) |
| Reset to IFC georeference | Back to the file's own georeferencing. Saving that keeps the georeference as the source instead of "placed by hand". |
| Move: Whole building / Only one file | Moves the whole building, or nudges one file (saved as that file's offset) |
| Show existing building underneath | On while placing, so the model can be lined up with the PDOK building; off shows the result |
| Save / Cancel (Esc) | Save writes the placement and changed offsets; Cancel restores the saved state |

A building that was never placed starts in the middle of the screen, on the ground.

## Cutting away PDOK buildings

Every placed building cuts the PDOK 3D buildings away inside its outline: the convex hull of all its files' footprints, 1 m wider (`ClippingPolygonCollection` on the PDOK tileset, `map/buildingsLayer.ts`). The ground is not cut: a convex hole would show empty gaps around L-shaped or stepped buildings. A see-through ground for basements is planned in Inspect mode.

Limits: the outline is convex, so a PDOK neighbour that reaches into a concave corner of the model is cut too. Clipping needs WebGL 2.
