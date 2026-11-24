"""The canonical HeatIQ data schema and the code that coerces messy input into it.

This is the single most important "forward deployed" pattern in the codebase:
every customer's telemetry export looks different (column names, units, sample
rate, timezone). Instead of letting that mess leak into the analytics and the
model, we normalise ONCE at the boundary (upload / sample load) into one
canonical, hourly, metric-units DataFrame. Everything downstream can then
trust the shape of the data.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

import pandas as pd

TIMESTAMP = "timestamp"
TARGET = "total_waste_heat_mw"

# Model inputs, in a fixed order. XGBoost cares about column order at predict
# time, so this tuple is the contract between training and inference.
FEATURES: tuple[str, ...] = (
    "compute_power_mw",
    "accessory_power_mw",
    "supply_temp_c",
    "total_flow_gpm",
    "month",
    "hour",
    "day_of_week",
)
CALENDAR_FEATURES = ("month", "hour", "day_of_week")

# Features the model can live without. XGBoost handles missing values natively:
# at each tree split it learns a "default direction" for NaN. Loop flow is
# optional because air-cooled sites (like the Oslo sample) have no water loop
# at all -- requiring it would reject every air-cooled data center.
OPTIONAL_FEATURES = ("total_flow_gpm",)
SENSOR_COLUMNS = ("compute_power_mw", "accessory_power_mw", "supply_temp_c", "total_flow_gpm")
NUMERIC_COLUMNS = (*SENSOR_COLUMNS, TARGET)

# Alternate spellings we've seen (or expect) in the wild -> canonical name.
# Keys are compared after `_slug()` so "Supply Temp (C)" matches "supply_temp_c".
ALIASES: dict[str, str] = {
    "time": TIMESTAMP,
    "datetime": TIMESTAMP,
    "date_time": TIMESTAMP,
    "ts": TIMESTAMP,
    "it_power_mw": "compute_power_mw",
    "compute_mw": "compute_power_mw",
    "it_load_mw": "compute_power_mw",
    "facility_overhead_mw": "accessory_power_mw",
    "accessory_mw": "accessory_power_mw",
    "supply_temperature_c": "supply_temp_c",
    "supply_temp": "supply_temp_c",
    "flow_gpm": "total_flow_gpm",
    "waste_heat_mw": TARGET,
    "heat_rejected_mw": TARGET,
}

# Unit conversions applied when a column arrives in a different unit.
# (source canonical-ish name, target canonical name, multiplier/function)
KW_TO_MW = 1 / 1000


def _f_to_c(series: pd.Series) -> pd.Series:
    return (series - 32) * 5 / 9


UNIT_CONVERSIONS = {
    "compute_power_kw": ("compute_power_mw", lambda s: s * KW_TO_MW),
    "it_power_kw": ("compute_power_mw", lambda s: s * KW_TO_MW),
    "accessory_power_kw": ("accessory_power_mw", lambda s: s * KW_TO_MW),
    "total_waste_heat_kw": (TARGET, lambda s: s * KW_TO_MW),
    "supply_temp_f": ("supply_temp_c", _f_to_c),
}


def _slug(name: str) -> str:
    """'Supply Temp (C)' -> 'supply_temp_c'."""
    s = re.sub(r"[^0-9a-zA-Z]+", "_", str(name)).strip("_").lower()
    return s


# --- Facility timezones --------------------------------------------------------
# A short curated list keeps the dropdown usable and avoids typos. The US/*
# names are IANA *aliases* (US/Eastern == America/New_York); they're kept
# because they're what facility engineers recognise, and both Python's
# zoneinfo and browsers' Intl API resolve them, including DST rules.
TIMEZONES: tuple[str, ...] = (
    "UTC",
    "US/Eastern",
    "US/Central",
    "US/Mountain",
    "US/Pacific",
    "Europe/Oslo",
    "Europe/Vienna",
)
DEFAULT_TIMEZONE = "UTC"


def validate_timezone(tz: str) -> str:
    if tz not in TIMEZONES:
        raise SchemaError(f"Unsupported timezone '{tz}'. Choose one of: {', '.join(TIMEZONES)}.")
    return tz


def add_calendar_features(df: pd.DataFrame, tz: str) -> pd.DataFrame:
    """month / hour / day_of_week in the FACILITY's local time.

    Data-center load follows local working hours and local seasons, so
    "hour 9" should mean 9 am at the site, not 9 am in London. Timestamps
    stay in UTC; only these derived features are local. Used for both the
    history and forecast frames, so training and prediction always agree.
    """
    local = df[TIMESTAMP].dt.tz_convert(tz)
    df["month"] = local.dt.month
    df["hour"] = local.dt.hour
    df["day_of_week"] = local.dt.dayofweek
    return df


def _to_utc(col: pd.Series, tz: str, report: NormalizationReport) -> pd.Series:
    """Parse timestamps and return them in UTC.

    * Timestamps WITH an offset ("2023-01-01T05:00+00:00") are unambiguous:
      just convert to UTC.
    * Timestamps WITHOUT one ("1/1/23 0:00") are read as the facility's local
      wall-clock time -- that's what building-management systems export (the
      Frontier file is US-Eastern local time). Reading them as UTC would shift
      every reading by the UTC offset.
    """
    parsed = pd.to_datetime(col, errors="coerce")
    if isinstance(parsed.dtype, pd.DatetimeTZDtype):
        return parsed.dt.tz_convert("UTC")
    if not pd.api.types.is_datetime64_dtype(parsed):
        # Mixed offsets in one column come back as objects: let pandas
        # convert each value to UTC individually.
        report.warnings.append("Timestamps had mixed UTC offsets; each was converted to UTC.")
        return pd.to_datetime(col, errors="coerce", utc=True)

    report.localized_from = tz
    try:
        # "infer" resolves the repeated hour when clocks fall back, by
        # seeing the timestamps go backwards. Needs time-ordered input.
        order = parsed.sort_values().index
        local = parsed.loc[order].dt.tz_localize(tz, ambiguous="infer", nonexistent="shift_forward")
        local = local.reindex(parsed.index)
    except Exception:  # pytz/zoneinfo raise different ambiguity errors
        # Can't infer (e.g. the logger kept only one copy of the repeated
        # hour): read ambiguous times as the first (daylight-saving) one.
        local = parsed.dt.tz_localize(tz, ambiguous=True, nonexistent="shift_forward")
        report.warnings.append(
            f"Some timestamps fall in the repeated hour when {tz} clocks go back; "
            "they were read as daylight-saving time."
        )
    return local.dt.tz_convert("UTC")


@dataclass
class NormalizationReport:
    """What we did to the data. Returned to the UI so users can see it.

    Being transparent about transformations builds trust with customers'
    engineers -- they will ask "what did you do to my data?"
    """

    rows_in: int = 0
    rows_out: int = 0
    renamed: dict[str, str] = field(default_factory=dict)
    converted: dict[str, str] = field(default_factory=dict)
    dropped_rows: int = 0
    resampled_from: str | None = None
    derived: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    # Set when timestamps had no UTC offset and were read in this timezone.
    localized_from: str | None = None


class SchemaError(ValueError):
    """Raised when input can't be coerced into the canonical schema at all."""


