# NH Map

A web platform that shows the province of Noord-Holland as a 3D map, with building models (one or more IFC files each) placed on it.

Status: proof of concept in progress. Done: Phase 0 (spikes), Phase 1 (base map and UI shell). See [docs/poc-plan.md](docs/poc-plan.md) for the plan, [docs/spikes.md](docs/spikes.md) for what the first technical tests showed, and [docs/backlog.md](docs/backlog.md) for what comes after the POC.

## Layout

| Folder | What |
|---|---|
| `apps/web` | Frontend: Vite + React + TypeScript, CesiumJS map |
| `services/api` | Backend: FastAPI, IFC pipeline (IfcOpenShell) |
| `tools/data` | One-off scripts that prepare static data (province outline) |
| `docs` | Plan, spike results, backlog |

## Running locally

Requirements: Node 20+, Python 3.11+.

Backend:

```bash
cd services/api
python -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

Frontend (in a second terminal):

```bash
cd apps/web
npm install
npm run dev
```

Open http://localhost:5173.

## Converting an IFC file by hand

Until the upload flow exists (Phase 2), a model can be converted on the command line:

```bash
cd services/api
python -m app.pipeline.convert path/to/model.ifc ../../apps/web/public/spike/my-model
```

This writes `tileset.json`, `shell.glb` (outer shell, shown from a distance) and `full.glb` (all elements, loaded when the camera is close).

## Tests

```bash
cd services/api && pytest
cd apps/web && npm test        # unit tests (vitest)
cd apps/web && npm run e2e     # browser smoke tests (Playwright; needs access to PDOK)
```

## Data sources

Base map data: [PDOK](https://www.pdok.nl) / Kadaster 3D Basisvoorziening, BRT Achtergrondkaart, Luchtfoto and Bestuurlijke Gebieden (CC BY 4.0).
