import pytest

from app.analytics import retrofit as rf
from app.data import schema, synthetic


@pytest.fixture(scope="module")
def df():
    return schema.normalize(synthetic.generate(days=30, seed=31))[0]


def run(df, **kw):
    return rf.compute(df, rf.RetrofitAssumptions(**kw), threshold_c=30, tz="UTC")


def test_cop_falls_as_lift_grows():
    assert rf.estimate_cop(30, 45) > rf.estimate_cop(30, 55) > rf.estimate_cop(30, 80)
    assert rf.estimate_cop(40, 20) is None  # no lift needed


def test_hotter_network_needs_more_heat_pump_power(df):
    def hp_mw(network):
        hp = next(e for e in run(df, network=network)["equipment"] if e["item"] == "Heat pump")
        return float(hp["size"].split("heat out, ")[1].split(" MW")[0])

    assert hp_mw("dh3") > hp_mw("dh4") > hp_mw("building")


def test_pipe_sizing_rounds_up_to_nominal():
    assert rf.nominal_pipe(100) in rf.NOMINAL_DN
    assert rf.nominal_pipe(400) > rf.nominal_pipe(100)
    assert rf.nominal_pipe(0) is None


def test_cooling_backup_is_always_the_first_operational_flag(df):
    flags = run(df)["watch_outs"]
    assert flags[0]["title"].startswith("Data center cooling must never depend")


def test_air_cooled_site_is_flagged(df):
    flags = run(df.drop(columns=["total_flow_gpm"]))["watch_outs"]
    assert any("air-cooled" in f["title"] for f in flags)


def test_region_notes_follow_timezone(df):
    us = rf.compute(df, rf.RetrofitAssumptions(), 30, tz="US/Eastern")["region_notes"]
    assert any("District heating is uncommon in the US" in n for n in us)
    assert run(df)["region_notes"] == rf.GENERIC_NOTES


def test_endpoint(client):
    ok = client.post("/api/retrofit", json={"dataset_id": "synthetic-small"})
    assert ok.status_code == 200
    assert ok.json()["disclaimer"].startswith("Screening-level")
    bad = client.post(
        "/api/retrofit", json={"dataset_id": "synthetic-small", "assumptions": {"network": "nope"}}
    )
    assert bad.status_code == 422


def test_distribution_cost_grows_with_distance_and_urban_setting(df):
    def d(**kw):
        return run(df, **kw)["distribution"]

    near, far = d(distance_km=0.5), d(distance_km=5)
    assert far["pipe_capex_usd"] == pytest.approx(near["pipe_capex_usd"] * 10, rel=1e-3)
    assert far["heat_loss_mwh_t_per_year"] > near["heat_loss_mwh_t_per_year"]
    assert far["cost_at_building_usd_per_mwh_t"] > near["cost_at_building_usd_per_mwh_t"]
    assert d(setting="urban")["pipe_capex_usd"] > d(setting="rural")["pipe_capex_usd"]


def test_cost_at_building_includes_plant_and_pipe(df):
    x = run(df)["distribution"]
    assert (
        x["cost_at_building_usd_per_mwh_t"]
        >= x["plant_cost_usd_per_mwh_t"] + x["distribution_cost_usd_per_mwh_t"] - 0.01
    )  # losses can only add to it


def test_hotter_network_costs_more_at_the_plant(df):
    def plant(network):
        return run(df, network=network)["distribution"]["plant_cost_usd_per_mwh_t"]

    assert plant("dh3") > plant("dh4") > plant("building")


def test_fahrenheit_text_converts_levels_and_differences(df):
    eq = run(df, temp_unit="F", network="dh4")["equipment"]
    conn = next(e for e in eq if e["item"] == "Network connection")
    assert "131 °F supply" in conn["detail"]  # 55 C
    assert "45 °F difference" in conn["detail"]  # 25 K difference, not 77 F
    assert "°C" not in " ".join(e["detail"] for e in eq)