# --- Minimum viable schema ---------------------------------------------------
# A file is accepted only if it can answer the two questions HeatIQ exists for:
#   1. HOW MUCH heat is there?  -> metered waste heat, or IT power (nearly all
#      electrical power becomes heat, so power is a usable proxy).
#   2. HOW HOT is it?           -> the coolant / exhaust temperature at the
#      point where heat would be recovered. Without it we can't say whether
#      heat is usable directly (>= threshold) or needs a heat pump.
# Each requirement is a tuple of acceptable alternatives (any one satisfies it).
REQUIRED_GROUPS: tuple[tuple[str, tuple[str, ...]], ...] = (
    ("heat quantity", (TARGET, "compute_power_mw")),
    ("heat temperature", ("supply_temp_c",)),
)
# Accepted without these, but some outputs get weaker; listed in the error so
# the customer knows what to export next time.
RECOMMENDED = ("accessory_power_mw", "total_flow_gpm", TARGET)

# Plain-English description of each canonical column, used in error messages.
# The person reading the error is often a facilities engineer, not a data
# scientist: tell them what to look for in THEIR system's export.
COLUMN_HELP: dict[str, str] = {
    "compute_power_mw": "IT / compute electrical load (MW or kW), e.g. from PDUs or the DCIM",
    "accessory_power_mw": "Cooling and other facility overhead power (MW or kW); with IT power "
    "this gives PUE",
    "supply_temp_c": "Coolant or exhaust-air temperature where heat would be recovered (°C or °F)",
    "total_flow_gpm": "Cooling-loop water flow (US gal/min); optional for air-cooled sites",
    TARGET: "Metered heat rejected (MW or kW); estimated from power if absent",
}

