# NH Map

A web platform that shows the province of Noord-Holland as a 3D map, with building models (one or more IFC files each) placed on it.

Status: proof of concept in progress. Done: Phase 0 (spikes), Phase 1 (base map and UI shell), Phase 2 (IFC upload and processing), Phase 3 (placement tool), Phase 4 (info card and inspect mode), Phase 5 (detail viewer). Next: the improvements in [docs/ux-review.md](docs/ux-review.md), then Phase 6 (performance with large models). See [docs/pipeline.md](docs/pipeline.md) for how IFC files are processed, [docs/placement.md](docs/placement.md) for placing them and [docs/interaction.md](docs/interaction.md) for finding and inspecting them. See [docs/poc-plan.md](docs/poc-plan.md) for the plan, [docs/spikes.md](docs/spikes.md) for what the first technical tests showed, and [docs/backlog.md](docs/backlog.md) for what comes after the POC.

## Layout

| Folder | What |
|---|---|
| `apps/web` | Frontend: Vite + React + TypeScript, CesiumJS map |
| `services/api` | Backend: FastAPI, IFC pipeline (IfcOpenShell) |
| `tools/data` | Scripts that prepare data (province outline, Dutch transformation grids) |
| `tools/frag` | IFC → That Open Fragments converter (Node), called by the API |
| `docs` | Plan, spike results, backlog |

## Running locally

Requirements: **Node 22.12 or newer** (CesiumJS and Vite need it) and **Python 3.11–3.13**. Works on Windows, macOS and Linux. The commands below are for Windows PowerShell; the macOS/Linux variant is shown where it differs.

One-time setup, from the repo root:

```powershell
python tools/data/fetch_proj_grids.py
```

```powershell
cd tools/frag; npm install
```

The grids give exact NAP heights (NLGEO2018); without them the API falls back to an approximate height offset. The Fragments converter is needed for the detail viewer files.

Backend:

```powershell
cd services/api
python -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

On macOS/Linux activate with `. .venv/bin/activate` instead. If PowerShell refuses to run `Activate.ps1`, run `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` once.

Uploaded files, converted tiles and the SQLite database go to `data/` (override with `NH_DATA_DIR`).

**Mesh compression (optional on Windows).** The `meshoptimizer` package makes the model tiles 2–3x smaller, but it only exists as source code and needs a C++ compiler. On macOS/Linux it is installed with the requirements. On Windows it is skipped by default and the API writes uncompressed tiles, which work the same, only larger; the API logs a warning and `/api/health` shows `"compression": false`. To turn compression on, install [Visual Studio Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/) with the "Desktop development with C++" workload, then run `pip install meshoptimizer==0.2.30a0` and re-upload the models.

Frontend (in a second terminal):

```powershell
cd apps/web
npm install
npm run dev
```

Open http://localhost:5173.

## Adding buildings

Click **Add building**, drop one or more IFC files, and choose a new or existing building. Each file is processed in the background (properties, geometry, map tiles, viewer file). Georeferenced files land on the map by themselves; others are marked "needs placement" and can be placed by hand.

Select a building in the list or on the map to open its info card. **Zoom in** shows its files and the properties of any element you click; see [docs/interaction.md](docs/interaction.md). **Open in viewer** opens the building on its own, with a tree of storeys and elements; see [docs/viewer.md](docs/viewer.md). To move a building, click **Move / place**. Drag it, turn it, or type RD coordinates; see [docs/placement.md](docs/placement.md).

For debugging, one file can also be converted on the command line:

```powershell
cd services/api
python -m app.pipeline.convert path/to/model.ifc out
```

## If the map is slow

Open `http://localhost:5173/?fps` to see the frame rate, and check that graphics acceleration is on in the browser settings (System). See [docs/performance.md](docs/performance.md).

## Tests

```powershell
cd services/api; pytest
```

```powershell
cd apps/web; npm test
```

```powershell
cd apps/web; npx playwright install chromium; npm run e2e
```

The first two are the backend tests (pytest) and the frontend unit tests (vitest). The last runs the browser tests (Playwright; the browser install is needed once). It starts the dev server, and an API with a temporary data folder using the Python in `services/api/.venv` (or `$env:PYTHON` if set). If a dev server or API is already running on ports 5173/8000, the tests use those instead, including its database. The browser tests need internet access to PDOK.

## Data sources

Base map data: [PDOK](https://www.pdok.nl) / Kadaster 3D Basisvoorziening, BRT Achtergrondkaart, Luchtfoto and Bestuurlijke Gebieden (CC BY 4.0).
