# Finding and inspecting buildings

## Overview map

- **Pins:** from about 1.5 km away, each placed building shows as a pin with its name. Pins that overlap merge into a badge with a count; clicking the badge zooms in until they separate. Clicking a single pin flies to that building.
- **Models:** closer than 1.5 km the models themselves show. Beyond 4 km they are not drawn at all, which keeps the province view light on slow PCs.
- **Hover:** hovering a building, on the map or in the list, tints it light blue.
- **Click:** clicking a building opens its info card; clicking empty map closes it.

## Info card

| Item | Source |
|---|---|
| Name | From the IFC (`IfcProject.LongName` / `Name`, see [pipeline.md](pipeline.md)); the pencil renames it |
| Address | Nearest address to the building origin, PDOK Locatieserver `reverse`. Over 30 m away it says "nearest address". |
| Placement source | IfcMapConversion, RD coordinates, site location or placed by hand |
| Storeys | Most storeys found in one file |
| Elements | All elements with geometry, over all files |
| Gross floor area | Sum of `GrossFloorArea` over the spaces (or else the storeys) in the `Qto_*BaseQuantities`, largest over the files; "–" when no file has it |
| Files | File name, discipline, IFC version; processing state while busy |

Buttons: **Zoom in** (inspect mode), **Open in viewer** ([viewer.md](viewer.md); greyed out when none of the files has a viewer file), **Move / place** ([placement.md](placement.md)), **Add files** (upload dialog with this building chosen).

## Inspect mode

**Zoom in** flies close and forces the full model to load (the shell-only level is skipped). The right panel shows:

- **Files:** a checkbox per file to show or hide it (for example, hide the architecture to see the MEP), with discipline and element count.
- **Properties:** for the clicked element: class, name, type, storey, GlobalId (with a copy button) and file, then its attributes and every property set (the first two open). The element is highlighted in blue through a tile style on its GlobalId, so the highlight survives the model's level-of-detail switching.
- **See-through ground:** makes the ground 65 % transparent, to look at basements and foundations.

Esc clears the selected element; a second Esc (or **Back to overview**) leaves inspect mode, shows all files again, turns the ground solid and flies back out to the info card.