# Columns that LOOK relevant but aren't -- each pattern gets a specific hint.
# Telling someone "CPU1_Temperature isn't what we need, and here's why" saves
# a support round-trip; "missing supply_temp_c" alone does not.
_NEAR_MISS: list[tuple[str, str]] = [
    (
        r"cpu.*temp|temp.*cpu|core.*temp|chip|die",
        "is a chip/component temperature. Heat recovery needs the coolant or exhaust-air "
        "temperature leaving the IT equipment, which is much lower and is what a heat "
        "exchanger actually sees.",
    ),
    (
        r"(cpu|gpu).*(load|util)|util",
        "is a utilisation percentage, not power. It can't be converted to MW without "
        "knowing each server's power curve.",
    ),
    (
        r"^power$|server.*power|node.*power",
        "has no unit or scope in its name (per server? per rack? W or kW?). If it is the "
        "facility's total IT power, rename it to compute_power_kw or compute_power_mw.",
    ),
    (r"\bpue\b", "is a ratio. Supply IT power and overhead power separately instead."),
]


# eq=False keeps exceptions hashable (dataclass equality would remove __hash__).
@dataclass(eq=False)
class SchemaMismatch(SchemaError):
    """Structured rejection: what's missing, what we found, and how to fix it.

    Subclasses SchemaError so existing `except SchemaError` handlers still work,
    but carries data the API returns as JSON for the UI to render properly.
    """

    missing_required: list[dict]
    missing_recommended: list[dict]
    found: list[str]
    hints: list[dict]
    # Set when the header matches a raw export we already know (e.g. the
    # NUHEIC Oslo file), so the UI can point to the prepared sample instead.
    known_source: dict | None = None

    def __post_init__(self):
        names = ", ".join(m["requirement"] for m in self.missing_required)
        super().__init__(f"This file can't be analysed for heat recovery: missing {names}.")

    def to_dict(self) -> dict:
        return {
            "error": "schema_mismatch",
            "message": str(self),
            "missing_required": self.missing_required,
            "missing_recommended": self.missing_recommended,
            "found": self.found,
            "hints": self.hints,
            "known_source": self.known_source,
        }


def canonical_names(columns) -> dict[str, str]:
    """raw column name -> canonical name (or its slug if unrecognised)."""
    out = {}
    for col in columns:
        slug = _slug(col)
        out[col] = ALIASES.get(slug, slug)
    return out


def check_columns(columns) -> None:
    """Raise SchemaMismatch if the header can't satisfy the minimum schema.

    Works on column NAMES only, so callers can run it on a file's header
    (`pd.read_csv(path, nrows=0)`) and reject a 184 MB file in milliseconds
    instead of after parsing all of it. Fail fast, fail cheap.
    """
    mapping = canonical_names(columns)
    names = set(mapping.values())
    names |= {dst for src, (dst, _) in UNIT_CONVERSIONS.items() if src in names}

    if TIMESTAMP not in names:
        missing_required = [
            {
                "requirement": "timestamp",
                "columns": [TIMESTAMP],
                "help": "A date/time column named timestamp, time, datetime or ts",
            }
        ]
    else:
        missing_required = []
    for requirement, alternatives in REQUIRED_GROUPS:
        if not names & set(alternatives):
            missing_required.append(
                {
                    "requirement": requirement,
                    "columns": list(alternatives),
                    "help": " OR ".join(COLUMN_HELP[c] for c in alternatives),
                }
            )
    if not missing_required:
        return

    missing_recommended = [
        {"column": c, "help": COLUMN_HELP[c]} for c in RECOMMENDED if c not in names
    ]
    recognised = {raw for raw, canon in mapping.items() if canon in (TIMESTAMP, *NUMERIC_COLUMNS)}
    hints = []
    for raw in columns:
        if raw in recognised:
            continue
        for pattern, why in _NEAR_MISS:
            if re.search(pattern, str(raw).lower()):
                hints.append({"column": str(raw), "hint": f"'{raw}' {why}"})
                break
    raise SchemaMismatch(
        missing_required=missing_required,
        missing_recommended=missing_recommended,
        found=[str(c) for c in columns],
        hints=hints,
        known_source=identify_known_source(columns),
    )


