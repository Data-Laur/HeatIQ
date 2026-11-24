import pandas as pd
import pytest

from app.data import prepare_frontier, schema

HEADER = (
    "Date/Time,SubLoop1_WasteHeat,SubLoop2_WasteHeat,SubLoop3_WasteHeat,Overall_WasteHeat,"
    "Overall-average Coolant Return Temp,Overall Coolant Supply Temp,Overall Coolant FLow,"
    "Frontier Compute Power,Frontier Facility accessory Power,Frontier Total Power,"
    "Power Usage Effectiveness\xa0,,\n"
    "TimeStamp, (MW),(MW), (MW), (MW),(deg C),(deg C),(gpm), (MW), (MW), (MW),-,,\n"
)


@pytest.fixture()
def frontier_csv(tmp_path):
    """Same quirks as the real export: units row, trailing empty columns,
    US-Eastern local timestamps, and a cooling-meter dropout."""
    rows = []
    for i, t in enumerate(pd.date_range("2023-03-11 22:00", periods=6 * 8, freq="10min")):
        flow = 0.0 if i in (10, 11) else 3000.0  # meter dropout
        heat = 0.0 if flow == 0 else 9.0
        rows.append(
            f"{t.month}/{t.day}/{t:%y} {t.hour}:{t:%M},1,2,{heat - 3},{heat},31.0,20.0,{flow},"
            f"11.0,0.6,11.6,1.05,,"
        )
    path = tmp_path / "frontier_raw.csv"
    path.write_text(HEADER + "\n".join(rows) + "\n")
    return path


def test_maps_return_temperature_not_cold_supply(frontier_csv):
    df, _ = prepare_frontier.prepare(frontier_csv)
    # The hot return water (31 C) is the recoverable heat temperature, not
    # the 20 C water going INTO the machine.
    assert df["supply_temp_c"].dropna().eq(31.0).all()
    assert list(df.columns) == ["timestamp", *prepare_frontier.COLUMN_MAP.values()]


def test_local_time_converted_to_utc(frontier_csv):
    df, _ = prepare_frontier.prepare(frontier_csv)
    # 2023-03-11 22:00 EST == 2023-03-12 03:00 UTC
    assert df["timestamp"].iloc[0] == pd.Timestamp("2023-03-12 03:00", tz="UTC")


def test_zero_flow_with_running_compute_is_dropout(frontier_csv):
    _, notes = prepare_frontier.prepare(frontier_csv)
    assert any("meter dropout" in n for n in notes)
    raw = prepare_frontier.read_raw(frontier_csv)
    df = raw[list(prepare_frontier.COLUMN_MAP)].rename(columns=prepare_frontier.COLUMN_MAP)
    df.insert(0, "timestamp", pd.Timestamp("2023-01-01", tz="UTC"))
    cleaned, _ = prepare_frontier.clean(df)
    assert cleaned["total_waste_heat_mw"].isna().sum() == 2
    assert cleaned["compute_power_mw"].notna().all()  # power readings are kept


def test_output_is_complete_for_the_model(frontier_csv):
    df, _ = prepare_frontier.prepare(frontier_csv)
    assert schema.missing_features(schema.normalize(df)[0]) == []
    assert schema.missing_optional(schema.normalize(df)[0]) == []
