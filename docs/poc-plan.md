# POC plan: 3D map of Noord-Holland with IFC building models

## Context
We want a web platform that shows the province of Noord-Holland as a 3D map. Building models made of one or more IFC files are placed on it. Users find a building from a list or by clicking it, see key info, and then zoom in to inspect objects and properties, either in the map or in a separate viewer. Performance on slow computers is a hard requirement.

This POC proves the core chain with **manual local IFC uploads**: base map → IFC import → placement → LOD view in the map → detail viewer. Forma/SharePoint, logins and the other later items are listed in the backlog at the end so nothing gets lost. No code exists yet; this starts a new project.

## Key decisions
| Topic | Decision |
|---|---|
| Map engine | **CesiumJS** (Apache 2.0): native 3D Tiles streaming with LOD, terrain, clipping |
| Base data | **PDOK 3D Basisvoorziening** (Kadaster, CC BY 4.0, free, no key), served from `api.pdok.nl/kadaster/3d-basisvoorziening/ogc/v1`: terrain model as quantized mesh, *3D Tiles Terreinen* (BGT ground surfaces incl. roads and water), *3D Tiles Gebouwen* (all buildings). Aerial photo from the PDOK Luchtfoto WMTS as an optional layer. Province outline from PDOK Bestuurlijke Gebieden |
| IFC → map | Server-side, **IfcOpenShell** (Python) → glTF with a feature ID per IFC element (GlobalId) → 3D Tiles 1.1 tileset with 2 LOD levels, meshopt-compressed |
| Detail viewer | **That Open Engine** (`@thatopen/components` + Fragments, MIT), on its own route `/building/:id/viewer` |
| Frontend | Vite + React + TypeScript |
| Backend | Python FastAPI + SQLite (via SQLModel) + local file storage. Small Node CLI for IFC → `.frag` |
| Coordinates | Placement is stored as RD New (EPSG:28992) X/Y + NAP height + rotation. RD↔WGS84 in the browser via proj4js (good to well under 1 m for the POC). NAP→ellipsoid offset computed once per building with pyproj (NLGEO2018) on the backend. The IFC itself is never changed |

## Repo layout (GitHub repo `Tacopover/NH_map`, currently empty)
Work is done on branch `claude/poc` and pushed after each phase, so you can review it as it grows. A pull request to `main` comes when you want one.
```
apps/web/src/
  map/          viewer setup, pdokLayers.ts, buildingsLayer.ts, picking.ts, clipping.ts
  placement/    PlacementTool.tsx (drag/rotate), CoordinatePanel.tsx (live + typed RD/NAP/rotation)
  buildings/    BuildingList.tsx, InfoPopup.tsx, PropertyPanel.tsx
  viewer/       DetailViewer.tsx (That Open)
  geo/          rd.ts (proj4 RD<->WGS84, RD grid-north convergence), transforms.ts (modelMatrix)
services/api/app/
  main.py, db.py, models.py (Building, IfcModel, Element)
  routes/       buildings.py, models.py (upload), elements.py (properties by GlobalId)
  pipeline/     extract.py (project name, schema, units, IfcMapConversion/IfcSite, storeys, psets)
                geometry.py (meshes per element → glTF with _FEATURE_ID_0, merged per material)
                lod.py (shell vs full classification), tileset.py (tileset.json + gltfpack meshopt)
tools/frag/ifc-to-frag.mjs   (@thatopen/fragments IfcImporter, Node)
data/                         uploads, tiles, frags, sqlite (gitignored)
docs/backlog.md               all post-POC items (see bottom)
```

