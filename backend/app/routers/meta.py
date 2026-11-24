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
