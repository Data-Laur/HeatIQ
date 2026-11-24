"""Heat-recovery readiness scorecard (drives the radar chart).

Each axis is scored 0-100 so they can share one radar. The scoring curves are
*explicit, documented heuristics*, not ML. That is deliberate: a facilities
manager must be able to ask "why did we score 40 on Stability?" and get an
answer they can check with a calculator.
"""

from __future__ import annotations

import math

import numpy as np
import pandas as pd

from app.data import schema

# Overall score weights. Thermal grade dominates because temperature is what
# decides whether heat is sellable without a heat pump.
WEIGHTS = {
    "thermal_grade": 0.30,
    "heat_volume": 0.25,
    "stability": 0.20,
    "capture_efficiency": 0.15,
    "data_quality": 0.10,
}

MAX_TIMESERIES_POINTS = 1500  # keep JSON small; the browser can't show more anyway


def _clip(x: float) -> float:
    if x is None or math.isnan(x):
        return 0.0
    return float(max(0.0, min(100.0, x)))


def _grade(score: float) -> str:
    for cut, letter in [(85, "A"), (70, "B"), (55, "C"), (40, "D")]:
        if score >= cut:
            return letter
    return "F"


def downsample(df: pd.DataFrame, max_points: int = MAX_TIMESERIES_POINTS) -> pd.DataFrame:
    """Average into wider buckets until we're under max_points.

    Averaging (not every-Nth-row sampling) keeps the visual shape honest:
    picking every 10th row can skip a peak entirely.
    """
    if len(df) <= max_points:
        return df
    hours = math.ceil(len(df) / max_points)
    return (
        df.set_index(schema.TIMESTAMP).resample(f"{hours}h").mean().dropna(how="all").reset_index()
    )


def compute(df: pd.DataFrame, threshold_c: float) -> dict:
    heat = df[schema.TARGET].dropna() if schema.TARGET in df else pd.Series(dtype=float)
    temp = df["supply_temp_c"].dropna() if "supply_temp_c" in df else pd.Series(dtype=float)

    # --- Thermal grade: share of hours at/above threshold, with partial credit
    # for being close (a loop at 29 C needs a much smaller heat pump lift than
    # one at 20 C).
    if len(temp):
        pct_above = float((temp >= threshold_c).mean())
        closeness = float(
            np.clip(1 - (threshold_c - temp.clip(upper=threshold_c)) / 15, 0, 1).mean()
        )
        thermal = 100 * (0.7 * pct_above + 0.3 * closeness)
    else:
        pct_above, thermal = None, 0.0

    # --- Heat volume: log scale. 0.1 MW -> ~10, 1 MW -> ~45, 20 MW -> ~100.
    # Log because doubling from 1->2 MW matters far more to feasibility than
    # 40->41 MW does.
    mean_heat = float(heat.mean()) if len(heat) else 0.0
    volume = 100 * math.log10(1 + mean_heat * 10) / math.log10(1 + 200)

    # --- Stability: 1 - coefficient of variation. Heat buyers (district
    # heating, greenhouses) value predictable baseload above peaks.
    cv = float(heat.std() / heat.mean()) if len(heat) and heat.mean() > 0 else 1.0
    stability = 100 * (1 - min(cv, 1.0))

    # --- Capture efficiency: metered waste heat / total electrical input.
    # Physically capped at ~100%; a value above that means meter error.
    capture = None
    if {"compute_power_mw", "accessory_power_mw"} <= set(df.columns) and len(heat):
        total_in = (df["compute_power_mw"] + df["accessory_power_mw"]).mean()
        capture = float(heat.mean() / total_in) if total_in > 0 else None
    capture_score = 100 * capture if capture is not None else 0.0

    # --- Data quality: completeness of model columns + coverage of time.
    present = [c for c in (*schema.SENSOR_COLUMNS, schema.TARGET) if c in df.columns]
    completeness = float(df[present].notna().mean().mean()) if present else 0.0
    col_coverage = len(present) / (len(schema.SENSOR_COLUMNS) + 1)
    quality = 100 * completeness * col_coverage

    # Indicative PUE when both power columns exist (true PUE needs ALL
    # facility power; accessory_power_mw may not include everything).
    pue = None
    if {"compute_power_mw", "accessory_power_mw"} <= set(df.columns):
        it = df["compute_power_mw"].mean()
        if it > 0:
            pue = float((it + df["accessory_power_mw"].mean()) / it)

    axes = {
        "thermal_grade": _clip(thermal),
        "heat_volume": _clip(volume),
        "stability": _clip(stability),
        "capture_efficiency": _clip(capture_score),
        "data_quality": _clip(quality),
    }
    overall = sum(axes[k] * w for k, w in WEIGHTS.items())

    cols = [c for c in ("supply_temp_c", schema.TARGET, "compute_power_mw") if c in df.columns]
    ts = downsample(df[[schema.TIMESTAMP, *cols]])

    return {
        "threshold_c": threshold_c,
        "overall": round(overall, 1),
        "grade": _grade(overall),
        "axes": [
            {
                "key": k,
                "label": k.replace("_", " ").title(),
                "score": round(v, 1),
                "weight": WEIGHTS[k],
            }
            for k, v in axes.items()
        ],
        "kpis": {
            "mean_waste_heat_mw": round(mean_heat, 3),
            "peak_waste_heat_mw": round(float(heat.max()), 3) if len(heat) else None,
            "mean_supply_temp_c": round(float(temp.mean()), 2) if len(temp) else None,
            "pct_hours_above_threshold": round(100 * pct_above, 1)
            if pct_above is not None
            else None,
            "capture_ratio": round(capture, 3) if capture is not None else None,
            "indicative_pue": round(pue, 3) if pue is not None else None,
            "hours": len(df),
        },
        # NaN isn't valid JSON, so convert to None (-> null) explicitly.
        "timeseries": [
            {
                "t": r[schema.TIMESTAMP].isoformat(),
                **{c: (None if pd.isna(r[c]) else round(float(r[c]), 3)) for c in cols},
            }
            for r in ts.to_dict("records")
        ],
    }