# Raw exports we've seen before, recognised by a few distinctive column names.
# When someone uploads one, we can say "this is the X export, and it's already
# prepared as a sample" instead of a generic "missing columns" error.
KNOWN_SOURCES: list[dict] = [
    {
        "sample_id": "oslo-eqcam",
        "name": "NUHEIC Oslo EQCAM export",
        "signature": {"IT_Load", "Total_Load", "CoolingPower", "OutletTemp"},
        "how": "It's already available, mapped and resampled, as the Oslo EQCAM sample. "
        "To re-prepare it yourself, run app/data/prepare_oslo.py.",
    },
    {
        "sample_id": "frontier",
        "name": "ORNL Frontier cooling export",
        "signature": {"Frontier Compute Power", "Overall_WasteHeat"},
        "how": "It's already available, mapped, as the Frontier sample. To re-prepare it "
        "yourself, run app/data/prepare_frontier.py.",
    },
]


def identify_known_source(columns) -> dict | None:
    cols = {str(c).replace("\xa0", " ").strip() for c in columns}
    for src in KNOWN_SOURCES:
        if src["signature"] <= cols:
            return {k: v for k, v in src.items() if k != "signature"}
    return None


# Lag-1 autocorrelation below this means consecutive readings are basically
# unrelated. Real plant telemetry sits around 0.9+ because physical systems
# have inertia (a 1 MW load doesn't jump to 0.2 MW and back every 10 minutes).
MIN_AUTOCORRELATION = 0.3


