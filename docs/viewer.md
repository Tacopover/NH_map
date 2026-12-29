# Detail viewer

**Open in viewer** on the info card opens `/building/<id>/viewer`: all IFC files of one building, without the map. **Map** goes back and selects the building there.

## Using it

- **Files:** a checkbox per file to show or hide it. A file without a viewer file shows "No viewer file" (see below).
- **Model:** file › project › site › building › storeys (lowest first) › elements by class. Clicking a row selects everything under it and moves the camera there. Clicking an element in the 3D view opens the tree at that element.
- **Properties:** the same panel as in the map's Inspect mode, for one selected element or storey.
- **Fit** shows the whole building, **Isolate** shows only the selection, **Show all** brings back every element and file. **Esc** clears the selection.
- Mouse: left drag turns (around the last clicked point), right drag moves, scroll zooms towards the pointer.

Rooms (`IfcSpace`) are listed in the tree but not drawn, because as solid blocks they would hide everything inside.

## How it works

| Part | File |
|---|---|
| Page, loading, panels | `apps/web/src/viewer/ViewerApp.tsx` |
| 3D view: drawing, picking, highlight, isolate, camera | `viewer/buildingScene.ts` |
| Lining up the files | `viewer/fileTransform.ts` |
| Tree data and rows | `viewer/tree.ts`, `viewer/ModelTree.tsx` |

- **Engine:** That Open Fragments (`@thatopen/fragments`) on three.js, with `camera-controls`. It reads the `.frag` file that the import pipeline makes for each IFC. Keep its version the same as in `tools/frag`.
- **Lining up files:** every `.frag` file has its own local origin. The viewer undoes that and places each file relative to the building origin, plus the file's saved offset from the placement tool. So files sit together exactly as on the map. The building's own position and rotation on the map are left out: it always stands straight.
- **Properties** come from the API by GlobalId, the same data as in the map. Names in the tree come from the `.frag` file, loaded when a row first shows.
- **Performance:** geometry is prepared in a background worker, and nothing is drawn while nothing changes. Slow computers get half resolution while the camera moves. The map (Cesium) isn't loaded in the viewer and the viewer isn't loaded with the map.

## "No viewer file"

The conversion to `.frag` failed when the file was uploaded, usually because `npm install` was never run in `tools/frag`. The info card on the map says why. Fix that, then click **Try again** on the card; the file doesn't have to be uploaded again.

`/api/health` shows `"viewerFiles": false`, and the API warns at start-up, when the converter isn't installed.
