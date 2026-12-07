import io

import pytest

from app.data import synthetic


def test_health(client):
    assert client.get("/api/health").json() == {"status": "ok"}


def test_list_datasets_reports_availability(client):
    items = {d["id"]: d for d in client.get("/api/datasets").json()}
    assert items["synthetic-small"]["available"] is True
    assert items["oslo-eqcam"]["available"] is False  # not in the temp dir
    assert items["tuwien-vienna"]["role"] == "mismatch"


def test_upload_then_scorecard(client):
    buf = io.StringIO()
    synthetic.generate(days=10, seed=9).to_csv(buf, index=False)
    r = client.post("/api/upload", files={"file": ("site.csv", buf.getvalue(), "text/csv")})
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["capabilities"]["forecast"] is True
    sc = client.get("/api/scorecard", params={"dataset_id": body["id"]})
    assert sc.status_code == 200
    assert sc.json()["kpis"]["hours"] == 240


def test_upload_rejects_garbage(client):
    r = client.post("/api/upload", files={"file": ("x.csv", "a,b\n1,2\n", "text/csv")})
    assert r.status_code == 422
    assert r.json()["detail"]["error"] == "schema_mismatch"


def test_mismatch_sample_returns_structured_422(client):
    r = client.get("/api/datasets/tuwien-vienna")
    assert r.status_code == 422
    d = r.json()["detail"]
    assert {m["requirement"] for m in d["missing_required"]} == {
        "heat quantity",
        "heat temperature",
    }
    assert "accessory_power_mw" in {m["column"] for m in d["missing_recommended"]}
    hinted = {h["column"] for h in d["hints"]}
    assert {"CPU1_Temperature", "Power", "CPU_Load"} <= hinted
    # Every analytics endpoint gives the same helpful error, not a 500.
    sc = client.get("/api/scorecard", params={"dataset_id": "tuwien-vienna"})
    assert sc.status_code == 422


def test_air_cooled_upload_without_flow_can_forecast(client):
    buf = io.StringIO()
    synthetic.generate(days=21, seed=11).drop(columns=["total_flow_gpm"]).to_csv(buf, index=False)
    up = client.post("/api/upload", files={"file": ("air.csv", buf.getvalue(), "text/csv")}).json()
    assert up["capabilities"]["forecast"] is True
    assert up["missing_optional"] == ["total_flow_gpm"]
    r = client.post("/api/forecast", json={"dataset_id": up["id"], "horizon_hours": 12})
    assert r.status_code == 200, r.text
    body = r.json()
    # The global model was trained WITH flow, so a site without it gets a site model.
    assert body["model"]["scope"] == "site"
    assert body["points"][0]["features"]["total_flow_gpm"] is None  # NaN -> JSON null


def test_upload_rejects_bad_extension(client):
    r = client.post("/api/upload", files={"file": ("x.xlsx", b"PK..", "application/zip")})
    assert r.status_code == 422


def test_unknown_dataset_404(client):
    assert client.get("/api/scorecard", params={"dataset_id": "nope"}).status_code == 404


def test_business_case_validates_bounds(client):
    r = client.post(
        "/api/business-case",
        json={"dataset_id": "synthetic-small", "assumptions": {"capture_fraction": 1.5}},
    )
    assert r.status_code == 422


def test_business_case_ok(client):
    r = client.post("/api/business-case", json={"dataset_id": "synthetic-small"})
    assert r.status_code == 200
    assert r.json()["npv_usd"] is not None


def test_forecast_with_shap(client):
    r = client.post("/api/forecast", json={"dataset_id": "synthetic-small", "horizon_hours": 24})
    assert r.status_code == 200, r.text
    body = r.json()
    assert len(body["points"]) == 24
    p = body["points"][0]
    assert p["lower_mw"] <= p["predicted_mw"] <= p["upper_mw"]
    assert set(p["shap"]) == set(p["features"])
    assert body["importance"][0]["mean_abs_shap_mw"] >= body["importance"][-1]["mean_abs_shap_mw"]


def test_frontier_scale_uses_global_model(client):
    r = client.post("/api/forecast", json={"dataset_id": "frontier", "horizon_hours": 6})
    assert r.json()["model"]["scope"] == "global"


def test_simulated_flag_reaches_list_and_summary(client):
    items = {d["id"]: d for d in client.get("/api/datasets").json()}
    assert items["oslo-eqcam"]["simulated"] is True
    assert items["synthetic-small"]["simulated"] is True
    assert items["frontier"]["simulated"] is False  # real ORNL telemetry
    summary = client.get("/api/datasets/synthetic-small").json()
    assert summary["simulated"] is True


