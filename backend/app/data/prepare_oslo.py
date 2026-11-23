"""Map the NUHEIC Oslo EQCAM dataset onto HeatIQ's canonical schema.

    python -m app.data.prepare_oslo ../data/samples/NUHEIC_Oslo_EQCAM_Dataset.csv \\
        --out ../data/samples/oslo_eqcam.csv

Input:  10-minute rows, 2022-02-03 .. 2025-07-03, ~45 columns (weather, PV,
        wind, battery, IT and cooling). 135 MB -- too big for git.
Output: hourly canonical CSV (~30k rows, ~2 MB) that we DO commit.

Why an explicit, hand-written mapper instead of auto-detection?
  Every mapping below is an engineering judgement ("OutletTemp is the heat
  source temperature") that someone should be able to read, question, and
  sign off. Hiding that inside fuzzy matching would make a wrong guess
  invisible. A one-off adapter per customer data source is normal in
  forward-deployed work: you write it once, review it with the customer's
  engineers, and keep it in version control.
"""

from __future__ import annotations

import argparse
from pathlib import Path

import pandas as pd

from app.data import schema

KW_TO_MW = 1 / 1000

# Source columns we read. Everything else (solar, wind, battery, ...) is about
# the site's power SUPPLY, not its heat, so we ignore it.
SOURCE_COLUMNS = [
    "timestamp",
    "IT_Load",
    "Total_Load",
    "CoolingPower",
    "PUE",
    "InletTemp",
    "OutletTemp",
    "FanSpeed",
]

# The mapping, one line per canonical column, with the reasoning next to it.
#
# Units: the file has no unit metadata. IT_Load ranges 100-1000, which is
# plausible as kW for a small data center and implausible as MW (a 1 GW
# site) or W (a single server), so we assume kW. PUE == Total_Load / IT_Load
# exactly (verified below), which at least proves both are in the SAME unit.
COLUMN_MAP = {
    # IT electrical load -> compute power. Direct.
    "compute_power_mw": lambda d: d["IT_Load"] * KW_TO_MW,
    # PUE = Total / IT, so everything that isn't IT (cooling, UPS losses,
    # lighting) is Total - IT. That's exactly HeatIQ's "accessory" power.
    "accessory_power_mw": lambda d: (d["Total_Load"] - d["IT_Load"]) * KW_TO_MW,
    # This is an AIR-cooled site: no water loop, so no supply-water
    # temperature. The closest equivalent is the exhaust (outlet) air
    # temperature: it's the temperature at which IT heat is available to a
    # heat-recovery coil. InletTemp is the cold aisle and is irrelevant here.
    "supply_temp_c": lambda d: d["OutletTemp"],
    # Recoverable heat = heat removed from the IT equipment (= IT power) plus
    # the cooling system's own electrical input, which is also rejected as
    # heat at the condenser. Not metered, so this is an estimate.
    "total_waste_heat_mw": lambda d: (d["IT_Load"] + d["CoolingPower"]) * KW_TO_MW,
    # total_flow_gpm: deliberately NOT mapped. FanSpeed is fan RPM; turning it
    # into a water-equivalent flow needs the fan curve, which we don't have.
    # Inventing it would just add noise. HeatIQ treats flow as optional.
}


def quality_report(raw: pd.DataFrame) -> list[str]:
    """Checks worth running on any new data source before trusting it."""
    notes = []
    pue_err = (raw["PUE"] - raw["Total_Load"] / raw["IT_Load"]).abs().max()
    notes.append(f"PUE == Total_Load / IT_Load (max abs error {pue_err:.1e})")

    neg = int(((raw["Total_Load"] - raw["IT_Load"]) < raw["CoolingPower"]).sum())
    if neg:
        notes.append(
            f"WARNING: {neg:,} rows ({neg / len(raw):.0%}) have CoolingPower greater than all "
            "non-IT load (Total_Load - IT_Load), which is physically impossible. Waste heat "
            "for these rows may be overstated."
        )

    ac = raw["IT_Load"].autocorr(lag=1)
    if ac < schema.MIN_AUTOCORRELATION:
        ts = pd.to_datetime(raw["timestamp"])
        monthly = raw.groupby(ts.dt.month)["OutletTemp"].mean()
        notes.append(
            f"WARNING: IT_Load lag-1 autocorrelation is {ac:.3f} (real telemetry is ~0.9+), and "
            f"monthly mean outlet temperature only varies {monthly.min():.1f}-{monthly.max():.1f} "
            "°C across the year. Rows look independently generated, not like a physical "
            "time series. Use this dataset for scorecard/business-case demos, not forecasting."
        )
    return notes


def prepare(src: Path) -> tuple[pd.DataFrame, list[str]]:
    raw = pd.read_csv(src, usecols=SOURCE_COLUMNS)
    notes = quality_report(raw)

    out = pd.DataFrame({"timestamp": raw["timestamp"]})
    for canonical, fn in COLUMN_MAP.items():
        out[canonical] = fn(raw)

    # Timestamps are naive. They step a perfectly uniform 10 min straight
    # through every daylight-saving change, so they are NOT Oslo wall-clock
    # time (which would repeat or skip an hour). We therefore treat them as UTC.
    out["timestamp"] = pd.to_datetime(out["timestamp"]).dt.tz_localize("UTC")

    # Reuse the app's own normaliser for resampling and validation, so the
    # committed file is exactly what the API would have produced anyway.
    df, report = schema.normalize(out)
    notes += [f"normalize: {w}" for w in report.warnings]
    keep = ["timestamp", *COLUMN_MAP]
    return df[keep].round(4), notes


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawTextHelpFormatter)
    p.add_argument("src", type=Path)
    p.add_argument("--out", type=Path, default=Path("../data/samples/oslo_eqcam.csv"))
    a = p.parse_args()
    df, notes = prepare(a.src)
    for n in notes:
        print("-", n)
    a.out.parent.mkdir(parents=True, exist_ok=True)
    df.to_csv(a.out, index=False)
    print(f"wrote {len(df):,} hourly rows -> {a.out}")


if __name__ == "__main__":
    main()
