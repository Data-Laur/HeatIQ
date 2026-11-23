import numpy as np

from app.data import schema, synthetic
from app.ml import model as model_mod


def _df(**kw):
    return schema.normalize(synthetic.generate(**kw))[0]


def test_train_learns_signal():
    booster, meta = model_mod.train(_df(days=30, seed=3), source="test")
    assert meta.r2 > 0.8, "model should easily learn the synthetic physics"
    assert set(meta.feature_ranges) == set(schema.SENSOR_COLUMNS)


def test_shap_values_are_additive():
    df = _df(days=30, seed=4)
    m = model_mod.HeatModel(*model_mod.train(df, source="test"))
    X = df[list(schema.FEATURES)].tail(10)
    contribs, base = m.shap(X)
    # Core SHAP property: base + sum(contributions) == prediction.
    np.testing.assert_allclose(base + contribs.sum(axis=1), m.predict(X), rtol=1e-4, atol=1e-4)


def test_out_of_distribution_triggers_site_model():
    big = model_mod.HeatModel(*model_mod.train(_df(it_mw=20, days=30, seed=5), source="big"))
    small = _df(it_mw=1, days=30, seed=6)
    assert big.coverage(small) < model_mod.MIN_COVERAGE
    chosen = model_mod.model_for_dataset(big, "small-site", small)
    assert chosen.meta.scope == "site"
    pred = chosen.predict(small[list(schema.FEATURES)].tail(24))
    assert abs(pred.mean() - small[schema.TARGET].tail(24).mean()) < 0.2
    model_mod.reset_model_cache()
