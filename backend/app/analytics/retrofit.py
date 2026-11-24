"""Retrofit / new-build brief: indicative equipment sizing, watch-outs, region notes.

SCOPE, stated loudly: this is a SCREENING brief, the thing you hand to a
mechanical engineer to start a conversation, not a design. Every size below
is an order-of-magnitude estimate from hourly telemetry and textbook
relationships. Real sizing needs site surveys, the heat customer's actual
network data, redundancy requirements and local codes.

Physics used (all standard, all simple on purpose):

  Heat in water:      Q [kW] = 1.163 * V [m3/h] * dT [K]
                      (1.163 kWh per m3 per K = water's volumetric heat capacity)
  Heat-pump COP:      COP = eta * T_cond / (T_cond - T_evap)   (temperatures in K)
                      eta ~ 0.5 is typical for industrial heat pumps: real
                      machines reach about half the ideal (Carnot) value.
  Heat-pump output:   Q_out = Q_source * COP / (COP - 1)
                      (the compressor's electricity also ends up as heat)
  Pipe diameter:      d = sqrt(4 * V / (pi * v)) at a design velocity v
"""

from __future__ import annotations

import math

import numpy as np
import pandas as pd
from pydantic import BaseModel, Field

from app.data import schema

WATER_KWH_PER_M3K = 1.163
M3H_TO_GPM = 4.403
CARNOT_EFFICIENCY = 0.5
HX_APPROACH_K = 2.0  # plate heat exchanger: outlet ~2 K below source temperature
HP_APPROACH_K = 3.0  # refrigerant runs ~3 K beyond each water stream
PIPE_VELOCITY_M_S = 1.5  # common design velocity for district-heating mains
NOMINAL_DN = [50, 65, 80, 100, 125, 150, 200, 250, 300, 350, 400, 450, 500, 600, 700, 800]

# Typical design temperatures (supply / return, deg C). Real networks vary;
# the user should replace these with the heat customer's actual figures.
NETWORKS = {
    "ambient": {"label": "Ambient loop (5th-generation)", "supply_c": 25, "return_c": 15},
    "building": {"label": "Building heating (low-temperature)", "supply_c": 45, "return_c": 35},
    "dh4": {"label": "District heating, low-temperature (4th gen)", "supply_c": 55, "return_c": 30},
    "dh3": {"label": "District heating, conventional (3rd gen)", "supply_c": 80, "return_c": 45},
}


class RetrofitAssumptions(BaseModel):
    network: str = Field("dh4", description="Key of NETWORKS")
    capture_fraction: float = Field(0.7, ge=0.05, le=1)
    storage_hours: float = Field(2.0, ge=0, le=24, description="Buffer at average output")


# --- Region notes ----------------------------------------------------------------
# Qualitative, deliberately hedged. They point people to the right questions;
# they are not market research. Keyed by facility timezone (our only location
# signal for uploads).
_US = [
    "District heating is uncommon in the US outside dense city centres, university and "
    "hospital campuses. Look for campus loops, greenhouses, aquaculture, pools and "
    "low-temperature industrial process heat as offtakers.",
    "Incentives and utility rules for heat recovery vary by state and utility; check them "
    "early, because they can change the business case.",
]
_EU = [
    "Under the EU Energy Efficiency Directive (2023/1791), data centres above 1 MW must use "
    "their waste heat unless it's technically or economically not feasible. Check how your "
    "country has transposed it.",
]
REGION_NOTES = {
    "US/Eastern": _US,
    "US/Central": _US,
    "US/Mountain": _US,
    "US/Pacific": _US,
    "Europe/Oslo": [
        "District heating is well established in Norwegian cities, and data-centre heat "
        "recovery into it is an increasingly common model. Talk to the local network "
        "operator first.",
        "Norway is in the EEA rather than the EU, so check which energy-efficiency rules apply.",
    ],
    "Europe/Vienna": [
        "Vienna has an extensive district heating network, so a large offtaker may already be "
        "close by. Contact the network operator about connection temperatures.",
        *_EU,
    ],
}
GENERIC_NOTES = [
    "Set the facility timezone on upload to get location-specific notes.",
]


def _n(x, d=0):
    """Display format for text: thousands separators, no trailing '.0'."""
    return f"{x:,.{d}f}"


def _r(x, d=1):
    return None if x is None or (isinstance(x, float) and math.isnan(x)) else round(float(x), d)


def estimate_cop(source_c: float, supply_c: float) -> float | None:
    """Heat-pump COP from the temperature lift (Carnot x efficiency).

    Returns None when no lift is needed (source already hot enough).
    """
    t_evap = source_c - HX_APPROACH_K - HP_APPROACH_K + 273.15
    t_cond = supply_c + HP_APPROACH_K + 273.15
    if t_cond <= t_evap:
        return None
    return min(8.0, CARNOT_EFFICIENCY * t_cond / (t_cond - t_evap))


