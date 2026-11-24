"""Synthetic data-center telemetry generator.

Why synthetic data at all?
  * Tests need small, deterministic data (same seed -> same numbers) that we
    can commit to git. Real customer data usually can't be committed.
  * Demos shouldn't depend on a 100 MB download.
  * It lets us sanity-check the model: we KNOW the true relationship, so if
    XGBoost can't learn it, the bug is in our pipeline.

The physics is deliberately simple but directionally correct:
  * IT (compute) load follows a daily + weekly cycle with random drift.
  * Accessory power (cooling, UPS losses, lighting) scales with IT load and
    rises on hot days because chillers/dry coolers work harder.
  * Recoverable waste heat ~= most of compute power (it all becomes heat) plus
    a fraction of accessory power, minus losses to the room air.
  * Flow and temperature are linked by Q = m_dot * c_p * dT.

Run as a script:
    python -m app.data.synthetic --it-mw 2 --days 90 --out ../data/samples/synthetic_small_dc.csv
"""

from __future__ import annotations

import argparse
from pathlib import Path

import numpy as np
import pandas as pd

# 1 US gallon/min of water ~= 6.309e-5 m^3/s; water density ~1000 kg/m^3;
# c_p ~= 4186 J/(kg*K). So heat [W] = gpm * 6.309e-5 * 1000 * 4186 * dT.
GPM_TO_W_PER_K = 6.309e-5 * 1000 * 4186  # ~264 W per (gpm * K)


def generate(
    it_mw: float = 2.0,
    days: int = 90,
    start: str = "2025-01-01",
    design_supply_c: float = 27.0,
    design_delta_t: float = 8.0,
    freq: str = "1h",
    seed: int = 42,
) -> pd.DataFrame:
    """Return a DataFrame in the canonical HeatIQ schema (before normalisation)."""
    # A local Generator (not np.random.seed) so callers can't accidentally
    # change each other's randomness -- important when tests run in parallel.
    rng = np.random.default_rng(seed)
    ts = pd.date_range(
        start=start, periods=int(pd.Timedelta(days=days) / pd.Timedelta(freq)), freq=freq, tz="UTC"
    )
    n = len(ts)
    hour = ts.hour.to_numpy()
    doy = ts.dayofyear.to_numpy()
    dow = ts.dayofweek.to_numpy()

    # Ambient temperature: annual sine (coldest mid-Jan) + daily sine + noise.
    ambient = (
        12
        - 11 * np.cos(2 * np.pi * (doy - 15) / 365)
        + 4 * np.sin(2 * np.pi * (hour - 9) / 24)
        + rng.normal(0, 1.5, n)
    )

    # IT utilisation: daytime peak, weekend dip, plus an AR(1) random walk.
    # AR(1) (each value = 0.97 * previous + noise) gives realistic slow drifts
    # instead of white-noise jitter, which no real data center exhibits.
    drift = np.zeros(n)
    eps = rng.normal(0, 0.01, n)
    for i in range(1, n):
        drift[i] = 0.97 * drift[i - 1] + eps[i]
    utilisation = 0.70 + 0.10 * np.sin(2 * np.pi * (hour - 8) / 24) - 0.06 * (dow >= 5) + drift
    utilisation = np.clip(utilisation, 0.35, 0.98)
    compute = it_mw * utilisation

    # Accessory: ~8% of IT baseline + extra cooling effort above 15 C ambient.
    accessory = compute * 0.08 + it_mw * 0.015 * np.clip(ambient - 15, 0, None) / 5
    accessory += rng.normal(0, it_mw * 0.004, n)
    accessory = np.clip(accessory, 0, None)

    # Waste heat captured by the liquid loop.
    waste_heat = 0.90 * compute + 0.30 * accessory + rng.normal(0, it_mw * 0.01, n)
    waste_heat = np.clip(waste_heat, 0, None)

    # Supply temperature rises with load and (weakly) with ambient because the
    # heat-rejection plant can't cool as far on hot days.
    supply = (
        design_supply_c + 4.0 * (utilisation - 0.7) + 0.12 * (ambient - 12) + rng.normal(0, 0.4, n)
    )

    # Flow is set by the pumps to hold roughly the design delta-T, with some
    # control slop. Solving Q = flow * k * dT for flow.
    delta_t = design_delta_t + rng.normal(0, 0.5, n)
    flow_gpm = waste_heat * 1e6 / (GPM_TO_W_PER_K * delta_t)

    return pd.DataFrame(
        {
            "timestamp": ts,
            "compute_power_mw": compute.round(4),
            "accessory_power_mw": accessory.round(4),
            "supply_temp_c": supply.round(2),
            "total_flow_gpm": flow_gpm.round(1),
            "total_waste_heat_mw": waste_heat.round(4),
        }
    )


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawTextHelpFormatter)
    p.add_argument("--it-mw", type=float, default=2.0, help="Nameplate IT load in MW")
    p.add_argument("--days", type=int, default=90)
    p.add_argument("--start", default="2025-01-01")
    p.add_argument("--supply-c", type=float, default=27.0, help="Design supply temperature")
    p.add_argument("--seed", type=int, default=42)
    p.add_argument("--out", type=Path, required=True)
    a = p.parse_args()
    df = generate(
        it_mw=a.it_mw, days=a.days, start=a.start, design_supply_c=a.supply_c, seed=a.seed
    )
    a.out.parent.mkdir(parents=True, exist_ok=True)
    df.to_csv(a.out, index=False)
    print(f"wrote {len(df):,} rows -> {a.out}")


if __name__ == "__main__":
    main()
