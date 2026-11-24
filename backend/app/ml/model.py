"""XGBoost waste-heat model: training, persistence, prediction, and SHAP.

Key decisions (each one is something a customer's data scientist may ask about):

1. **Time-based train/validation split, not random.** With hourly data,
   hour t and hour t+1 are nearly identical. A random split puts neighbours in
   both sets, so validation scores look amazing but don't reflect forecasting
   the future. We hold out the LAST 20% of time instead.

2. **SHAP via XGBoost's built-in `pred_contribs=True`, not the `shap` package.**
   Both compute exact TreeSHAP values (same algorithm, Lundberg et al. 2018).
   The built-in version avoids `shap`'s heavy dependency tree (numba, llvmlite,
   ...) which would add ~300 MB to the Docker image and slow cold starts on
   Azure Container Apps. Contributions are additive:
       prediction = base_value + sum(shap_values)
   which is exactly what a waterfall chart shows.

3. **Model saved as XGBoost JSON + a metadata JSON.** JSON (not pickle) is
   portable across XGBoost versions and safe to load -- unpickling an
   untrusted file can execute arbitrary code.
"""

from __future__ import annotations

import json
import logging
import threading
from dataclasses import asdict, dataclass, field
from datetime import UTC, datetime
from pathlib import Path

import numpy as np
import pandas as pd
import xgboost as xgb

from app.data import schema

log = logging.getLogger(__name__)

MODEL_FILE = "heat_model.json"
META_FILE = "heat_model.meta.json"

# Modest, regularised hyper-parameters. We have at most tens of thousands of
# hourly rows; deep trees would memorise noise. These were chosen by hand for
# robustness, not tuned -- tuning on the validation set and then reporting
# that same score would be optimistic (a subtle form of leakage).
PARAMS = {
    "objective": "reg:squarederror",
    "max_depth": 5,
    "learning_rate": 0.05,
    "subsample": 0.8,  # each tree sees 80% of rows -> less overfitting
    "colsample_bytree": 0.9,
    "min_child_weight": 3,
    "seed": 42,
}
NUM_ROUNDS = 600
EARLY_STOPPING = 40  # stop adding trees once validation error stalls


@dataclass
class ModelMeta:
    trained_at: str
    training_source: str
    n_train: int
    n_valid: int
    mae_mw: float
    rmse_mw: float
    r2: float
    best_iteration: int
    features: list[str]
    xgboost_version: str
    # Typical range (1st-99th pct) of each SENSOR input seen in training. Tree models can't
    # extrapolate: for inputs beyond the training range they just return the
    # prediction of the nearest leaf. A 2 MW site scored by a model trained on
    # a 22 MW supercomputer gets wildly wrong answers. We store the ranges so
    # we can detect this ("out-of-distribution") instead of failing silently.
    feature_ranges: dict[str, list[float]] = field(default_factory=dict)
    scope: str = "global"  # "global" (shipped model) or "site" (per-dataset)


def _xy(df: pd.DataFrame) -> tuple[pd.DataFrame, pd.Series]:
    # Optional features may be NaN (or absent entirely): add them as NaN and
    # let XGBoost's native missing-value handling deal with them. Only rows
    # missing a REQUIRED input or the target are dropped.
    df = df.copy()
    for c in schema.OPTIONAL_FEATURES:
        if c not in df.columns:
            df[c] = float("nan")
    required = [c for c in schema.FEATURES if c not in schema.OPTIONAL_FEATURES]
    clean = df.dropna(subset=[*required, schema.TARGET])
    return clean[list(schema.FEATURES)], clean[schema.TARGET]


def train(df: pd.DataFrame, source: str, valid_frac: float = 0.2) -> tuple[xgb.Booster, ModelMeta]:
    missing = schema.missing_features(df)
    if missing:
        raise ValueError(f"Training data is missing required columns: {missing}")

    df = df.sort_values(schema.TIMESTAMP)
    split = int(len(df) * (1 - valid_frac))
    X_tr, y_tr = _xy(df.iloc[:split])
    X_va, y_va = _xy(df.iloc[split:])
    if len(X_tr) < 48 or len(X_va) < 12:
        raise ValueError("Need at least ~3 days of hourly data to train.")

    dtr = xgb.DMatrix(X_tr, label=y_tr)
    dva = xgb.DMatrix(X_va, label=y_va)
    booster = xgb.train(
        PARAMS,
        dtr,
        num_boost_round=NUM_ROUNDS,
        evals=[(dva, "valid")],
        early_stopping_rounds=EARLY_STOPPING,
        verbose_eval=False,
    )

    pred = booster.predict(dva, iteration_range=(0, booster.best_iteration + 1))
    err = pred - y_va.to_numpy()
    ss_res = float(np.sum(err**2))
    ss_tot = float(np.sum((y_va - y_va.mean()) ** 2)) or 1.0
    meta = ModelMeta(
        trained_at=datetime.now(UTC).isoformat(timespec="seconds"),
        training_source=source,
        n_train=len(X_tr),
        n_valid=len(X_va),
        mae_mw=round(float(np.mean(np.abs(err))), 4),
        rmse_mw=round(float(np.sqrt(np.mean(err**2))), 4),
        r2=round(1 - ss_res / ss_tot, 4),
        best_iteration=int(booster.best_iteration),
        features=list(schema.FEATURES),
        xgboost_version=xgb.__version__,
        feature_ranges={
            # 1st-99th percentile, NOT min/max. Real telemetry has rare
            # extremes (Frontier: 63 of 8,558 hours below 3 MW, during
            # outages). Min/max would let those few hours "cover" an entire
            # 2 MW site the model has effectively never seen -- we measured a
            # 60% prediction error when that happened.
            c: [round(float(X_tr[c].quantile(0.01)), 4), round(float(X_tr[c].quantile(0.99)), 4)]
            for c in schema.SENSOR_COLUMNS
            # Skip all-NaN columns: NaN isn't valid JSON, and "no range" is
            # the honest answer for a column the model never saw.
            if X_tr[c].notna().any()
        },
    )
    return booster, meta