def normalize(
    raw: pd.DataFrame, tz: str = DEFAULT_TIMEZONE
) -> tuple[pd.DataFrame, NormalizationReport]:
    """Coerce an arbitrary telemetry frame into the canonical hourly schema.

    `tz` is the facility's timezone: it's used to read timestamps that have
    no UTC offset, and for the local-time calendar features. The returned
    timestamps are always UTC.
    """
    validate_timezone(tz)
    report = NormalizationReport(rows_in=len(raw))
    df = raw.copy()

    # 0. Reject early, with a helpful structured error, if the minimum schema
    # can't be met. Everything below can then assume the basics exist.
    check_columns(df.columns)

    # 1. Column names -> canonical (slug, then alias, then unit conversion).
    rename = {raw: canon for raw, canon in canonical_names(df.columns).items() if canon != raw}
    df = df.rename(columns=rename)
    report.renamed = {k: v for k, v in rename.items() if _slug(k) != v}

    for src, (dst, fn) in UNIT_CONVERSIONS.items():
        if src in df.columns and dst not in df.columns:
            df[dst] = fn(pd.to_numeric(df[src], errors="coerce"))
            report.converted[src] = dst

    # Duplicate column names after renaming would make df[col] return a frame.
    df = df.loc[:, ~df.columns.duplicated()]

    # 2. Timestamp is mandatory -- without time we can't do anything useful.
    if TIMESTAMP not in df.columns:
        raise SchemaError(
            "No timestamp column found. Expected one of: timestamp, time, datetime, ts."
        )
    # Store everything in UTC; convert to facility time only for display and
    # calendar features. Mixing timezones inside the data is the classic
    # telemetry bug (e.g. a DST jump looking like a 1-hour outage).
    df[TIMESTAMP] = _to_utc(df[TIMESTAMP], tz, report)

    for col in NUMERIC_COLUMNS:
        if col in df.columns:
            # errors="coerce" turns junk strings ("N/A", "--") into NaN rather
            # than raising, so one bad sensor reading doesn't reject a file.
            df[col] = pd.to_numeric(df[col], errors="coerce")

    present = [c for c in NUMERIC_COLUMNS if c in df.columns]

    before = len(df)
    df = df.dropna(subset=[TIMESTAMP]).sort_values(TIMESTAMP)
    report.dropped_rows = before - len(df)

    # 3. Resample to hourly means. Raw BMS/DCIM data comes at anything from 1 s
    # to 15 min. Hourly is (a) the granularity heat is bought/sold at, (b) the
    # forecast step, and (c) small enough to ship to the browser.
    # Data-quality check at NATIVE resolution, before averaging hides it:
    # does the signal behave like a physical system over time?
    load_col = next((c for c in ("compute_power_mw", TARGET) if c in df.columns), None)
    if load_col and df[load_col].notna().sum() > 100:
        ac = df[load_col].autocorr(lag=1)
        if pd.notna(ac) and ac < MIN_AUTOCORRELATION:
            report.warnings.append(
                f"{load_col} shows almost no continuity between consecutive readings "
                f"(lag-1 autocorrelation {ac:.2f}; real telemetry is typically > 0.9). The data "
                "may be randomly generated or shuffled. Scorecard and business case still work, "
                "but forecasts will collapse toward the average."
            )

    median_step = df[TIMESTAMP].diff().median()
    if pd.notna(median_step) and median_step < pd.Timedelta("59min"):
        report.resampled_from = str(median_step)
    df = (
        df.set_index(TIMESTAMP)[present]
        .resample("1h")
        .mean()
        # Interpolate short gaps (<= 3 h) only. Long gaps are real outages and
        # inventing data for them would lie to the model and the scorecard.
        .interpolate(limit=3, limit_area="inside")
        .dropna(how="all")
        .reset_index()
    )

    # 4. Derive calendar features from the timestamp (always recomputed, so a
    # user-supplied "hour" column can't silently disagree), in facility time.
    add_calendar_features(df, tz)
    report.derived.extend(CALENDAR_FEATURES)

    # 5. Physically-motivated fallback for the target. If waste heat isn't
    # metered, nearly all electrical power ends up as heat (1st law of
    # thermodynamics), so compute (+ accessory, if known) power approximates it.
    if TARGET not in df.columns and "compute_power_mw" in df.columns:
        overhead = df["accessory_power_mw"].fillna(0) if "accessory_power_mw" in df else 0
        df[TARGET] = df["compute_power_mw"] + overhead
        report.derived.append(TARGET)
        report.warnings.append(
            "total_waste_heat_mw was not metered; estimated from electrical power "
            "(an upper bound -- real recoverable heat will be lower)."
        )

    # Sanity: negative power or absurd temperatures are sensor faults.
    for col, lo, hi in [
        ("compute_power_mw", 0, 1000),
        ("accessory_power_mw", 0, 1000),
        ("supply_temp_c", -10, 100),
        ("total_flow_gpm", 0, 1e6),
        (TARGET, 0, 2000),
    ]:
        if col in df.columns:
            bad = ~df[col].between(lo, hi) & df[col].notna()
            if bad.any():
                report.warnings.append(f"{int(bad.sum())} out-of-range values in {col} set to NaN")
                df.loc[bad, col] = float("nan")

    report.rows_out = len(df)
    return df, report


def _absent(df: pd.DataFrame, col: str) -> bool:
    return col not in df.columns or df[col].isna().all()


def missing_features(df: pd.DataFrame) -> list[str]:
    """Model inputs (or the target) that are absent and that we can't do without."""
    needed = [c for c in (*FEATURES, TARGET) if c not in OPTIONAL_FEATURES]
    return [c for c in needed if _absent(df, c)]


def missing_optional(df: pd.DataFrame) -> list[str]:
    return [c for c in OPTIONAL_FEATURES if _absent(df, c)]
