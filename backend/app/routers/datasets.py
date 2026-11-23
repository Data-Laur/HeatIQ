"""Upload and list datasets."""

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile

from app.config import Settings, get_settings
from app.data.schema import SchemaError, SchemaMismatch
from app.data.store import DatasetStore
from app.deps import get_store, load_dataset

router = APIRouter(prefix="/api", tags=["datasets"])


@router.get("/datasets")
def list_datasets(store: DatasetStore = Depends(get_store)) -> list[dict]:
    return store.list()


@router.get("/datasets/{dataset_id}")
def get_dataset(dataset_id: str, store: DatasetStore = Depends(get_store)) -> dict:
    return load_dataset(store, dataset_id).summary()


# A plain `def` (not `async def`): parsing a CSV with pandas is CPU-bound and
# blocking. FastAPI runs sync handlers in a threadpool, so a slow upload doesn't
# freeze every other request. An `async def` doing blocking work WOULD freeze
# the event loop -- a very common FastAPI mistake.
@router.post("/upload", status_code=201)
def upload(
    file: UploadFile = File(...),
    store: DatasetStore = Depends(get_store),
    settings: Settings = Depends(get_settings),
) -> dict:
    limit = settings.max_upload_mb * 1024 * 1024
    # Read one byte past the limit so we can detect "too big" without loading
    # an arbitrarily large file into memory.
    content = file.file.read(limit + 1)
    if len(content) > limit:
        raise HTTPException(413, f"File exceeds {settings.max_upload_mb} MB limit.")
    if not content:
        raise HTTPException(400, "Empty file.")
    try:
        ds = store.add_upload(content, file.filename or "upload.csv")
    except SchemaMismatch as e:
        raise HTTPException(422, e.to_dict()) from e
    except SchemaError as e:
        # 422 = "I understood the request but the content is invalid".
        raise HTTPException(422, str(e)) from e
    except (ValueError, UnicodeDecodeError) as e:
        raise HTTPException(422, f"Could not parse file: {e}") from e
    return ds.summary()
