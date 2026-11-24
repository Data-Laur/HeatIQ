"""Train the waste-heat model.

    python -m app.ml.train                # uses data/samples/frontier.csv
    python -m app.ml.train --data my.csv  # any file in (or coercible to) the schema

If frontier.csv isn't present (it's provided separately, see data/samples/
README.md) we fall back to a *synthetic dataset at Frontier scale* and record
that loudly in the model metadata, which the UI displays. Never silently
substitute data -- someone will eventually make a decision based on it.
"""

from __future__ import annotations

import argparse
import logging
from pathlib import Path

import pandas as pd

from app.config import get_settings
from app.data import schema, synthetic
from app.ml import model as model_mod

log = logging.getLogger(__name__)


def load_training_frame(data_dir: Path, data_path: Path | None = None) -> tuple[pd.DataFrame, str]:
    path = data_path or data_dir / "frontier.csv"
    if path.exists():
        # Frontier is in Oak Ridge, TN: calendar features in US-Eastern time.
        # Taken from the sample registry so there's one source of truth.
        from app.data.store import SAMPLES

        tz = next(s.timezone for s in SAMPLES if s.id == "frontier")
        df, _ = schema.normalize(pd.read_csv(path), tz=tz)
        return df, f"file:{path.name}"
    log.warning("%s not found; training on synthetic Frontier-scale data instead.", path)
    raw = synthetic.generate(it_mw=22, days=365, design_supply_c=30.5, seed=7)
    df, _ = schema.normalize(raw)
    return df, "synthetic-frontier-scale (frontier.csv not found)"


def train_default(data_dir: Path, model_dir: Path, data_path: Path | None = None):
    df, source = load_training_frame(data_dir, data_path)
    booster, meta = model_mod.train(df, source=source)
    model_mod.save(booster, meta, model_dir)
    log.info("Trained on %s: MAE=%.3f MW, R2=%.3f", source, meta.mae_mw, meta.r2)
    return meta


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    s = get_settings()
    p = argparse.ArgumentParser()
    p.add_argument("--data", type=Path, default=None)
    p.add_argument("--model-dir", type=Path, default=s.model_dir)
    a = p.parse_args()
    meta = train_default(s.data_dir, a.model_dir, a.data)
    print(
        f"source={meta.training_source} rows={meta.n_train}+{meta.n_valid} "
        f"MAE={meta.mae_mw} MW RMSE={meta.rmse_mw} MW R2={meta.r2}"
    )


if __name__ == "__main__":
    main()
