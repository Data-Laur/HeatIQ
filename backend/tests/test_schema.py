import pandas as pd
import pytest

from app.data import schema, synthetic


def test_normalize_resamples_and_derives_calendar():
    raw = synthetic.generate(days=2, freq="15min")
    df, report = schema.normalize(raw)
    assert len(df) == 48  # 2 days of 15-min data -> 48 hourly rows
    assert report.resampled_from is not None
    assert {"month", "hour", "day_of_week"} <= set(df.columns)
    assert schema.missing_features(df) == []


def test_aliases_and_unit_conversion():
    raw = pd.DataFrame(
        {
            "Time": pd.date_range("2025-01-01", periods=3, freq="h"),
            "IT Power (kW)": [1000, 2000, 3000],
            "Supply Temp (F)": [86, 86, 86],
        }
    )
    df, report = schema.normalize(raw)
    assert df["compute_power_mw"].tolist() == [1.0, 2.0, 3.0]
    assert df["supply_temp_c"].iloc[0] == pytest.approx(30.0)
    assert "it_power_kw" in report.converted


def test_target_derived_from_power_when_unmetered():
    raw = pd.DataFrame(
        {
            "timestamp": pd.date_range("2025-01-01", periods=3, freq="h"),
            "compute_power_mw": [1, 1, 1],
            "accessory_power_mw": [0.1, 0.1, 0.1],
            "supply_temp_c": [30, 30, 30],
        }
    )
    df, report = schema.normalize(raw)
    assert df[schema.TARGET].tolist() == pytest.approx([1.1, 1.1, 1.1])
    assert report.warnings  # user must be told this was estimated


def test_out_of_range_values_become_nan():
    raw = synthetic.generate(days=1)
    raw.loc[5, "supply_temp_c"] = 500
    df, report = schema.normalize(raw)
    assert df["supply_temp_c"].max() < 100
    assert any("supply_temp_c" in w for w in report.warnings)


def test_missing_timestamp_raises():
    with pytest.raises(schema.SchemaError):
        schema.normalize(pd.DataFrame({"compute_power_mw": [1, 2]}))


def test_check_columns_header_only_lists_what_is_missing():
    with pytest.raises(schema.SchemaMismatch) as exc:
        schema.check_columns(["Time", "CPU1_Temperature", "Power"])
    d = exc.value.to_dict()
    assert [m["requirement"] for m in d["missing_required"]] == [
        "heat quantity",
        "heat temperature",
    ]
    assert {h["column"] for h in d["hints"]} == {"CPU1_Temperature", "Power"}


def test_check_columns_accepts_kw_and_fahrenheit_aliases():
    schema.check_columns(["time", "IT Power (kW)", "Supply Temp (F)"])  # no raise


def test_shuffled_data_is_flagged():
    raw = synthetic.generate(days=30, seed=3)
    shuffled = raw.assign(
        compute_power_mw=raw["compute_power_mw"].sample(frac=1, random_state=0).to_numpy()
    )
    _, report = schema.normalize(shuffled)
    assert any("autocorrelation" in w for w in report.warnings)
    _, clean_report = schema.normalize(raw)
    assert not any("autocorrelation" in w for w in clean_report.warnings)
