"""Forecast future waste heat and explain it with SHAP.

The model predicts waste heat FROM operating conditions (power, temperature,
flow, calendar). To forecast the future we therefore need future operating
conditions. We build them with a *seasonal-naive profile*: for each future
hour we use the median of that same hour-of-week over the last 4 weeks.

Why such a simple scenario generator?
  * It's transparent and very hard to break.
  * Data-center load is dominated by daily/weekly cycles, so it's a strong
    baseline. Always beat a naive baseline before reaching for something fancier.
  * The UI lets users scale load (`load_scale`) to ask "what if we add 20% more
    racks?" -- a scenario question customers actually ask.

Uncertainty band = +/- 1.96 * validation RMSE (a ~95% interval IF errors were
normal and stable). It's an approximation; we label it as such in the UI.
"""

from __future__ import annotations

import numpy as np
import pandas as pd

from app.data import schema
from app.ml.model import HeatModel

PROFILE_WEEKS = 4


def _num(v: float, digits: int) -> float | None:
    """Round for JSON; NaN (e.g. an absent optional feature) becomes null."""
    return None if pd.isna(v) else round(float(v), digits)


def build_future(
    df: pd.DataFrame, horizon_hours: int, load_scale: float = 1.0, tz: str = "UTC"
) -> pd.DataFrame:
    df = df.copy()
    for c in schema.OPTIONAL_FEATURES:
        if c not in df.columns:
            df[c] = float("nan")
    required = [c for c in schema.SENSOR_COLUMNS if c not in schema.OPTIONAL_FEATURES]
    hist = df.dropna(subset=required)
    last = hist[schema.TIMESTAMP].max()
    recent = hist[hist[schema.TIMESTAMP] > last - pd.Timedelta(weeks=PROFILE_WEEKS)].copy()
    recent["how"] = recent[schema.TIMESTAMP].dt.dayofweek * 24 + recent[schema.TIMESTAMP].dt.hour
    profile = recent.groupby("how")[list(schema.SENSOR_COLUMNS)].median()
    # Fallback when < 1 week of history: hour-of-day profile.
    hod_profile = recent.groupby(recent[schema.TIMESTAMP].dt.hour)[
        list(schema.SENSOR_COLUMNS)
    ].median()

    future_ts = pd.date_range(last + pd.Timedelta(hours=1), periods=horizon_hours, freq="1h")
    rows = []
    for t in future_ts:
        how = t.dayofweek * 24 + t.hour
        src = profile.loc[how] if how in profile.index else hod_profile.loc[t.hour]
        rows.append({schema.TIMESTAMP: t, **src.to_dict()})
    fut = pd.DataFrame(rows)

    # Scaling load scales power and (via pumps holding delta-T) flow.
    for col in ("compute_power_mw", "accessory_power_mw", "total_flow_gpm"):
        fut[col] *= load_scale
    # Same local-time calendar features as the training data -- if these were
    # computed in UTC here but local time in training, every forecast hour
    # would be shifted by the UTC offset.
    return schema.add_calendar_features(fut, tz)


def run(
    df: pd.DataFrame,
    model: HeatModel,
    horizon_hours: int,
    load_scale: float = 1.0,
    tz: str = "UTC",
) -> dict:
    fut = build_future(df, horizon_hours, load_scale, tz)
    X = fut[list(schema.FEATURES)]
    pred = model.predict(X)
    contribs, base = model.shap(X)
    band = 1.96 * model.meta.rmse_mw

    # Global importance: mean |SHAP| over the horizon. Absolute value because
    # a feature pushing +1 MW half the time and -1 MW the other half is still
    # very influential even though its average effect is zero.
    importance = np.abs(contribs).mean(axis=0)
    order = np.argsort(-importance)

    # Recent actuals so the chart shows history flowing into the forecast.
    hist = df.dropna(subset=[schema.TARGET]).tail(min(len(df), horizon_hours * 2))

    points = []
    for i, t in enumerate(fut[schema.TIMESTAMP]):
        top = int(np.argmax(np.abs(contribs[i])))
        points.append(
            {
                "t": t.isoformat(),
                "predicted_mw": round(float(pred[i]), 3),
                "lower_mw": round(max(0.0, float(pred[i] - band)), 3),
                "upper_mw": round(float(pred[i] + band), 3),
                "top_driver": schema.FEATURES[top],
                # Full per-feature SHAP for every point lets the UI show a waterfall
                # for whichever hour the user clicks, without another round trip.
                "shap": {f: _num(contribs[i, j], 4) for j, f in enumerate(schema.FEATURES)},
                "features": {f: _num(X.iloc[i][f], 3) for f in schema.FEATURES},
            }
        )

    return {
        "horizon_hours": horizon_hours,
        "load_scale": load_scale,
        "base_value_mw": round(float(base[0]), 3),
        "interval_note": "+/-1.96 x validation RMSE; approximate 95% band",
        "model": model.meta.__dict__,
        # Share of forecast hours whose inputs the model has seen before. A big
        # load_scale pushes inputs out of range -> the UI warns the user.
        "input_coverage": round(model.coverage(fut), 3),
        "history": [
            {"t": r[schema.TIMESTAMP].isoformat(), "actual_mw": round(float(r[schema.TARGET]), 3)}
            for r in hist.to_dict("records")
        ],
        "points": points,
        "importance": [
            {"feature": schema.FEATURES[j], "mean_abs_shap_mw": round(float(importance[j]), 4)}
            for j in order
        ],
    }