def test_timezones_endpoint(client):
    tzs = client.get("/api/timezones").json()
    assert tzs[0] == "UTC"
    assert {"US/Eastern", "US/Pacific", "Europe/Oslo", "Europe/Vienna"} <= set(tzs)


def test_upload_stores_timezone_and_defaults_to_utc(client):
    buf = io.StringIO()
    synthetic.generate(days=5, seed=12).to_csv(buf, index=False)
    files = {"file": ("site.csv", buf.getvalue(), "text/csv")}
    default = client.post("/api/upload", files=files).json()
    assert default["timezone"] == "UTC"
    oslo = client.post("/api/upload", files=files, data={"timezone": "Europe/Oslo"}).json()
    assert oslo["timezone"] == "Europe/Oslo"
    assert client.get(f"/api/datasets/{oslo['id']}").json()["timezone"] == "Europe/Oslo"


def test_upload_rejects_unknown_timezone(client):
    files = {"file": ("site.csv", "timestamp,compute_power_mw,supply_temp_c\n", "text/csv")}
    r = client.post("/api/upload", files=files, data={"timezone": "Mars/Olympus"})
    assert r.status_code == 422
    assert "Unsupported timezone" in r.json()["detail"]


def test_sample_timezones(client):
    items = {d["id"]: d for d in client.get("/api/datasets").json()}
    assert items["frontier"]["timezone"] == "US/Eastern"
    assert items["oslo-eqcam"]["timezone"] == "Europe/Oslo"
    assert items["synthetic-small"]["timezone"] == "UTC"


def test_check_columns_endpoint(client):
    ok = client.post(
        "/api/check-columns", json={"columns": ["time", "IT Power (kW)", "Supply Temp (F)"]}
    )
    assert ok.status_code == 200
    bad = client.post("/api/check-columns", json={"columns": ["Time", "CPU1_Temperature"]})
    assert bad.status_code == 422
    assert bad.json()["detail"]["known_source"] is None


def test_raw_oslo_header_is_recognised(client):
    cols = ["timestamp", "GHI", "IT_Load", "Total_Load", "CoolingPower", "PUE", "OutletTemp"]
    d = client.post("/api/check-columns", json={"columns": cols}).json()["detail"]
    assert d["known_source"]["sample_id"] == "oslo-eqcam"


def test_config_exposes_upload_limit(client):
    cfg = client.get("/api/config").json()
    assert cfg["max_upload_mb"] == 50
    assert "UTC" in cfg["timezones"]


def test_sample_locations(client):
    items = {d["id"]: d for d in client.get("/api/datasets").json()}
    assert items["frontier"]["location"] == "Oak Ridge, Tennessee"
    assert items["synthetic-small"]["location"] is None


def test_forecast_shap_waterfall_adds_up(client):
    """Every hour: base value + all contributions == the forecast.

    This is the property the SHAP waterfall chart draws. A stakeholder asked
    whether it really adds up; this test is the standing answer.
    """
    r = client.post("/api/forecast", json={"dataset_id": "synthetic-small", "horizon_hours": 48})
    body = r.json()
    base = body["base_value_mw"]
    for p in body["points"]:
        total = base + sum(v for v in p["shap"].values() if v is not None)
        # Values are rounded to 3-4 decimals in the response.
        assert abs(total - p["predicted_mw"]) < 0.005, p["t"]


def test_methods_lists_the_factors_the_maths_uses(client):
    m = client.get("/api/methods").json()
    gas = m["emission_factors"]["natural_gas"]
    # The derived factor matches its stated inputs: 53.06 kg/MMBtu x 3.412 / 0.90
    assert gas["t_co2_per_mwh_th"] == pytest.approx(53.06 * 3.412 / 0.90 / 1000, abs=0.01)
    assert m["business_case_defaults"]["displaced_heat_tco2_per_mwh"] == gas["t_co2_per_mwh_th"]
    assert sum(m["scorecard_weights"].values()) == pytest.approx(1.0)
    assert m["model"]["r2"] is not None


def test_business_case_and_sustainability_report_the_same_co2(client):
    """Both pages must agree: same gas factor, same location-based grid."""
    b = client.post("/api/business-case", json={"dataset_id": "frontier"}).json()
    s = client.post("/api/sustainability", json={"dataset_id": "frontier"}).json()
    assert b["assumptions"]["grid_tco2_per_mwh"] == pytest.approx(s["grid"]["g_per_kwh"] / 1000)
    assert b["annual_co2_avoided_t"] == pytest.approx(s["carbon"]["net_avoided_t"], abs=1)
