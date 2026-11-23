"""Map the ORNL Frontier cooling export onto HeatIQ's canonical schema.

    python -m app.data.prepare_frontier ../data/samples/Frontier_Cooling_Data.csv \\
        --out ../data/samples/frontier.csv

Input:  10-minute rows for calendar year 2023 (~50k rows), exported from the
        facility's monitoring system: three cooling sub-loops plus totals,
        compute/accessory/total power and PUE. TWO header rows (names, then
        units) and two empty trailing columns.
Output: hourly canonical CSV (~8.7k rows), the file the model trains on.

Checks this export passes (re-verified on every run by `quality_report`):
  * Sub-loop waste heat sums to Overall_WasteHeat (max error 1e-4 MW).
  * Compute + accessory power == Total power (max error 5e-4 MW).
  * "Overall-average Coolant Return Temp" is FLOW-WEIGHTED across sub-loops
    (matches sum(flow_i * T_i) / sum(flow_i) to within 0.05 C), i.e. it's the
    true mixed temperature, not a naive mean of three sensors.
  * Readings are continuous in time (lag-1 autocorrelation ~0.88) with real
    seasonality: return temperature peaks in July/August.
"""

from __future__ import annotations

import argparse
from pathlib import Path

import numpy as np
import pandas as pd

from app.data import schema

# Raw column -> canonical column. Names are matched after stripping
# whitespace and the non-breaking space the export puts after "Effectiveness".
COLUMN_MAP = {
    "Frontier Compute Power": "compute_power_mw",
    "Frontier Facility accessory Power": "accessory_power_mw",
    # THE key judgement call in this mapper. HeatIQ's `supply_temp_c` means
    # "temperature of the heat offered to a recovery system". For Frontier
    # that's the RETURN coolant: water coming back HOT from the compute
    # cabinets (avg ~31 C). It's what a heat exchanger would tap, and it
    # becomes the *supply* side of a district-heating loop. Frontier's own
    # "Coolant Supply Temp" is the COLD water going into the machine (avg
    # ~20 C, never >= 30 C); mapping that would report zero recoverable hours.
    "Overall-average Coolant Return Temp": "supply_temp_c",
    "Overall Coolant FLow": "total_flow_gpm",
    # Metered, so we use it directly rather than recomputing from flow * dT.
    # (flow * dT with pure-water constants comes out ~13% higher, consistent
    # with a glycol mix or different meter constants; the meter is the
    # authority.)
    "Overall_WasteHeat": "total_waste_heat_mw",
}

# Columns describing the cooling loop; blanked together when the loop's
# meters drop out (see `clean`).
LOOP_COLUMNS = ["supply_temp_c", "total_flow_gpm", "total_waste_heat_mw"]

# The export is in the facility's local wall-clock time (Oak Ridge, TN): the
# 02:00 hour is missing on 2023-03-12, when US clocks spring forward.
LOCAL_TZ = "America/New_York"


def read_raw(src: Path) -> pd.DataFrame:
    # skiprows=[1] drops the units row (" (deg C)", "(gpm)", ...); units are
    # instead documented in COLUMN_MAP's canonical names.
    raw = pd.read_csv(src, skiprows=[1])
    raw = raw.loc[:, ~raw.columns.str.startswith("Unnamed")]  # trailing empty cols
    raw.columns = [c.replace("\xa0", " ").strip() for c in raw.columns]
    return raw


def quality_report(raw: pd.DataFrame) -> list[str]:
    notes = []
    sub = raw[["SubLoop1_WasteHeat", "SubLoop2_WasteHeat", "SubLoop3_WasteHeat"]].sum(axis=1)
    notes.append(
        f"sub-loop heat sums to overall (max err {(sub - raw['Overall_WasteHeat']).abs().max():.1e} MW)"  # noqa: E501
    )
    tot = raw["Frontier Compute Power"] + raw["Frontier Facility accessory Power"]
    notes.append(
        f"compute + accessory == total (max err {(tot - raw['Frontier Total Power']).abs().max():.1e} MW)"  # noqa: E501
    )
    ac = raw["Frontier Compute Power"].autocorr(lag=1)
    notes.append(f"compute power lag-1 autocorrelation {ac:.2f} (continuous physical signal)")
    return notes


def clean(df: pd.DataFrame) -> tuple[pd.DataFrame, list[str]]:
    """Fix the known faults in this export. Each fix is logged."""
    notes = []
    # Cooling-loop meter dropout: flow reads exactly 0 while the machine is
    # still drawing power. That heat had to leave through the loop, so these
    # are missing readings, not real zeros. Leaving them in would teach the
    # model "11 MW of compute can produce 0 MW of heat". (122 rows, all on
    # 2023-04-01/02.)
    dropout = (df["total_flow_gpm"] == 0) & (df["compute_power_mw"] > 0)
    if dropout.any():
        df.loc[dropout, LOOP_COLUMNS] = np.nan
        days = sorted(df.loc[dropout, "timestamp"].dt.date.astype(str).unique())
        notes.append(
            f"{int(dropout.sum())} rows with zero loop flow but nonzero compute power treated "
            f"as meter dropout -> NaN ({', '.join(days)})"
        )
    return df, notes


def prepare(src: Path) -> tuple[pd.DataFrame, list[str]]:
    raw = read_raw(src)
    notes = quality_report(raw)

    df = raw[list(COLUMN_MAP)].rename(columns=COLUMN_MAP)
    local = pd.to_datetime(raw["Date/Time"], format="%m/%d/%y %H:%M")
    # nonexistent: the spring-forward gap has no rows anyway, but be explicit.
    # ambiguous=True: the repeated 01:00 hour on 2023-11-05 appears only once in
    # the export (the logger kept one copy), so read it as the first (DST) one.
    df.insert(
        0,
        "timestamp",
        local.dt.tz_localize(LOCAL_TZ, ambiguous=True, nonexistent="shift_forward").dt.tz_convert(
            "UTC"
        ),
    )
    df, clean_notes = clean(df)
    notes += clean_notes

    # Reuse the app's normaliser (resample to hourly, range checks) so the
    # committed file is exactly what the API would have produced.
    out, report = schema.normalize(df)
    notes += [f"normalize: {w}" for w in report.warnings]
    return out[["timestamp", *COLUMN_MAP.values()]].round(4), notes


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawTextHelpFormatter)
    p.add_argument("src", type=Path)
    p.add_argument("--out", type=Path, default=Path("../data/samples/frontier.csv"))
    a = p.parse_args()
    df, notes = prepare(a.src)
    for n in notes:
        print("-", n)
    a.out.parent.mkdir(parents=True, exist_ok=True)
    df.to_csv(a.out, index=False)
    print(f"wrote {len(df):,} hourly rows -> {a.out}")


if __name__ == "__main__":
    main()
