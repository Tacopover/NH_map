# Phase 0 spike results (2026-12-21)

## Spike A: PDOK base map in CesiumJS — works

- PDOK 3D Basisvoorziening serves everything Cesium needs, free and without a key:
  - terrain (AHN-based DTM) as quantized mesh: `.../collections/digitaalterreinmodel/quantized-mesh`
  - ground surfaces (BGT: roads, water, green) as 3D Tiles 1.1: `.../collections/terreinen/3dtiles/tileset.json`
  - all buildings (with roof shapes) as 3D Tiles 1.1: `.../collections/gebouwen/3dtiles/tileset.json`
- Use the explicit `/tileset.json` URL. The bare `/3dtiles` URL does content negotiation and relative tile paths resolve wrongly.
- **Heights:** terrain and 3D tiles are both in ellipsoidal (WGS84) heights and agree to ~2 cm (Dam square: terrain 45.31 m, tiles 45.30 m). So NAP ≈ ellipsoid − 43.2 m in Amsterdam. Models placed in NAP need this offset; the backend will compute it per building (NLGEO2018).
- Background map (BRT grijs) and aerial photo (Luchtfoto Actueel_orthoHR) load as Web Mercator tiles from `service.pdok.nl`.
- Province outline: PDOK Bestuurlijke Gebieden, simplified to 12 KB (`tools/data/make_province_outline.py`).

## Spike B: IFC → glTF with feature IDs → click in Cesium — works

- IfcOpenShell 0.8 triangulates the buildingSMART Duplex sample (architecture, 215 elements) in ~2 s.
- Our own glTF writer (`services/api/app/pipeline/glb.py`) merges triangles per colour (few draw calls) and stores per vertex an element feature ID (`EXT_mesh_features`) plus a property table (`EXT_structural_metadata`) with GlobalId, IFC class and name. The files pass the Khronos glTF validator.
- Two-level tileset: `shell.glb` (external walls, roofs, slabs, windows, doors; 54 of 215 elements, 220 KB) at distance, `full.glb` (1.7 MB) close up.
- In Cesium, a click returns the element's IFC class, GlobalId and name and highlights it. Example: `IfcWallStandardCase 2O2Fr$t4X7Zf8NOew3FNr2 Basic Wall:Exterior - Brick on Block`.
- Placement math (RD → WGS84 via proj4, ENU frame, rotation corrected for RD grid convergence) puts the model where expected.

## Findings for the next phases

- **PDOK ground surfaces are no longer used** (since 2026-12-28): too heavy, and they flicker against the terrain. See [performance.md](performance.md).
- **IfcOpenShell gave no normals** with the default settings, so the pipeline computes flat normals itself and duplicates vertices only at sharp edges.
- **MEP files are heavy:** the Duplex MEP model (487 elements, round ducts) becomes 14.6 MB uncompressed. Phase 2 needs mesh compression (meshopt or Draco through tools that keep `EXT_mesh_features`) and probably coarser tessellation for round MEP parts. MEP elements are also not in the shell level, so they only load close up, as intended.
- The shell level is currently a subset of elements without mesh simplification. Good enough for small and mid-size buildings; very large models need real HLOD (backlog).
