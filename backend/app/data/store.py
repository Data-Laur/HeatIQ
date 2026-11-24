"""Dataset registry: bundled samples + user uploads, held in memory.

Design decision -- in-memory store:
  This is the simplest thing that works for a single-container demo/pilot.
  Tradeoffs you should be able to explain to a customer:
    * Uploads vanish when the container restarts or Azure scales to zero.
    * If Container Apps runs >1 replica, a request can land on a replica
      that never saw your upload. We therefore pin max-replicas=1 in the
      deployment docs (infra/azure/README.md).
  The upgrade path is to swap this class for one backed by Azure Blob Storage
  (raw files) + a database for metadata. Because every router talks to the
  `DatasetStore` interface, not to a dict, that swap touches only this file.
"""

from __future__ import annotations

import io
import threading
import uuid
from dataclasses import asdict, dataclass, field
from pathlib import Path

import pandas as pd

from app.data import schema


@dataclass
class SampleSpec:
    id: str
    name: str
    description: str
    filename: str
    source: str
    # "demo"     -> a normal, analysable dataset
    # "mismatch" -> deliberately rejected, to demonstrate schema validation
    role: str = "demo"
    # True for generated/simulated data. The UI and the PDF report label these
    # "Simulated dataset for demo purposes" so a screenshot or forwarded report
    # can never be mistaken for a real facility's numbers.
    simulated: bool = False
    # Where the facility is (shown next to the name). None for synthetic data.
    location: str | None = None
    # Facility timezone: how naive timestamps are read, and what the UI shows
    # as "Facility Time" next to UTC.
    timezone: str = schema.DEFAULT_TIMEZONE


# The bundled datasets. Files live in data/samples/ (see its README for
# provenance and how to (re)create each one).
SAMPLES: list[SampleSpec] = [
    SampleSpec(
        id="frontier",
        name="Frontier (ORNL)",
        description="Exascale supercomputer, warm-water cooled. ~12 MW average compute "
        "(peaks 28 MW), 2023.",
        location="Oak Ridge, Tennessee",
        filename="frontier.csv",
        source="Frontier_Cooling_Data.csv (ORNL), mapped by app/data/prepare_frontier.py",
        timezone="US/Eastern",  # Oak Ridge, Tennessee
    ),
    SampleSpec(
        id="oslo-eqcam",
        name="Oslo EQCAM (NUHEIC)",
        description="Renewable-powered, air-cooled DC, ~0.7 MW IT. Hourly, 2022-2025.",
        filename="oslo_eqcam.csv",
        source="NUHEIC_Oslo_EQCAM_Dataset.csv, mapped by app/data/prepare_oslo.py",
        simulated=True,
        timezone="Europe/Oslo",
        location="Oslo, Norway",
    ),
    SampleSpec(
        id="synthetic-small",
        name="Synthetic small DC",
        description="Generated 2 MW enterprise data center, 90 days, deterministic.",
        filename="synthetic_small_dc.csv",
        source="backend/app/data/synthetic.py (seed 42)",
        simulated=True,
    ),
    SampleSpec(
        id="tuwien-vienna",
        name="TU Wien cloud servers",
        description="Per-server CPU telemetry with no thermal-plant data. "
        "Demonstrates schema validation.",
        filename="tuwien_vienna_extract.csv",
        source="Tu Wien_Vienna_Dataset2_Combined.csv (first 3,000 rows)",
        role="mismatch",
        timezone="Europe/Vienna",
        location="Vienna, Austria",
    ),
]


@dataclass
class Dataset:
    id: str
    name: str
    kind: str  # "sample" | "upload"
    df: pd.DataFrame
    report: schema.NormalizationReport
    description: str = ""
    source: str = ""
    missing: list[str] = field(default_factory=list)
    simulated: bool = False
    timezone: str = schema.DEFAULT_TIMEZONE
    location: str | None = None

    def summary(self) -> dict:
        ts = self.df[schema.TIMESTAMP]
        return {
            "id": self.id,
            "name": self.name,
            "kind": self.kind,
            "description": self.description,
            "source": self.source,
            "simulated": self.simulated,
            "timezone": self.timezone,
            "location": self.location,
            "rows": len(self.df),
            "start": ts.min().isoformat() if len(ts) else None,
            "end": ts.max().isoformat() if len(ts) else None,
            "columns": [c for c in self.df.columns if c != schema.TIMESTAMP],
            "missing": self.missing,
            "missing_optional": schema.missing_optional(self.df),
            # Capabilities tell the UI which pages can work with this dataset,
            # so we grey things out instead of showing a cryptic 422 later.
            "capabilities": {
                "scorecard": schema.TARGET in self.df.columns,
                "forecast": not self.missing,
                "flow_measured": not schema.missing_optional(self.df),
                "threshold_chart": "supply_temp_c" in self.df.columns,
            },
            "normalization": asdict(self.report),
        }


