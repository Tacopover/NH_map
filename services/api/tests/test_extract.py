import ifcopenshell
import pytest

from app.pipeline.extract import georeference_from_coordinates, guess_discipline, project_name, read_metadata
from tests.ifc_factory import make_ifc


def test_project_name_prefers_long_name_over_number(tmp_path):
    p = tmp_path / "a.ifc"
    make_ifc(p, project_name="0001", long_name="Duplex Apartment")
    assert project_name(ifcopenshell.open(str(p)), str(p)) == "Duplex Apartment"


def test_project_name_skips_placeholders(tmp_path):
    p = tmp_path / "Nieuwbouw_Zaandam.ifc"
    make_ifc(p, project_name="Project Number", long_name="Project Name")
    # falls back to the building name
    assert project_name(ifcopenshell.open(str(p)), str(p)) == "Building A"


@pytest.mark.parametrize("name, expected", [
    ("Project_ARCH_v3.ifc", "Architecture"),
    ("12345-BK-model.ifc", "Architecture"),
    ("Project_CO_v2.ifc", "Structure"),
    ("Duplex_Mechanical.ifc", "MEP"),
    ("W-installaties.ifc", "MEP"),
    ("site.ifc", None),
])
def test_guess_discipline(name, expected):
    assert guess_discipline(name) == expected


def test_map_conversion_is_read(tmp_path):
    p = tmp_path / "geo.ifc"
    make_ifc(p, map_conversion={"eastings": 121400.0, "northings": 487300.0, "height": -1.5, "angle_deg": 30})
    meta = read_metadata(ifcopenshell.open(str(p)), str(p))
    g = meta.georeference
    assert g.source == "map_conversion"
    assert g.to_map(0, 0, 0) == pytest.approx((121400.0, 487300.0, -1.5))
    # engineering X axis is turned 30 degrees counter-clockwise on the map
    x, y, _ = g.to_map(10, 0, 0)
    assert (x - 121400.0, y - 487300.0) == pytest.approx((8.660, 5.0), abs=1e-3)


def test_map_conversion_in_mm_model_ignores_scale_one(tmp_path):
    p = tmp_path / "mm.ifc"
    make_ifc(p, mm=True, map_conversion={"eastings": 121400.0, "northings": 487300.0, "scale": 1.0})
    meta = read_metadata(ifcopenshell.open(str(p)), str(p))
    assert meta.length_unit_scale == pytest.approx(0.001)
    # geometry arrives in metres: 10 m east stays 10 m east
    assert meta.georeference.to_map(10, 0, 0)[0] == pytest.approx(121410.0)


def test_storeys_in_metres(tmp_path):
    p = tmp_path / "mm.ifc"
    make_ifc(p, mm=True)
    meta = read_metadata(ifcopenshell.open(str(p)), str(p))
    assert [s.name for s in meta.storeys] == ["Ground floor"]


def test_rd_coordinates_heuristic():
    assert georeference_from_coordinates((121390, 487290, 0), (121410, 487310, 10)).source == "rd_coordinates"
    assert georeference_from_coordinates((-10, -10, 0), (10, 10, 5)) is None
