"""Sustainability metrics: energy reuse, carbon, and the design levers that move them.

Written for a sustainability team that has a say in how a facility is built or
retrofitted. Three questions:

  1. How much of this facility's energy gets a second life?   -> ERF, ERE
  2. What does heat recovery do to the carbon footprint?       -> emissions
  3. Which decisions change that the most?                     -> coolant
     temperature (design) and grid location (siting)

Metric definitions (cite these, don't improvise them):
  * ERF, Energy Reuse Factor (ISO/IEC 30134-6):
        ERF = reused energy / total data center energy           (0..1)
  * ERE, Energy Reuse Effectiveness (The Green Grid):
        ERE = (total energy - reused energy) / IT energy = (1 - ERF) * PUE
    Without reuse ERE == PUE; reuse pushes it below PUE (even below 1).

"Reused energy" is the heat taken from the data center and put to use
(capture_fraction * waste heat), NOT the heat a heat pump delivers afterwards:
the heat pump's own electricity isn't the data center's energy being reused.
"""

from __future__ import annotations

import numpy as np
import pandas as pd
from pydantic import BaseModel, Field

from app.analytics.business_case import energy_flows

# Annual average grid carbon intensity, gCO2/kWh (lifecycle), year 2024.
# Source: Ember, via Our World in Data, "Carbon intensity of electricity
# generation" (ourworldindata.org/grapher/carbon-intensity-electricity);
# World average from Ember's Global Electricity Review 2025.
# Country averages hide large regional differences (e.g. US states vary
# several-fold), so the UI lets users type their own value too.
GRID_PRESETS: list[dict] = [
    {"id": "norway", "label": "Norway", "g_per_kwh": 30},
    {"id": "sweden", "label": "Sweden", "g_per_kwh": 35},
    {"id": "france", "label": "France", "g_per_kwh": 40},
    {"id": "germany", "label": "Germany", "g_per_kwh": 336},
    {"id": "united-states", "label": "United States", "g_per_kwh": 384},
    {"id": "world", "label": "World average", "g_per_kwh": 473},
]
GRID_SOURCE = "Ember via Our World in Data (2024 annual averages); world: Ember 2025 review"

# Best guess of a dataset's grid, from its facility timezone. Only a default:
# the user can pick another preset or type a value.
_TZ_TO_PRESET = {
    "US/Eastern": "united-states",
    "US/Central": "united-states",
    "US/Mountain": "united-states",
    "US/Pacific": "united-states",
    "Europe/Oslo": "norway",
}

TEMP_OFFSETS_C = list(range(0, 16))  # "what if the coolant ran N degrees hotter?"


class SustainabilityAssumptions(BaseModel):
    capture_fraction: float = Field(0.7, ge=0, le=1)
    heat_pump_cop: float = Field(4.0, ge=1.5, le=8)
    aux_power_fraction: float = Field(0.02, ge=0, le=0.2)
    # None -> pick a preset from the dataset's location (see _TZ_TO_PRESET).
    grid_g_per_kwh: float | None = Field(None, ge=0, le=1200)
    # Gas boiler: ~0.20 kg CO2 per kWh of fuel, at ~90% efficiency ->
    # ~0.20-0.22 t CO2 per MWh of heat delivered. Indicative; edit to the
    # heat source actually being displaced (oil is higher, a heat network
    # already fed by heat pumps is far lower).
    displaced_heat_t_per_mwh: float = Field(0.20, ge=0, le=1)
    # Assumption for the "homes heated" comparison only. Varies a lot with
    # climate and building stock, so it's exposed for editing.
    home_heat_mwh_per_year: float = Field(10.0, gt=0, le=100)


def suggested_preset(tz: str) -> dict:
    pid = _TZ_TO_PRESET.get(tz, "world")
    return next(p for p in GRID_PRESETS if p["id"] == pid)


def _r(x: float | None, d: int = 1) -> float | None:
    return None if x is None or (isinstance(x, float) and np.isnan(x)) else round(float(x), d)