def nominal_pipe(flow_m3h: float) -> int | None:
    if flow_m3h <= 0:
        return None
    d_mm = 1000 * math.sqrt(4 * (flow_m3h / 3600) / (math.pi * PIPE_VELOCITY_M_S))
    return next((dn for dn in NOMINAL_DN if dn >= d_mm), NOMINAL_DN[-1])


def compute(
    df: pd.DataFrame, a: RetrofitAssumptions, threshold_c: float, tz: str, simulated: bool = False
) -> dict:
    if a.network not in NETWORKS:
        raise ValueError(f"Unknown network '{a.network}'. Choose one of: {', '.join(NETWORKS)}")
    net = NETWORKS[a.network]
    d = df.dropna(subset=[schema.TARGET])
    source_mw = d[schema.TARGET] * a.capture_fraction
    temps = d["supply_temp_c"].dropna() if "supply_temp_c" in d else pd.Series(dtype=float)

    p95_source = float(source_mw.quantile(0.95))
    p10_source = float(source_mw.quantile(0.10))
    t50 = float(temps.median()) if len(temps) else None
    t10 = float(temps.quantile(0.10)) if len(temps) else None

    # --- Heat pump: needed whenever the HX outlet is below the network supply.
    hx_out = temps - HX_APPROACH_K
    pct_lift = float((hx_out < net["supply_c"]).mean() * 100) if len(temps) else 100.0
    cop_design = estimate_cop(t50, net["supply_c"]) if t50 is not None else None
    cop_worst = estimate_cop(t10, net["supply_c"]) if t10 is not None else None
    needs_hp = pct_lift > 0 and cop_design is not None
    out_kw = p95_source * 1000 * (cop_design / (cop_design - 1) if needs_hp else 1)
    hp_elec_kw = out_kw / cop_design if needs_hp else 0.0

    # --- Hydraulics on the network side.
    dt_net = net["supply_c"] - net["return_c"]
    flow_m3h = out_kw / (WATER_KWH_PER_M3K * dt_net)
    mean_out_mw = float(source_mw.mean()) * (out_kw / (p95_source * 1000) if p95_source else 1)
    storage_mwh = mean_out_mw * a.storage_hours
    storage_m3 = storage_mwh * 1000 / (WATER_KWH_PER_M3K * dt_net)
    turndown = p10_source / p95_source if p95_source else None

    equipment = [
        {
            "item": "Heat exchanger (plate)",
            "size": f"{_n(p95_source, 1)} MW",
            "detail": f"Isolates the data center loop from the heat network. Delivers about "
            f"{_n(t50 - HX_APPROACH_K, 1) if t50 is not None else '?'} °C typical "
            f"({HX_APPROACH_K:.0f} K approach).",
            "role": "engineering",
        },
    ]
    if needs_hp:
        units = 1 if (turndown or 1) >= 0.3 else (2 if turndown >= 0.15 else 3)
        equipment.append(
            {
                "item": "Heat pump",
                "size": f"{_n(out_kw / 1000, 1)} MW heat out, "
                f"{_n(hp_elec_kw / 1000, 1)} MW electrical",
                "detail": f"Lifts heat to {net['supply_c']} °C. "
                f"Estimated COP {_n(cop_design, 1)} at "
                f"typical source temperature, {_n(cop_worst, 1)} on cold days. "
                + (
                    f"Consider {units} modular units: load drops to "
                    f"{_n(100 * turndown, 0)}% of peak, below a single unit's turndown."
                    if units > 1
                    else ""
                ),
                "role": "engineering",
            }
        )
    dn = nominal_pipe(flow_m3h)
    equipment += [
        {
            "item": "Network connection",
            "size": f"{_n(flow_m3h, 0)} m³/h ({_n(flow_m3h * M3H_TO_GPM, 0)} gpm), ~DN{dn}",
            "detail": f"At {net['supply_c']}/{net['return_c']} °C ({dt_net} K) and "
            f"{PIPE_VELOCITY_M_S} m/s. Pipe route length drives cost more than diameter.",
            "role": "engineering",
        },
        {
            "item": "Thermal storage (buffer tank)",
            "size": f"{_n(storage_m3, 0)} m³ ({_n(storage_mwh, 1)} MWh)",
            "detail": f"{a.storage_hours:g} h of average output. Smooths load swings and lets the "
            "heat pump run steadily.",
            "role": "engineering",
        },
        {
            "item": "Heat metering",
            "size": "Both sides of the heat exchanger",
            "detail": "Certified heat meters (flow + supply/return temperatures) for billing and "
            "for ERF reporting.",
            "role": "commercial",
        },
    ]

    # --- Watch-outs, derived from the data where possible.
    flags = [
        {
            "level": "warn",
            "role": "operations",
            "title": "Data center cooling must never depend on the heat customer",
            "detail": "Keep the existing heat rejection (cooling towers / dry coolers) sized for "
            "100% of the load. Heat recovery runs in parallel and can drop out at any time.",
        }
    ]
    if needs_hp:
        flags.append(
            {
                "level": "info",
                "role": "engineering",
                "title": f"A heat pump is needed {_n(pct_lift, 0)}% of hours",
                "detail": "The heat exchanger delivers about "
                f"{_n(t50 - HX_APPROACH_K, 1)} °C typical; "
                f"this network needs {net['supply_c']} °C. A lower-temperature offtaker, or "
                "running the data center coolant hotter (see Sustainability), cuts "
                "heat-pump electricity.",
            }
        )
    if "total_flow_gpm" not in d or d["total_flow_gpm"].isna().all():
        flags.append(
            {
                "level": "warn",
                "role": "engineering",
                "title": "No coolant flow data: likely air-cooled",
                "detail": "Recovery needs air-to-water coils in the hot aisle or exhaust, at lower "
                "temperatures than liquid cooling. Expect a larger heat-pump share.",
            }
        )
    if len(temps) and temps.std() > 3:
        flags.append(
            {
                "level": "info",
                "role": "operations",
                "title": f"Coolant temperature swings (±{_n(temps.std(), 1)} K)",
                "detail": "Plan buffer storage and heat-pump controls for variable source "
                "temperature, and agree temperature tolerances in the heat contract.",
            }
        )
    expected = (d[schema.TIMESTAMP].max() - d[schema.TIMESTAMP].min()) / pd.Timedelta(hours=1) + 1
    gap_pct = 100 * (1 - len(d) / expected) if expected > 0 else 0
    if gap_pct > 1:
        flags.append(
            {
                "level": "warn",
                "role": "operations",
                "title": f"{_n(gap_pct, 1)}% of hours have no heat data",
                "detail": "Gaps usually mean meter outages. Fix metering before signing a heat "
                "contract: billing and penalties depend on it.",
            }
        )
    if len(d):
        month = d[schema.TIMESTAMP].dt.tz_convert(tz).dt.month
        summer = source_mw[month.isin([6, 7, 8])].mean()
        winter = source_mw[month.isin([12, 1, 2])].mean()
        if not np.isnan(summer) and not np.isnan(winter):
            flags.append(
                {
                    "level": "info",
                    "role": "commercial",
                    "title": "Heat is available all year; heating demand isn't",
                    "detail": f"Summer output is {_n(100 * summer / winter, 0)}% of winter, but "
                    "space-heating demand drops sharply in summer. Look for year-round "
                    "offtakers (hot water, pools, greenhouses, industry) or plan to "
                    "reject surplus heat.",
                }
            )
    pue = None
    if {"compute_power_mw", "accessory_power_mw"} <= set(d.columns):
        pue = float(
            (d["compute_power_mw"] + d["accessory_power_mw"]).sum() / d["compute_power_mw"].sum()
        )
        if pue > 1.4:
            flags.append(
                {
                    "level": "info",
                    "role": "sustainability",
                    "title": f"PUE {_n(pue, 2)}: efficiency first",
                    "detail": "Cooling overhead is high. Efficiency upgrades often pay back faster "
                    "than heat recovery, and change how much heat is available.",
                }
            )
    if simulated:
        flags.insert(
            0,
            {
                "level": "warn",
                "role": "all",
                "title": "Simulated dataset",
                "detail": "Sizes are illustrative only. Use measured data from the actual site.",
            },
        )

    return {
        "assumptions": a.model_dump(),
        "network": {**net, "key": a.network},
        "networks": [{"key": k, **v} for k, v in NETWORKS.items()],
        "inputs": {
            "p95_source_mw": _r(p95_source, 2),
            "p10_source_mw": _r(p10_source, 2),
            "typical_source_c": _r(t50),
            "cold_day_source_c": _r(t10),
            "pct_hours_needing_lift": _r(pct_lift, 0),
            "cop_design": _r(cop_design, 2),
            "cop_cold_day": _r(cop_worst, 2),
            "pue": _r(pue, 3),
        },
        "equipment": equipment,
        "watch_outs": flags,
        "region_notes": REGION_NOTES.get(tz, GENERIC_NOTES),
        "method": {
            "carnot_efficiency": CARNOT_EFFICIENCY,
            "hx_approach_k": HX_APPROACH_K,
            "pipe_velocity_m_s": PIPE_VELOCITY_M_S,
            "sizing_basis": "95th-percentile captured heat (not the single peak hour)",
        },
        "disclaimer": "Screening-level estimates to start a conversation with a mechanical "
        "engineer. Not a design.",
    }
