"""Shared pytest fixtures.

Tests NEVER touch the real data/ or models/ directories: each test session
gets a temp dir with freshly generated synthetic data and its own model. That
makes tests deterministic, parallel-safe, and runnable on a clean CI machine.
"""

import pytest
from fastapi.testclient import TestClient

from app.config import Settings, get_settings
from app.data import synthetic
from app.data.store import DatasetStore
from app.deps import get_store
from app.main import app
from app.ml import model as model_mod


@pytest.fixture(scope="session")
def workdir(tmp_path_factory):
    root = tmp_path_factory.mktemp("heatiq")
    data = root / "samples"
    data.mkdir()
    # Small but long enough (21 days) for a time split + a weekly profile.
    synthetic.generate(it_mw=2, days=21, seed=1).to_csv(
        data / "synthetic_small_dc.csv", index=False
    )
    # Stand-in "frontier" at larger scale so the global model trains on it.
    synthetic.generate(it_mw=20, days=28, design_supply_c=31, seed=2).to_csv(
        data / "frontier.csv", index=False
    )
    # Wien-shaped file: per-server CPU telemetry, no thermal plant data.
    (data / "tuwien_vienna_extract.csv").write_text(
        "Series,Time,CPU_Load,CPU1_Temperature,Power\n"
        "qh2-rcc201,2019-02-01 11:10:00,12.5,53.0,480\n"
    )
    return root


@pytest.fixture(scope="session")
def settings(workdir) -> Settings:
    return Settings(
        data_dir=workdir / "samples", model_dir=workdir / "models", static_dir=workdir / "no-static"
    )


@pytest.fixture()
def client(settings):
    model_mod.reset_model_cache()
    store = DatasetStore(settings.data_dir)  # fresh store per test: no shared uploads
    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[get_store] = lambda: store
    with TestClient(app) as c:
        yield c
    app.dependency_overrides.clear()