## Data model
- **Building**: id, name (default from the primary model's `IfcProject.Name`, can be edited), anchor RD X/Y, NAP Z, rotation, geoid offset, footprint polygon (for clipping)
- **IfcModel**: id, building_id, file name, schema (IFC2x3/IFC4/IFC4.3), project name, discipline (guessed from the file name, editable), georef source (MapConversion / IfcSite / none), offset + rotation relative to the building anchor, processing status, element count
- **Element**: model_id, GlobalId, IFC class, name, storey, property sets (JSON)

All files of a building move together through the anchor. A single file can be nudged by its own relative offset.

## UI design
Style: clean and light, with the map as the hero. Panels float over the map as cards with a light shadow. One accent colour marks the selection. The UI is in English, with all strings in one file so Dutch can be added later. There are two screens: the **Map** (`/`) and the **Detail viewer** (`/building/:id/viewer`).

### Map screen layout
```
┌──────────────────────────────────────────────────────────────────────┐
│ [NH Map]   [🔍 Search address…]           [Map | Aerial]  [+ Add building] │  top bar
├────────────┬─────────────────────────────────────────────┬───────────┤
│ Buildings  │                                             │ Info card │
│ [filter…]  │                3D map (Cesium)              │   or      │
│ ● Name A   │           pins + labels when far,           │ Inspect / │
│ ◐ Name B   │           models when near                  │ Placement │
│ ○ Name C   │                                             │  panel    │
│            │                         [⌂][+][−][N] RD x,y │           │
└────────────┴─────────────────────────────────────────────┴───────────┘
```

| Element | Function |
|---|---|
| **Top bar: address search** | PDOK Locatieserver autocomplete; choosing a result flies the camera to the address |
| **Top bar: base layer toggle** | Switches between the map ground (PDOK Terreinen tiles) and the aerial photo draped over the terrain |
| **Top bar: + Add building** | Opens the upload dialog |
| **Building list** (left, collapsible) | Search box filters by name. Each row shows the name, a status dot (placed / needs placement / processing / error) and the number of files. Click: fly to the building and open its info card. Hover: highlight it on the map |
| **Building pins and labels** | At province zoom the models are too small to see or click, so each building gets a pin with its name. Pins hide and the model shows once the camera is close. Click: select the building |
| **Map controls** (bottom right) | Home (province view), zoom in/out, compass (click to reset north), and a readout of the RD X/Y under the cursor (handy when placing) |
| **Attribution** (bottom) | Data credits for PDOK/Kadaster, required by CC BY |
| **Info card** (right, on selecting a building) | Name, address, files with discipline, number of storeys, number of elements, gross floor area if known. Buttons: **Zoom in**, **Open in viewer**, **Move / place**, **Add files** |

### Inspect mode (after "Zoom in")
The camera flies close, the full LOD streams in, and the right panel becomes the Inspect panel with two tabs:
- **Files**: a visibility toggle per IFC file and discipline, with its processing status.
- **Properties**: for the clicked element: IFC class, name, GlobalId and storey, then each property set as a collapsible group. The clicked element is highlighted in the accent colour.

A **← Back to overview** button returns to the province view.

### Placement mode (after "Move / place", or for a new building without georeferencing)
- The model turns semi-transparent with a move grip in the middle (drag over the ground) and a rotation ring around it.
- The right panel becomes the Placement panel:
  - **Target**: whole building / one file (dropdown).
  - Live, editable fields: **RD X**, **RD Y**, **NAP height**, **Rotation (°)**. Typing a value moves the model at once; dragging updates the fields.
  - **Pick point on map**: the next click on the map sets X/Y.
  - **Reset to IFC georeference** (only when the file had one).
  - **Save** / **Cancel**.
- A hint line explains the controls.

### Upload dialog
- Drop zone for one or more `.ifc` files.
- Choose **New building** (name pre-filled from `IfcProject.Name` once read) or **Add to existing building** (dropdown).
- Per file, a row shows: the upload progress, then the processing steps (reading → geometry → tiles → viewer file), the detected schema, the project name, and whether georeferencing was found.
- When done: **Go to building**, which opens Placement mode if it still needs placing.

### Detail viewer screen
```
┌─────────────────────────────────────────────────────────────┐
│ [← Map]  Building name                [Fit] [Isolate] [Show all] │
├──────────────┬───────────────────────────────┬──────────────┤
│ Files ☑☑☐    │                               │ Properties   │
│ Tree:        │        3D (That Open)         │ class, name, │
│ ▸ Storey 0   │                               │ GlobalId,    │
│ ▸ Storey 1   │                               │ psets…       │
└──────────────┴───────────────────────────────┴──────────────┘
```
- **Left:** a file list with visibility toggles, and the spatial tree (Project › Site › Building › Storey › elements). Clicking a tree item selects and frames that element.
- **Centre:** the 3D view; click to select.
- **Right:** a properties panel, the same layout as the map's Properties tab.
- **Toolbar:** Fit view, Isolate selection, Show all.

### Feedback states
- A thin loading bar while tiles stream.
- Toasts for errors, such as a failed upload or an IFC that can't be processed.
- Empty states: no buildings yet ("Add your first building"), and no element selected.

## Phases

### Phase 0 — Set-up and two technical spikes
1. Attach and clone `Tacopover/NH_map`; scaffold `apps/web` and `services/api`; add a README with how to run it and `docs/backlog.md`.
2. **Spike A (map):** load the PDOK quantized-mesh terrain, 3D Tiles Terreinen and Gebouwen in CesiumJS, and check that they line up in height (ellipsoid vs NAP).
3. **Spike B (IFC → Cesium):** convert one sample IFC to glTF with per-element feature IDs; load it in Cesium; click an element and get its GlobalId back. This is the riskiest step, so it comes first. Fallback: one glTF node per element and pick by node name.

### Phase 1 — Base map
- Viewer with PDOK terrain, Terreinen and Gebouwen, plus an aerial photo toggle; start view over Noord-Holland; camera limited to the province bounds; province outline.
- Address search through the PDOK Locatieserver (cheap, and useful for testing placement).
- Low-end settings from day one: `maximumScreenSpaceError` tuned, `cacheBytes` capped, `requestRenderMode` on (render only when something changes), FXAA instead of MSAA.

### Phase 2 — Import pipeline (backend)
- `POST /buildings` and `POST /buildings/{id}/models` (multipart IFC upload, several files).
- Background job per file: `extract.py` (project name, schema, units, georeferencing, storeys, all psets → Element rows) → `geometry.py` + `lod.py` → `tileset.py` → `ifc-to-frag.mjs`.
- LOD split: **shell** = IfcWall/IfcCurtainWall/IfcRoof/IfcSlab/IfcWindow/IfcDoor, external where `IsExternal` is known (else all of these), simplified with gltfpack; **full** = everything. Tileset: root holds the shell, a child holds the full model (REPLACE refinement, geometric error tuned so the full model loads only when close).
- Auto-placement: from `IfcMapConversion` if present (RD expected), otherwise from `IfcSite` lat/long, otherwise status "needs placement".
- `GET /buildings`, `GET /buildings/{id}`, `GET /elements/{globalId}`, static serving of tiles and frags.

### Phase 3 — Placement tool (frontend)
- Every building's tileset gets a `modelMatrix` = ENU frame at the anchor × rotation (including RD grid convergence) × per-model offset.
- Placement mode: drag over the ground to move, a rotation handle or slider, a height field. The panel shows live RD X, RD Y, NAP Z and rotation; typing values moves the model at once. Save / cancel. "Needs placement" buildings start at the map centre or a clicked point.
- Clip the PDOK buildings (and terrain, for basements) under the model with a Cesium `ClippingPolygonCollection` from the building footprint (convex hull of the shell, computed on the backend).
- *Done. Change: only the PDOK buildings are clipped. A hole in the terrain follows the convex outline, not the walls, so it showed empty gaps around the model. Basements become visible with a see-through ground in Inspect mode instead (Phase 4).* See [placement.md](placement.md).

### Phase 4 — Interaction
- Building list with search; clicking flies the camera to the building.
- Clicking a building on the map shows the info popup: name, address (PDOK reverse geocoding), files/disciplines, number of storeys, element count, gross floor area when `Qto_*` is present.
- "Zoom in": the camera flies close, the full LOD streams in, and clicking an element highlights it and shows its properties in the side panel (via the GlobalId lookup). Toggles per file/discipline.
- A "See-through ground" toggle in Inspect mode (globe translucency) to look at basements.
- *Done; see [interaction.md](interaction.md). Differences: "Open in viewer" is in place but disabled until Phase 5. "Back to overview" returns to the building's info card rather than the province view (the Home button does that). Pins also merge into count badges when they overlap.*
- "Open in viewer" button → detail viewer route.

### Phase 5 — Detail viewer
- That Open viewer loads the building's `.frag` files (all disciplines), with a spatial tree (storeys), a property panel, and per-file visibility. Measuring and section planes are out of scope for the POC.
- *Done; see [viewer.md](viewer.md). Change: it uses That Open's Fragments library with three.js directly, without the `@thatopen/components` layer, which the viewer didn't need and which would make the download larger.*

### Phase 6 — Performance check and hardening
- Test set: 2–3 buildings in different places, including one large real model with MEP (user-supplied) plus public buildingSMART sample files.
- Measure on a reference "slow PC" (integrated graphics, 8 GB RAM) and with Chrome CPU/GPU throttling: frame rate at province view and zoomed in, memory, time to first building visible, import time per file.
- Tune the LOD thresholds and the cache from the results; write findings to `docs/performance.md`.

## Verification (end to end)
1. `docker compose up` (or two dev commands) starts the API and the web app.
2. Upload a georeferenced sample → it appears at the right spot; compare the outline with the PDOK building it replaces (expected offset < 1 m).
3. Upload a non-georeferenced sample → place it by dragging, then by typed RD coordinates; reload and check the placement persists.
4. From the list: fly to it, popup content is correct, zoom in and click an element, properties match the IFC (spot-check in another IFC viewer).
5. Open in viewer: all files load, the tree and properties work.
6. Performance numbers recorded per Phase 6.
- Automated: pytest for `extract.py`/`lod.py` on sample IFCs, unit tests for `rd.ts` against known RD↔WGS84 points; a Playwright smoke test that loads the map and a building.
- **Environment note:** this cloud session's network blocks `api.pdok.nl` and `service.pdok.nl`. For me to screenshot-test the map here, those hosts need to be allowed (I'll ask through the environment settings when we get there); otherwise map checks happen on your machine.

## Backlog after the POC (to go into `docs/backlog.md`)
Login and multiple companies (Entra ID), permissions per building · version history and change notifications · Forma (APS Data Management API + webhooks) and SharePoint (Microsoft Graph delta + change notifications) as source connectors · IFC validation report on upload · configurable info-popup fields and pset mapping · licence review of software and data · hosting, CDN and cost · full IFC4.3 / infrastructure support · building filters (status, phase, company) · measuring, section planes, BCF issues · writing placement back as `IfcMapConversion` on export · accurate RDNAPTRANS grid transformation in the browser · better shell detection and HLOD for very large models · optional 3D BAG LoD2.2 or aerial-mesh base layer.
