import pytest

from app.analytics import sustainability as sus
from app.data import schema, synthetic


@pytest.fixture(scope="module")
def df():
    return schema.normalize(synthetic.generate(days=30, seed=21))[0]


def run(df, **kw):
    return sus.compute(df, sus.SustainabilityAssumptions(**kw), threshold_c=30, tz="UTC")


def test_ere_identity_and_bounds(df):
    e = run(df)["energy"]
    assert 0 <= e["erf"] <= 1
    # Green Grid identity: ERE = (1 - ERF) * PUE
    assert e["ere"] == pytest.approx((1 - e["erf"]) * e["pue"], abs=2e-3)


def test_no_reuse_means_ere_equals_pue(df):
    e = run(df, capture_fraction=0)["energy"]
    assert e["erf"] == 0
    assert e["ere"] == pytest.approx(e["pue"], abs=1e-3)


def test_facility_emissions_scale_with_grid(df):
    clean = run(df, grid_g_per_kwh=30)["carbon"]["facility_t"]
    dirty = run(df, grid_g_per_kwh=600)["carbon"]["facility_t"]
    assert dirty == pytest.approx(clean * 20, rel=0.01)


def test_grid_defaults_to_location(df):
    us = sus.compute(df, sus.SustainabilityAssumptions(), 30, tz="US/Eastern")
    assert us["grid"]["suggested"]["id"] == "united-states"
    assert us["grid"]["g_per_kwh"] == 384
    assert run(df)["grid"]["suggested"]["id"] == "world"  # UTC -> no location


def test_hotter_coolant_means_more_direct_hours_and_less_electricity(df):
    lever = run(df)["temperature_lever"]
    direct = [p["pct_hours_direct"] for p in lever]
    elec = [p["recovery_electricity_mwh"] for p in lever]
    assert direct == sorted(direct)
    assert elec == sorted(elec, reverse=True)


def test_grid_comparison_covers_presets(df):
    rows = run(df)["grid_comparison"]
    assert [r["id"] for r in rows] == [p["id"] for p in sus.GRID_PRESETS]
    fp = [r["facility_t"] for r in rows]
    assert fp == sorted(fp)  # presets are ordered clean -> carbon-heavy


def test_endpoint(client):
    r = client.post("/api/sustainability", json={"dataset_id": "synthetic-small"})
    assert r.status_code == 200, r.text
    assert r.json()["energy"]["erf"] > 0
    bad = client.post(
        "/api/sustainability",
        json={"dataset_id": "synthetic-small", "assumptions": {"grid_g_per_kwh": -5}},
    )
    assert bad.status_code == 422
