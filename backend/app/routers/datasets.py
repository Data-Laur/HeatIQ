"""Upload and list datasets."""

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from pydantic import BaseModel, Field

from app.config import Settings, get_settings
from app.data.schema import TIMEZONES, SchemaError, SchemaMismatch
from app.data.schema import check_columns as schema_check
from app.data.store import DatasetStore
from app.deps import get_store, load_dataset

router = APIRouter(prefix="/api", tags=["datasets"])


@router.get("/datasets")
def list_datasets(store: DatasetStore = Depends(get_store)) -> list[dict]:
    return store.list()


class ColumnCheck(BaseModel):
    columns: list[str] = Field(..., max_length=2000)


@router.post("/check-columns")
def check_columns(body: ColumnCheck) -> dict:
    """Validate a file's header BEFORE uploading the file.

    The browser reads only the first line of the file and sends the column
    names here. A file that can't work is rejected in milliseconds, instead of
    after minutes of uploading 100+ MB over a home connection.
    """
    try:
        schema_check(body.columns)
    except SchemaMismatch as e:
        raise HTTPException(422, e.to_dict()) from e
    return {"ok": True}


@router.get("/config")
def config(settings: Settings = Depends(get_settings)) -> dict:
    """Limits the UI enforces up front (same values the server enforces)."""
    return {"max_upload_mb": settings.max_upload_mb, "timezones": list(TIMEZONES)}


@router.get("/timezones")
def timezones() -> list[str]:
    """The curated facility-timezone list. The UI fetches it rather than
    hard-coding it, so backend validation and the dropdown can't drift apart."""
    return list(TIMEZONES)


@router.get("/datasets/{dataset_id}")
def get_dataset(dataset_id: str, store: DatasetStore = Depends(get_store)) -> dict:
    return load_dataset(store, dataset_id).summary()


# A plain `def` (not `async def`): parsing a CSV with pandas is CPU-bound and
# blocking. FastAPI runs sync handlers in a threadpool, so a slow upload doesn't
# freeze every other request. An `async def` doing blocking work WOULD freeze
# the event loop -- a very common FastAPI mistake.
@router.post("/upload", status_code=201)
def upload(
    request: Request,
    file: UploadFile = File(...),
    # Form(...) because a file upload is multipart/form-data, not JSON: extra
    # fields travel as form fields alongside the file.
    timezone: str = Form("UTC"),
    store: DatasetStore = Depends(get_store),
    settings: Settings = Depends(get_settings),
) -> dict:
    limit = settings.max_upload_mb * 1024 * 1024
    # Note: FastAPI has already received the whole multipart body by the time
    # this runs, so this check can't save the upload time -- that's why the UI
    # checks size and columns BEFORE sending (see /api/check-columns). The
    # Content-Length check just gives the clearest error for oversized bodies.
    declared = int(request.headers.get("content-length") or 0)
    if declared > limit + 1024 * 1024:  # +1 MB for multipart framing
        raise HTTPException(413, f"File exceeds {settings.max_upload_mb} MB limit.")
    # Read one byte past the limit so we can detect "too big" without loading
    # an arbitrarily large file into memory.
    content = file.file.read(limit + 1)
    if len(content) > limit:
        raise HTTPException(413, f"File exceeds {settings.max_upload_mb} MB limit.")
    if not content:
        raise HTTPException(400, "Empty file.")
    try:
        ds = store.add_upload(content, file.filename or "upload.csv", timezone)
    except SchemaMismatch as e:
        raise HTTPException(422, e.to_dict()) from e
    except SchemaError as e:
        # 422 = "I understood the request but the content is invalid".
        raise HTTPException(422, str(e)) from e
    except (ValueError, UnicodeDecodeError) as e:
        raise HTTPException(422, f"Could not parse file: {e}") from e
    return ds.summary()
