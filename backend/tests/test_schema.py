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


def _naive_frame(start, periods=6):
    return pd.DataFrame(
        {
            "timestamp": pd.date_range(start, periods=periods, freq="h").strftime("%Y-%m-%d %H:%M"),
            "compute_power_mw": 1.0,
            "supply_temp_c": 30.0,
        }
    )


def test_naive_timestamps_read_in_facility_timezone():
    # 09:00 in New York in January (EST, UTC-5) is 14:00 UTC.
    df, report = schema.normalize(_naive_frame("2023-01-10 09:00"), tz="US/Eastern")
    assert df["timestamp"].iloc[0] == pd.Timestamp("2023-01-10 14:00", tz="UTC")
    assert report.localized_from == "US/Eastern"
    # Calendar features are LOCAL: the model sees "9 am", not "2 pm".
    assert df["hour"].iloc[0] == 9


def test_offset_timestamps_ignore_facility_timezone():
    raw = _naive_frame("2023-01-10 14:00")
    raw["timestamp"] = raw["timestamp"] + "+00:00"
    df, report = schema.normalize(raw, tz="Europe/Oslo")
    assert df["timestamp"].iloc[0] == pd.Timestamp("2023-01-10 14:00", tz="UTC")
    assert report.localized_from is None
    assert df["hour"].iloc[0] == 15  # 14:00 UTC is 15:00 in Oslo (CET)


def test_spring_forward_gap_does_not_crash():
    # 02:00-02:59 doesn't exist in New York on 2023-03-12.
    df, _ = schema.normalize(_naive_frame("2023-03-12 00:00", periods=5), tz="US/Eastern")
    assert df["timestamp"].is_monotonic_increasing


def test_fall_back_repeated_hour_is_inferred():
    # 01:00-01:59 happens twice in New York on 2023-11-05.
    ts = ["2023-11-05 00:00", "2023-11-05 01:00", "2023-11-05 01:00", "2023-11-05 02:00"]
    raw = pd.DataFrame({"timestamp": ts, "compute_power_mw": 1.0, "supply_temp_c": 30.0})
    df, _ = schema.normalize(raw, tz="US/Eastern")
    assert df["timestamp"].is_unique
    assert len(df) == 4


def test_unknown_timezone_rejected():
    with pytest.raises(schema.SchemaError):
        schema.normalize(_naive_frame("2023-01-01"), tz="Mars/Olympus")
