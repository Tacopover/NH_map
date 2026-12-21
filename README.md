# NH Map

A web platform that shows the province of Noord-Holland as a 3D map, with building models (one or more IFC files each) placed on it.

Status: proof of concept in progress. Done: Phase 0 (spikes), Phase 1 (base map and UI shell), Phase 2 (IFC upload and processing), Phase 3 (placement tool), Phase 4 (info card and inspect mode). See [docs/pipeline.md](docs/pipeline.md) for how IFC files are processed, [docs/placement.md](docs/placement.md) for placing them and [docs/interaction.md](docs/interaction.md) for finding and inspecting them. See [docs/poc-plan.md](docs/poc-plan.md) for the plan, [docs/spikes.md](docs/spikes.md) for what the first technical tests showed, and [docs/backlog.md](docs/backlog.md) for what comes after the POC.

## Layout

| Folder | What |
|---|---|
| `apps/web` | Frontend: Vite + React + TypeScript, CesiumJS map |
| `services/api` | Backend: FastAPI, IFC pipeline (IfcOpenShell) |
| `tools/data` | Scripts that prepare data (province outline, Dutch transformation grids) |
| `tools/frag` | IFC → That Open Fragments converter (Node), called by the API |
| `docs` | Plan, spike results, backlog |

## Running locally

Requirements: Node 20+, Python 3.11+.

One-time setup:

```bash
tools/data/fetch_proj_grids.sh
```

```bash
cd tools/frag && npm install
```

The grids give exact NAP heights (RDNAPTRANS 2018); without them the API falls back to an approximate height offset. The Fragments converter is needed for the detail viewer files.

Backend:

```bash
cd services/api
python -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

Uploaded files, converted tiles and the SQLite database go to `data/` (override with `NH_DATA_DIR`).

Frontend (in a second terminal):

```bash
cd apps/web
npm install
npm run dev
```

Open http://localhost:5173.

## Adding buildings

Click **Add building**, drop one or more IFC files, and choose a new or existing building. Each file is processed in the background (properties, geometry, map tiles, viewer file). Georeferenced files land on the map by themselves; others are marked "needs placement" and can be placed by hand.

Select a building in the list or on the map to open its info card. **Zoom in** shows its files and the properties of any element you click; see [docs/interaction.md](docs/interaction.md). To move a building, click **Move / place**. Drag it, turn it, or type RD coordinates; see [docs/placement.md](docs/placement.md).

For debugging, one file can also be converted on the command line:

```bash
cd services/api
python -m app.pipeline.convert path/to/model.ifc /tmp/out
```

## Tests

```bash
cd services/api && pytest
cd apps/web && npm test        # unit tests (vitest)
cd apps/web && PYTHON=.venv/bin/python npm run e2e
```

The last command runs the browser tests (Playwright). It starts the dev server and an API with a temporary data folder (`PYTHON` is resolved from `services/api`), and needs access to PDOK.

## Data sources

Base map data: [PDOK](https://www.pdok.nl) / Kadaster 3D Basisvoorziening, BRT Achtergrondkaart, Luchtfoto and Bestuurlijke Gebieden (CC BY 4.0).
