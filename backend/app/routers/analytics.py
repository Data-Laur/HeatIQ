"""Scorecard, forecast, and business-case endpoints."""

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from app.analytics import business_case, forecast, retrofit, scorecard, sustainability
from app.config import Settings, get_settings
from app.data.store import DatasetStore
from app.deps import get_heat_model, get_store, load_dataset
from app.ml.model import HeatModel, model_for_dataset

router = APIRouter(prefix="/api", tags=["analytics"])


@router.get("/scorecard")
def get_scorecard(
    dataset_id: str = Query(..., description="From /api/datasets or /api/upload"),
    store: DatasetStore = Depends(get_store),
    settings: Settings = Depends(get_settings),
) -> dict:
    ds = load_dataset(store, dataset_id)
    return {"dataset": ds.summary(), **scorecard.compute(ds.df, settings.threshold_c)}


class ForecastRequest(BaseModel):
    dataset_id: str
    horizon_hours: int = Field(72, ge=1, le=336)  # cap at 2 weeks: beyond that
    # a seasonal-naive scenario is just guessing.
    load_scale: float = Field(1.0, ge=0.2, le=3.0)


@router.post("/forecast")
def post_forecast(
    req: ForecastRequest,
    store: DatasetStore = Depends(get_store),
    model: HeatModel = Depends(get_heat_model),
) -> dict:
    ds = load_dataset(store, req.dataset_id)
    if ds.missing:
        raise HTTPException(
            422, f"Forecast needs columns this dataset lacks: {', '.join(ds.missing)}"
        )
    coverage = model.coverage(ds.df)
    try:
        chosen = model_for_dataset(model, ds.id, ds.df)
    except ValueError as e:  # e.g. too little history to fit a site model
        raise HTTPException(422, str(e)) from e
    result = forecast.run(ds.df, chosen, req.horizon_hours, req.load_scale, ds.timezone)
    result["global_model_coverage"] = round(coverage, 3)
    return result


class BusinessCaseRequest(BaseModel):
    dataset_id: str
    # default_factory so each request gets a fresh defaults object.
    assumptions: business_case.Assumptions = Field(default_factory=business_case.Assumptions)


@router.post("/business-case")
def post_business_case(
    req: BusinessCaseRequest,
    store: DatasetStore = Depends(get_store),
    settings: Settings = Depends(get_settings),
) -> dict:
    ds = load_dataset(store, req.dataset_id)
    try:
        return business_case.compute(ds.df, req.assumptions, settings.threshold_c, ds.timezone)
    except (ValueError, KeyError) as e:
        raise HTTPException(422, str(e)) from e


@router.get("/business-case/defaults")
def business_case_defaults() -> dict:
    """Slider defaults + bounds, so the frontend never hard-codes them.

    Single source of truth: change a bound in the Pydantic model and the UI
    slider follows automatically.
    """
    return business_case.Assumptions.model_json_schema()


class SustainabilityRequest(BaseModel):
    dataset_id: str
    assumptions: sustainability.SustainabilityAssumptions = Field(
        default_factory=sustainability.SustainabilityAssumptions
    )


@router.post("/sustainability")
def post_sustainability(
    req: SustainabilityRequest,
    store: DatasetStore = Depends(get_store),
    settings: Settings = Depends(get_settings),
) -> dict:
    ds = load_dataset(store, req.dataset_id)
    try:
        return sustainability.compute(ds.df, req.assumptions, settings.threshold_c, ds.timezone)
    except (ValueError, KeyError) as e:
        raise HTTPException(422, str(e)) from e


@router.get("/sustainability/defaults")
def sustainability_defaults() -> dict:
    """Slider bounds + defaults from the Pydantic model, plus grid presets."""
    return {
        "schema": sustainability.SustainabilityAssumptions.model_json_schema(),
        "grid_presets": sustainability.GRID_PRESETS,
        "grid_source": sustainability.GRID_SOURCE,
    }


class RetrofitRequest(BaseModel):
    dataset_id: str
    assumptions: retrofit.RetrofitAssumptions = Field(default_factory=retrofit.RetrofitAssumptions)


@router.post("/retrofit")
def post_retrofit(
    req: RetrofitRequest,
    store: DatasetStore = Depends(get_store),
    settings: Settings = Depends(get_settings),
) -> dict:
    """Screening-level retrofit / new-build brief (not a design)."""
    ds = load_dataset(store, req.dataset_id)
    try:
        return retrofit.compute(
            ds.df, req.assumptions, settings.threshold_c, ds.timezone, simulated=ds.simulated
        )
    except (ValueError, KeyError) as e:
        raise HTTPException(422, str(e)) from e
