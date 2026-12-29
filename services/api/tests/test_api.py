"""End-to-end API tests: upload -> background processing -> results."""
import shutil
import time

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import inspect, text

from app import config, db
from app.main import app
from tests.ifc_factory import make_ifc


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as c:
        yield c


def _upload(client, building_id, *paths):
    files = [("files", (p.name, p.read_bytes(), "application/octet-stream")) for p in paths]
    r = client.post(f"/api/buildings/{building_id}/models", files=files)
    assert r.status_code == 201, r.text
    return r.json()


def _wait(client, building_id, timeout=120):
    end = time.time() + timeout
    while time.time() < end:
        b = client.get(f"/api/buildings/{building_id}").json()
        if b["status"] != "processing":
            return b
        time.sleep(0.3)
    raise AssertionError("processing did not finish")


def test_georeferenced_upload_is_placed_and_processed(client, tmp_path):
    p = tmp_path / "Kantoor_ARCH.ifc"
    outer, _ = make_ifc(p, long_name="Kantoor Haarlem",
                        map_conversion={"eastings": 103900.0, "northings": 488200.0, "height": 0.5, "angle_deg": 15})
    b = client.post("/api/buildings", json={}).json()
    models = _upload(client, b["id"], p)
    assert models[0]["status"] == "queued"
    b = _wait(client, b["id"])

    assert b["name"] == "Kantoor Haarlem"
    assert b["status"] == "placed"
    pl = b["placement"]
    assert pl["source"] == "map_conversion"
    assert pl["rotationDeg"] == pytest.approx(-15)
    assert 41 < pl["geoidOffset"] < 44
    m = b["models"][0]
    assert m["status"] == "done", m["error"]
    assert m["discipline"] == "Architecture"
    assert m["elementCount"] == 2 and m["shellElementCount"] == 1
    assert len(m["footprint"]) >= 4
    assert client.get(m["tilesetUrl"]).status_code == 200
    assert client.get(m["tilesetUrl"].replace("tileset.json", "full.glb")).status_code == 200
    assert m["fragUrl"] and client.get(m["fragUrl"]).status_code == 200

    e = client.get(f"/api/models/{m['id']}/elements/{outer}").json()
    assert e["ifcClass"] == "IfcWall"
    assert e["storey"] == "Ground floor"
    assert e["psets"]["Pset_WallCommon"]["FireRating"] == "60"
    classes = client.get(f"/api/models/{m['id']}/classes").json()
    assert "IfcWall" in classes and "IfcBuildingStorey" in classes


def test_model_drawn_in_rd_coordinates_is_placed(client, tmp_path):
    p = tmp_path / "rd.ifc"
    make_ifc(p, wall_origin=(121400.0, 487300.0, 1.0))
    b = client.post("/api/buildings", json={"name": "Drawn in RD"}).json()
    _upload(client, b["id"], p)
    b = _wait(client, b["id"])
    assert b["name"] == "Drawn in RD"  # a typed name is kept
    assert b["placement"]["source"] == "rd_coordinates"
    # walls span x 121400-121405 and 121410-121415: footprint centre 121407.5
    assert b["placement"]["rdX"] == pytest.approx(121407.5, abs=0.01)
    assert b["placement"]["napZ"] == pytest.approx(1.0, abs=0.01)


def test_unplaced_building_can_be_placed_by_hand(client, tmp_path):
    p = tmp_path / "local.ifc"
    make_ifc(p)
    b = client.post("/api/buildings", json={}).json()
    _upload(client, b["id"], p)
    b = _wait(client, b["id"])
    assert b["status"] == "needs_placement"
    r = client.patch(f"/api/buildings/{b['id']}",
                     json={"placement": {"rdX": 121000, "rdY": 487000, "napZ": 0, "rotationDeg": 10}})
    assert r.json()["status"] == "placed"
    assert r.json()["placement"]["source"] == "manual"


def test_second_file_shares_the_building_origin(client, tmp_path):
    a, b_ = tmp_path / "a.ifc", tmp_path / "b.ifc"
    make_ifc(a)
    make_ifc(b_, wall_origin=(50.0, 0.0, 0.0))
    b = client.post("/api/buildings", json={}).json()
    _upload(client, b["id"], a, b_)
    b = _wait(client, b["id"])
    m1, m2 = b["models"]
    # same origin, so the second model's bounds are shifted by 50 m
    assert m2["bounds"][0][0] - m1["bounds"][0][0] == pytest.approx(50.0, abs=0.01)


def test_rejects_non_ifc(client):
    b = client.post("/api/buildings", json={}).json()
    r = client.post(f"/api/buildings/{b['id']}/models", files=[("files", ("notes.txt", b"hi", "text/plain"))])
    assert r.status_code == 400


