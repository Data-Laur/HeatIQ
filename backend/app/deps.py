"""FastAPI dependencies: shared objects injected into route handlers.

Dependency injection (`Depends(get_store)`) instead of importing a global
means tests can swap in a store pointing at a temp directory with one line:
    app.dependency_overrides[get_store] = lambda: DatasetStore(tmp_path)
"""

from functools import lru_cache
from pathlib import Path

from fastapi import Depends, HTTPException

from app.config import Settings, get_settings
from app.data.schema import SchemaMismatch
from app.data.store import Dataset, DatasetStore
from app.ml.model import HeatModel, get_model


@lru_cache
def _store_singleton(data_dir: str) -> DatasetStore:
    return DatasetStore(data_dir=Path(data_dir))


def get_store(settings: Settings = Depends(get_settings)) -> DatasetStore:
    return _store_singleton(str(settings.data_dir))


def get_heat_model(settings: Settings = Depends(get_settings)) -> HeatModel:
    return get_model(settings.model_dir, settings.data_dir)


def load_dataset(store: DatasetStore, dataset_id: str) -> Dataset:
    """Shared lookup with a consistent, helpful 404."""
    try:
        ds = store.get(dataset_id)
    except SchemaMismatch as e:
        # 422 with a structured body (not just a string) so the UI can list
        # the missing columns and hints instead of showing one long sentence.
        raise HTTPException(status_code=422, detail=e.to_dict()) from e
    if ds is None:
        raise HTTPException(
            status_code=404,
            detail=f"Dataset '{dataset_id}' not found (uploads are lost on server restart; "
            "sample files may not be installed -- see data/samples/README.md).",
        )
    return ds
