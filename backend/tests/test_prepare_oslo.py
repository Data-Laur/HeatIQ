import numpy as np
import pandas as pd
import pytest

from app.data import prepare_oslo, schema


@pytest.fixture()
def oslo_csv(tmp_path):
    """A tiny file shaped like NUHEIC_Oslo_EQCAM_Dataset.csv (10-min rows, kW)."""
    n = 6 * 24 * 3
    rng = np.random.default_rng(0)
    it = 600 + 50 * np.sin(np.arange(n) / 20)
    total = it * 1.5
    df = pd.DataFrame(
        {
            "timestamp": pd.date_range("2022-02-03", periods=n, freq="10min").astype(str),
            "GHI": rng.random(n),  # an unrelated column the mapper must ignore
            "IT_Load": it,
            "Total_Load": total,
            "CoolingPower": it * 0.3,
            "PUE": total / it,
            "InletTemp": 22.0,
            "OutletTemp": 31.0,
            "FanSpeed": 2000.0,
        }
    )
    path = tmp_path / "oslo.csv"
    df.to_csv(path, index=False)
    return path


def test_mapper_produces_canonical_hourly_schema(oslo_csv):
    df, notes = prepare_oslo.prepare(oslo_csv)
    assert list(df.columns) == ["timestamp", *prepare_oslo.COLUMN_MAP]
    assert len(df) == 72  # 3 days of 10-min rows -> 72 hourly rows
    assert df["compute_power_mw"].between(0.5, 0.7).all()  # kW -> MW
    assert df["accessory_power_mw"].mean() == pytest.approx(
        df["compute_power_mw"].mean() * 0.5, rel=1e-3
    )
    assert df["supply_temp_c"].eq(31.0).all()  # exhaust air = heat source temperature
    # Heat = IT + cooling electrical input.
    np.testing.assert_allclose(df["total_waste_heat_mw"], df["compute_power_mw"] * 1.3, rtol=1e-3)
    assert any("PUE == Total_Load / IT_Load" in n for n in notes)


def test_mapped_output_is_forecastable_without_flow(oslo_csv):
    df, _ = prepare_oslo.prepare(oslo_csv)
    renormalized, _ = schema.normalize(df)
    assert schema.missing_features(renormalized) == []
    assert schema.missing_optional(renormalized) == ["total_flow_gpm"]