def compute(df: pd.DataFrame, a: SustainabilityAssumptions, threshold_c: float, tz: str) -> dict:
    preset = suggested_preset(tz)
    grid_g = a.grid_g_per_kwh if a.grid_g_per_kwh is not None else preset["g_per_kwh"]
    grid_t = grid_g / 1000  # g/kWh == kg/MWh; /1000 -> t/MWh

    flows = energy_flows(df, a.capture_fraction, a.heat_pump_cop, a.aux_power_fraction, threshold_c)
    rows, factor = flows["rows"], flows["factor"]

    # --- Energy and reuse metrics --------------------------------------------
    it_mwh = float(rows["compute_power_mw"].sum() * factor) if "compute_power_mw" in rows else None
    overhead = rows["accessory_power_mw"].sum() * factor if "accessory_power_mw" in rows else 0.0
    facility_mwh = it_mwh + float(overhead) if it_mwh is not None else None
    reused_mwh = flows["source_mwh"]
    pue = facility_mwh / it_mwh if it_mwh else None
    erf = reused_mwh / facility_mwh if facility_mwh else None
    ere = (1 - erf) * pue if erf is not None and pue is not None else None

    # --- Carbon (t CO2 per year) ---------------------------------------------
    facility_t = facility_mwh * grid_t if facility_mwh is not None else None
    recovery_elec_t = flows["electricity_mwh"] * grid_t
    displaced_t = flows["delivered_mwh"] * a.displaced_heat_t_per_mwh
    net_avoided_t = displaced_t - recovery_elec_t
    net_footprint_t = facility_t - net_avoided_t if facility_t is not None else None

    # --- Design lever: coolant temperature ------------------------------------
    # Hotter coolant -> more hours above the direct-reuse threshold -> less
    # heat-pump electricity. Liquid-cooled hardware can often run warmer
    # coolant; this shows what that's worth in carbon terms.
    mean_temp = float(rows["supply_temp_c"].mean()) if "supply_temp_c" in rows else None
    lever = []
    if mean_temp is not None:
        for off in TEMP_OFFSETS_C:
            f = energy_flows(
                df, a.capture_fraction, a.heat_pump_cop, a.aux_power_fraction, threshold_c, off
            )
            avoided = (
                f["delivered_mwh"] * a.displaced_heat_t_per_mwh - f["electricity_mwh"] * grid_t
            )
            lever.append(
                {
                    "offset_c": off,
                    "mean_supply_c": _r(mean_temp + off),
                    "pct_hours_direct": _r(100 * f["pct_direct"]),
                    "recovery_electricity_mwh": _r(f["electricity_mwh"], 0),
                    "net_avoided_t": _r(avoided, 0),
                }
            )

    # --- Siting lever: the same facility on different grids -------------------
    grids = []
    for p in GRID_PRESETS:
        g = p["g_per_kwh"] / 1000
        fac = facility_mwh * g if facility_mwh is not None else None
        avoided = displaced_t - flows["electricity_mwh"] * g
        grids.append(
            {
                **p,
                "facility_t": _r(fac, 0),
                "net_footprint_t": _r(fac - avoided, 0) if fac is not None else None,
            }
        )

    return {
        "assumptions": {**a.model_dump(), "grid_g_per_kwh": grid_g},
        "grid": {
            "g_per_kwh": grid_g,
            "suggested": preset,
            "presets": GRID_PRESETS,
            "source": GRID_SOURCE,
        },
        "annualization_factor": _r(factor, 3),
        "energy": {
            "it_mwh": _r(it_mwh, 0),
            "facility_mwh": _r(facility_mwh, 0),
            "reused_mwh": _r(reused_mwh, 0),
            "delivered_heat_mwh": _r(flows["delivered_mwh"], 0),
            "recovery_electricity_mwh": _r(flows["electricity_mwh"], 0),
            "pue": _r(pue, 3),
            "erf": _r(erf, 3),
            "ere": _r(ere, 3),
            "overhead_metered": "accessory_power_mw" in rows,
        },
        "carbon": {
            "facility_t": _r(facility_t, 0),
            "recovery_electricity_t": _r(recovery_elec_t, 0),
            "displaced_heat_t": _r(displaced_t, 0),
            "net_avoided_t": _r(net_avoided_t, 0),
            "net_footprint_t": _r(net_footprint_t, 0),
            "pct_of_footprint_offset": _r(100 * net_avoided_t / facility_t, 1)
            if facility_t
            else None,
            "homes_heated": _r(flows["delivered_mwh"] / a.home_heat_mwh_per_year, 0),
        },
        "temperature_lever": lever,
        "grid_comparison": grids,
        "threshold_c": threshold_c,
        "sources": {
            "erf": "ISO/IEC 30134-6:2021 (Energy Reuse Factor)",
            "ere": "The Green Grid (Energy Reuse Effectiveness); ERE = (1 - ERF) x PUE",
            "grid": GRID_SOURCE,
        },
    }
