"""Health and model-info endpoints."""

from fastapi import APIRouter, Depends

from app.config import Settings, get_settings
from app.deps import get_heat_model
from app.ml.model import HeatModel

router = APIRouter(prefix="/api", tags=["meta"])


@router.get("/health")
def health() -> dict:
    # Deliberately trivial: Azure Container Apps' liveness probe hits this
    # every few seconds. It must not touch the model or data, or a slow load
    # could make Azure think the container is dead and restart it in a loop.
    return {"status": "ok"}


@router.get("/model")
def model_info(
    model: HeatModel = Depends(get_heat_model), settings: Settings = Depends(get_settings)
) -> dict:
    return {**model.meta.__dict__, "threshold_c": settings.threshold_c}


@router.get("/methods")
def methods(
    model: HeatModel = Depends(get_heat_model), settings: Settings = Depends(get_settings)
) -> dict:
    """Every standard, factor, default and method the app uses, in one place.

    Feeds the Methods & sources page. Each value is read from the module
    that actually uses it (never retyped here), so the page can't drift
    from the maths.
    """
    from app.analytics import business_case, factors, forecast, retrofit, scorecard
    from app.data import schema
    from app.ml import model as model_mod

    bc = business_case.Assumptions()
    return {
        "threshold_c": settings.threshold_c,
        "emission_factors": factors.summary(),
        "business_case_defaults": bc.model_dump(),
        "scorecard_weights": scorecard.WEIGHTS,
        "model": {
            **model.meta.__dict__,
            "params": model_mod.PARAMS,
            "max_rounds": model_mod.NUM_ROUNDS,
            "early_stopping_rounds": model_mod.EARLY_STOPPING,
            "site_model_min_coverage": model_mod.MIN_COVERAGE,
            "profile_weeks": forecast.PROFILE_WEEKS,
            "features": list(schema.FEATURES),
            "optional_features": list(schema.OPTIONAL_FEATURES),
        },
        "retrofit": {
            "carnot_efficiency": retrofit.CARNOT_EFFICIENCY,
            "hx_approach_k": retrofit.HX_APPROACH_K,
            "hp_approach_k": retrofit.HP_APPROACH_K,
            "pipe_velocity_m_s": retrofit.PIPE_VELOCITY_M_S,
            "pipe_cost_eur_per_m": retrofit.PIPE_COST_EUR_PER_M,
            "eur_to_usd": retrofit.EUR_TO_USD,
            "pipe_life_years": retrofit.PIPE_LIFE_YEARS,
            "pipe_loss_w_per_mk": retrofit.PIPE_LOSS_W_PER_MK,
            "ground_c": retrofit.GROUND_C,
            "pressure_drop_pa_per_m": retrofit.PRESSURE_DROP_PA_PER_M,
            "pump_efficiency": retrofit.PUMP_EFFICIENCY,
            "networks": retrofit.NETWORKS,
        },
        "data": {
            "min_autocorrelation": schema.MIN_AUTOCORRELATION,
            "timezones": list(schema.TIMEZONES),
        },
    }