def read_table(content: bytes, filename: str) -> pd.DataFrame:
    """Parse uploaded bytes by extension. Kept separate so it's easy to test."""
    name = filename.lower()
    if name.endswith(".parquet"):
        return pd.read_parquet(io.BytesIO(content))
    if name.endswith((".csv", ".csv.gz", ".txt")):
        # compression="infer" doesn't work on BytesIO (no filename), so pass it.
        comp = "gzip" if name.endswith(".gz") else None
        return pd.read_csv(io.BytesIO(content), compression=comp)
    raise schema.SchemaError("Unsupported file type. Upload .csv, .csv.gz or .parquet.")


class DatasetStore:
    def __init__(self, data_dir: Path):
        self.data_dir = data_dir
        self._items: dict[str, Dataset] = {}
        # FastAPI runs sync endpoints in a threadpool, so two uploads can hit
        # this dict at once. A lock makes the read-modify-write safe.
        self._lock = threading.Lock()

    # -- samples ----------------------------------------------------------
    def sample_status(self) -> list[dict]:
        """All bundled samples, including ones whose file isn't present yet."""
        out = []
        for s in SAMPLES:
            available = (self.data_dir / s.filename).exists()
            out.append({**asdict(s), "available": available, "kind": "sample"})
        return out

    def _load_sample(self, sample_id: str) -> Dataset | None:
        spec = next((s for s in SAMPLES if s.id == sample_id), None)
        if spec is None:
            return None
        path = self.data_dir / spec.filename
        if not path.exists():
            return None
        # Validate the HEADER first (nrows=0 reads only the column names). A
        # file that can't work is rejected in milliseconds, before we spend
        # seconds and hundreds of MB parsing it. Raises SchemaMismatch.
        schema.check_columns(pd.read_csv(path, nrows=0).columns)
        df, report = schema.normalize(pd.read_csv(path), tz=spec.timezone)
        return Dataset(
            id=spec.id,
            name=spec.name,
            kind="sample",
            df=df,
            report=report,
            description=spec.description,
            source=spec.source,
            missing=schema.missing_features(df),
            simulated=spec.simulated,
            timezone=spec.timezone,
            location=spec.location,
        )

    # -- public API ---------------------------------------------------------
    def get(self, dataset_id: str) -> Dataset | None:
        with self._lock:
            if dataset_id in self._items:
                return self._items[dataset_id]
        # Lazy-load samples on first access: startup stays fast and a missing
        # sample file doesn't stop the API from booting.
        ds = self._load_sample(dataset_id)
        if ds is not None:
            with self._lock:
                self._items[dataset_id] = ds
        return ds

    def add_upload(
        self, content: bytes, filename: str, timezone: str = schema.DEFAULT_TIMEZONE
    ) -> Dataset:
        schema.validate_timezone(timezone)
        df, report = schema.normalize(read_table(content, filename), tz=timezone)
        if df.empty:
            raise schema.SchemaError("No usable rows after cleaning.")
        ds = Dataset(
            id=f"up-{uuid.uuid4().hex[:10]}",
            name=filename,
            kind="upload",
            df=df,
            report=report,
            missing=schema.missing_features(df),
            timezone=timezone,
        )
        with self._lock:
            self._items[ds.id] = ds
        return ds

    def list(self) -> list[dict]:
        with self._lock:
            uploads = [d for d in self._items.values() if d.kind == "upload"]
        return self.sample_status() + [
            {
                "id": d.id,
                "name": d.name,
                "kind": d.kind,
                "available": True,
                "description": f"{len(d.df):,} hourly rows",
                "source": "upload",
                "timezone": d.timezone,
            }
            for d in uploads
        ]
