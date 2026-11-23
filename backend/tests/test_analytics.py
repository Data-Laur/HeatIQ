import pytest

from app.analytics import business_case, scorecard
from app.data import schema, synthetic


@pytest.fixture(scope="module")
def df():
    return schema.normalize(synthetic.generate(days=30))[0]


def test_scorecard_axes_bounded(df):
    sc = scorecard.compute(df, threshold_c=30)
    assert len(sc["axes"]) == 5
    assert all(0 <= a["score"] <= 100 for a in sc["axes"])
    assert sc["grade"] in "ABCDF"
    assert len(sc["timeseries"]) <= scorecard.MAX_TIMESERIES_POINTS


def test_lower_threshold_raises_thermal_grade(df):
    hi = scorecard.compute(df, threshold_c=35)["axes"][0]["score"]
    lo = scorecard.compute(df, threshold_c=20)["axes"][0]["score"]
    assert lo > hi


def test_business_case_energy_balance(df):
    a = business_case.Assumptions()
    r = business_case.compute(df, a, threshold_c=30)
    assert r["annual_heat_delivered_mwh"] > 0
    assert r["cashflow"][0]["net"] == -r["capex_usd"]
    assert len(r["cashflow"]) == a.lifetime_years + 1


def test_higher_heat_price_improves_npv(df):
    cheap = business_case.compute(df, business_case.Assumptions(heat_price_usd_per_mwh=20), 30)
    dear = business_case.compute(df, business_case.Assumptions(heat_price_usd_per_mwh=60), 30)
    assert dear["npv_usd"] > cheap["npv_usd"]


def test_all_direct_use_needs_no_heat_pump_power(df):
    # With the threshold far below the loop temperature every hour is direct
    # use, so electricity is only the small pumping fraction.
    a = business_case.Assumptions(aux_power_fraction=0)
    r = business_case.compute(df, a, threshold_c=-50)
    assert r["pct_hours_direct"] == 100
    assert r["annual_electricity_mwh"] == 0
