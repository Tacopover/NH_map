# IFC processing pipeline

Uploading a file (`POST /api/buildings/{id}/models`) stores it in `data/uploads/` and queues it. One worker thread processes files one at a time (`services/api/app/jobs.py`). The file's `status` moves through these steps:

| Status | What happens | Code |
|---|---|---|
| `queued` | waiting for the worker | |
| `reading` | project name, schema, units, storeys, georeferencing, gross floor area; every product's attributes and property sets go into the `element` table | `pipeline/extract.py` |
| `geometry` | IfcOpenShell triangulates all elements (not openings, spaces, annotations); the building origin and placement are set | `pipeline/geometry.py` |
| `tiles` | `shell.glb` + `full.glb` + `tileset.json`, footprint (convex hull) and bounds | `pipeline/convert.py`, `glb.py`, `lod.py`, `tileset.py` |
| `viewer` | That Open Fragments file `model.frag` for the detail viewer (a failure here does not fail the file) | `tools/frag/ifc-to-frag.mjs` |
| `done` / `error` | the error message is shown in the upload dialog | |

Results are served from `/files/models/<model id>/`. Unfinished files are queued again when the API restarts.

## Project name

Revit writes the project *number* in `IfcProject.Name` and the title in `LongName`; other tools leave placeholders. The first usable value of `IfcProject.LongName`, `IfcProject.Name`, `IfcBuilding.LongName` and `IfcBuilding.Name` is used. Placeholders such as "Project Name" and number-only values are skipped, and the file name is the last fallback. A name typed by the user is never overwritten.

## Discipline

This is guessed from the file name (`ARCH`, `BK` → Architecture; `CO`, `constructie` → Structure; `MEP`, `HVAC`, `W-installaties` → MEP). It can be edited later (`PATCH /api/models/{id}`).

## Georeferencing and placement

All files of a building share one **origin**: a point in IFC engineering coordinates. It's the footprint centre at the lowest point of the first file. The tilesets are written relative to that origin, so files from the same project line up without further work.

The building's **placement** (RD X/Y, NAP height, rotation from RD grid north) says where that origin sits on the map. It's taken from the first file that has one of the following, in this order:

1. `IfcMapConversion` to EPSG:28992/7415 (IFC4), or the IFC2x3 workaround psets `ePSet_MapConversion` + `ePSet_ProjectedCRS`. Rotation comes from `XAxisAbscissa/XAxisOrdinate`. Because IfcOpenShell already returns metres, a `Scale` that only converts mm → m (or is wrongly left at 1) is ignored.
2. **Coordinates already in RD**: the model is drawn at RD coordinates (common in Dutch projects). The origin's engineering coordinates *are* RD/NAP.
3. `IfcSite` RefLatitude/RefLongitude, **only inside the Netherlands**. Revit's default site locations (Chicago, London, ...) are ignored. This is approximate.

Without any of these the building is "needs placement" until it's placed by hand (`PATCH /api/buildings/{id}` with `placement`, used by the placement tool; see [placement.md](placement.md)). A placement made by hand is never overwritten by a later upload.

For each placement the API computes the **geoid offset** (ellipsoidal height − NAP) with the NLGEO2018 grid. It's 42.2 m at Den Helder and 43.0 m at the Dam, so it matters to within a metre. Cesium places the model at `NAP + offset`. Run `python tools/data/fetch_proj_grids.py` once; without the grids a fixed 42.9 m is used and `geoidExact` is false.

## Map tiles: size

Geometry is what slow machines feel, so the glTF writer:

- merges triangles per colour (few draw calls) and gives every element a feature ID plus a property table with GlobalId, IFC class and name (`EXT_mesh_features`, `EXT_structural_metadata`), for picking;
- quantises positions to 16 bits over the model's bounding box (< 1 cm for sites up to ~650 m) and normals to 8 bits (`KHR_mesh_quantization`);
- reorders for the GPU vertex cache and compresses with meshopt (`EXT_meshopt_compression`, decoded by CesiumJS);
- relies on the API's gzip for another ~2.5×.

Result on the buildingSMART Duplex sample:

| File | Plain glTF | Now | Over the network (gzip) |
|---|---|---|---|
| Architecture, full (215 elements) | 1.7 MB | 307 KB | 93 KB |
| MEP, full (487 elements, 184k triangles) | 14.6 MB | 2.4 MB | 990 KB |

Tessellation settings make no difference for Revit MEP exports, because those arrive as ready-made triangle meshes. Next steps if large MEP models turn out too heavy: instancing of repeated fittings, and simplified geometry for the shell level.

## API

| Method | Path | |
|---|---|---|
| GET | `/api/buildings` | list with status, placement and per-file tileset URLs |
| POST | `/api/buildings` | `{name?}`, creates an empty building |
| GET / PATCH / DELETE | `/api/buildings/{id}` | detail with files, storeys, footprints; PATCH `name` and/or `placement` (`{rdX, rdY, napZ, rotationDeg, source?}`; `source` defaults to `manual`) |
| POST | `/api/buildings/{id}/models` | multipart `files` (.ifc) |
| GET / PATCH / DELETE | `/api/models/{id}` | PATCH `discipline` and/or `offset` (nudge one file, in the building's own axes) |
| GET | `/api/geo/geoid?rdX=&rdY=` | NAP → ellipsoid offset at a point (NLGEO2018), for previews while placing |
| GET | `/api/models/{id}/elements/{globalId}` | attributes and property sets of one element |
| GET | `/api/health` | also reports whether the grids are installed |