def save(booster: xgb.Booster, meta: ModelMeta, model_dir: Path) -> None:
    model_dir.mkdir(parents=True, exist_ok=True)
    booster.save_model(model_dir / MODEL_FILE)
    (model_dir / META_FILE).write_text(json.dumps(asdict(meta), indent=2))


class HeatModel:
    """Thin wrapper the API uses. Loaded once, shared across requests."""

    def __init__(self, booster: xgb.Booster, meta: ModelMeta):
        self.booster = booster
        self.meta = meta
        # Booster.predict isn't guaranteed thread-safe across XGBoost versions;
        # a lock is cheap insurance since predictions take milliseconds.
        self._lock = threading.Lock()

    @classmethod
    def load(cls, model_dir: Path) -> HeatModel:
        booster = xgb.Booster()
        booster.load_model(model_dir / MODEL_FILE)
        meta = ModelMeta(**json.loads((model_dir / META_FILE).read_text()))
        return cls(booster, meta)

    def coverage(self, df: pd.DataFrame) -> float:
        """Share of rows whose sensor inputs ALL fall inside the training range.

        A margin of 10% either side tolerates normal drift without flagging it.
        """
        if not self.meta.feature_ranges:
            return 1.0
        ok = pd.Series(True, index=df.index)
        for col, (lo, hi) in self.meta.feature_ranges.items():
            if col not in df.columns:
                # The model relied on a column this dataset doesn't have at
                # all (e.g. loop flow at an air-cooled site): nothing is covered.
                return 0.0
            span = hi - lo
            ok &= df[col].between(lo - 0.1 * span, hi + 0.1 * span)
        return float(ok.mean()) if len(ok) else 0.0

    def _dmatrix(self, X: pd.DataFrame) -> xgb.DMatrix:
        # Reorder columns to the training order -- the contract from schema.py.
        return xgb.DMatrix(X[list(schema.FEATURES)])

    def _range(self) -> tuple[int, int]:
        # Use only the trees up to the early-stopping best iteration.
        return (0, self.meta.best_iteration + 1)

    def predict(self, X: pd.DataFrame) -> np.ndarray:
        with self._lock:
            return self.booster.predict(self._dmatrix(X), iteration_range=self._range())

    def shap(self, X: pd.DataFrame) -> tuple[np.ndarray, np.ndarray]:
        """Return (contributions[n, n_features], base_values[n])."""
        with self._lock:
            contribs = self.booster.predict(
                self._dmatrix(X), pred_contribs=True, iteration_range=self._range()
            )
        # XGBoost appends the bias (expected value) as the LAST column.
        return contribs[:, :-1], contribs[:, -1]


_model: HeatModel | None = None
_model_lock = threading.Lock()


def get_model(model_dir: Path, data_dir: Path) -> HeatModel:
    """Load the trained model, training one on the fly if none exists.

    Training-on-first-use means a fresh `git clone` + `docker compose up`
    just works. In the production image we train at BUILD time instead
    (see Dockerfile), so this fallback never runs on a cold start in Azure.
    """
    global _model
    with _model_lock:
        if _model is None:
            if not (model_dir / MODEL_FILE).exists():
                from app.ml.train import train_default

                log.warning("No trained model found in %s -- training now.", model_dir)
                train_default(data_dir=data_dir, model_dir=model_dir)
            _model = HeatModel.load(model_dir)
        return _model


# Per-dataset ("site") models, cached in memory by dataset id. Training on a few
# thousand hourly rows takes ~1-2 s, so doing it on demand is fine for a pilot.
_site_models: dict[str, HeatModel] = {}

# Use the global model only if >= this share of the site's history is inside
# its training range; otherwise fit a site model on the site's own data.
MIN_COVERAGE = 0.9


def model_for_dataset(global_model: HeatModel, dataset_id: str, df: pd.DataFrame) -> HeatModel:
    """Pick the right model for a dataset: the global one, or a site-specific one.

    This mirrors how real deployments work: a model trained on one facility
    rarely transfers to another (different scale, cooling design, sensors), so
    you ship a strong default and fine-tune per customer on their own history.
    """
    if global_model.coverage(df) >= MIN_COVERAGE:
        return global_model
    with _model_lock:
        cached = _site_models.get(dataset_id)
    if cached is not None:
        return cached
    booster, meta = train(df, source=f"site:{dataset_id}")
    meta.scope = "site"
    site = HeatModel(booster, meta)
    with _model_lock:
        _site_models[dataset_id] = site
    return site


def reset_model_cache() -> None:
    """For tests: forget cached models so the next call reloads them."""
    global _model
    with _model_lock:
        _model = None
        _site_models.clear()