def test_broken_ifc_reports_error(client, tmp_path):
    p = tmp_path / "broken.ifc"
    p.write_text("ISO-10303-21; this is not an IFC file")
    b = client.post("/api/buildings", json={}).json()
    _upload(client, b["id"], p)
    b = _wait(client, b["id"])
    assert b["status"] == "error"
    assert b["models"][0]["error"]


def test_viewer_file_failure_is_explained_and_can_be_retried(client, tmp_path, monkeypatch):
    # The converter without its packages, as when "npm install" was never run in tools/frag.
    bare = tmp_path / "frag" / "ifc-to-frag.mjs"
    bare.parent.mkdir()
    shutil.copy(config.FRAG_CONVERTER, bare)
    p = tmp_path / "a.ifc"
    make_ifc(p)
    b = client.post("/api/buildings", json={}).json()
    with monkeypatch.context() as patch:
        patch.setattr(config, "FRAG_CONVERTER", str(bare))
        assert client.get("/api/health").json()["viewerFiles"] is False
        _upload(client, b["id"], p)
        m = _wait(client, b["id"])["models"][0]
    assert (m["status"], m["viewerStatus"], m["fragUrl"]) == ("done", "error", None)
    assert "npm install" in m["viewerError"]
    assert m["tilesetUrl"]

    m = client.post(f"/api/buildings/{b['id']}/viewer-files").json()["models"][0]
    assert (m["status"], m["viewerError"]) == ("done", None) and m["tilesetUrl"]  # stays on the map
    end = time.time() + 60
    while m["viewerStatus"] == "running" and time.time() < end:
        time.sleep(0.2)
        m = client.get(f"/api/models/{m['id']}").json()
    assert m["viewerStatus"] == "done"
    assert client.get(m["fragUrl"]).status_code == 200


def test_new_columns_are_added_to_an_existing_database(client):
    with db.engine.begin() as con:
        con.execute(text("ALTER TABLE ifcmodel DROP COLUMN frag_error"))
    db.init_db()
    assert "frag_error" in {c["name"] for c in inspect(db.engine).get_columns("ifcmodel")}


def test_delete_building(client, tmp_path):
    b = client.post("/api/buildings", json={}).json()
    assert client.delete(f"/api/buildings/{b['id']}").status_code == 204
    assert client.get(f"/api/buildings/{b['id']}").status_code == 404


def test_geoid_lookup(client):
    r = client.get("/api/geo/geoid", params={"rdX": 121000, "rdY": 487000})
    assert r.status_code == 200
    body = r.json()
    assert 41 < body["geoidOffset"] < 44
    assert client.get("/api/geo/geoid", params={"rdX": 0, "rdY": 0}).status_code == 422


def test_manual_placement_and_file_offset(client, tmp_path):
    p = tmp_path / "Loods_ARCH.ifc"
    make_ifc(p, long_name="Loods")  # no georeferencing
    b = client.post("/api/buildings", json={}).json()
    _upload(client, b["id"], p)
    b = _wait(client, b["id"])
    assert b["status"] == "needs_placement" and b["placement"] is None
    assert b["layers"][0]["footprint"]

    r = client.patch(f"/api/buildings/{b['id']}",
                     json={"placement": {"rdX": 110000, "rdY": 500000, "napZ": -1.5, "rotationDeg": 12}})
    assert r.status_code == 200
    pl = r.json()["placement"]
    assert pl["source"] == "manual" and pl["napZ"] == -1.5 and pl["rotationDeg"] == 12
    assert r.json()["status"] == "placed"

    model_id = b["models"][0]["id"]
    r = client.patch(f"/api/models/{model_id}", json={"offset": {"x": 1, "y": 2, "z": 0.5, "rotationDeg": 3}})
    assert r.json()["offset"] == {"x": 1, "y": 2, "z": 0.5, "rotationDeg": 3}
    layer = client.get("/api/buildings").json()
    layer = next(x for x in layer if x["id"] == b["id"])["layers"][0]
    assert layer["offset"]["rotationDeg"] == 3

    # Putting a building back on a file's georeference keeps that as the source.
    r = client.patch(f"/api/buildings/{b['id']}", json={"placement": {
        "rdX": 110000, "rdY": 500000, "napZ": 0, "rotationDeg": 0, "source": "map_conversion"}})
    assert r.json()["placement"]["source"] == "map_conversion"
    r = client.patch(f"/api/buildings/{b['id']}", json={"placement": {
        "rdX": 110000, "rdY": 500000, "napZ": 0, "source": "bogus"}})
    assert r.status_code == 422
