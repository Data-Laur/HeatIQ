"""Emission factors: the single source of truth for every carbon number.

Every CO2 figure in HeatIQ comes from the constants in this file, and the
Methods & sources page (GET /api/methods) renders them straight from here,
so the page and the maths can't drift apart.

Two different factors, for two different things:
  * NATURAL GAS: the CO2 of the heating that recovered heat REPLACES.
  * GRID: the CO2 of the ELECTRICITY the data center and the recovery system
    use. It depends on where the site is, so it's picked from the facility's
    location (timezone) unless the user sets one.
"""

from __future__ import annotations

# --- Natural gas (heat displaced) ---------------------------------------------
# EPA GHG Emission Factors Hub, stationary combustion: natural gas
# 53.06 kg CO2 per MMBtu (higher heating value). Confirmed in the 2018 and
# 2022 editions: https://www.epa.gov/system/files/documents/2022-04/ghg_emission_factors_hub.pdf
GAS_KG_CO2_PER_MMBTU = 53.06
MMBTU_PER_MWH = 3.412  # 1 MWh = 3.412 MMBtu
GAS_BOILER_EFFICIENCY = 0.90  # typical modern gas boiler
# Per MWh of HEAT delivered: fuel CO2 per MWh, divided by boiler efficiency.
# 53.06 * 3.412 / 0.90 / 1000 = 0.201 metric tons CO2 per MWhth -> 0.20.
GAS_T_CO2_PER_MWH_TH = round(GAS_KG_CO2_PER_MMBTU * MMBTU_PER_MWH / GAS_BOILER_EFFICIENCY / 1000, 2)
GAS_SOURCE = {
    "name": "EPA GHG Emission Factors Hub (natural gas, stationary combustion)",
    "url": "https://www.epa.gov/system/files/documents/2022-04/ghg_emission_factors_hub.pdf",
}

# --- Electricity grids ----------------------------------------------------------
# Annual average grid carbon intensity, g CO2 per kWh (= kg per MWh), 2024.
# Ember via Our World in Data, "Carbon intensity of electricity generation";
# world average from Ember's Global Electricity Review 2025. Country averages
# hide large regional differences (US states vary several-fold), so the UI
# lets users enter their own value.
GRID_PRESETS: list[dict] = [
    {"id": "norway", "label": "Norway", "g_per_kwh": 30},
    {"id": "sweden", "label": "Sweden", "g_per_kwh": 35},
    {"id": "france", "label": "France", "g_per_kwh": 40},
    {"id": "germany", "label": "Germany", "g_per_kwh": 336},
    {"id": "united-states", "label": "United States", "g_per_kwh": 384},
    {"id": "world", "label": "World average", "g_per_kwh": 473},
]
GRID_SOURCE = "Ember via Our World in Data (2024 annual averages); world: Ember 2025 review"
GRID_SOURCE_URL = "https://ourworldindata.org/grapher/carbon-intensity-electricity"

# A regional grid used for the System Overview's Boston-area example.
# ISO New England 2023 Air Emissions Report: 571 lb CO2/MWh including imports
# (633 lb/MWh for in-region generation only).
ISO_NE_2023_LB_PER_MWH = 571
ISO_NE_SOURCE = {
    "name": "ISO New England 2023 Air Emissions Report",
    "url": "https://www.iso-ne.com/static-assets/documents/100016/2023-air-emission-report-20241016.pdf",
}

# Best guess of a dataset's grid from its facility timezone (our only
# location signal for uploads). Only a default: users can override it.
_TZ_TO_PRESET = {
    "US/Eastern": "united-states",
    "US/Central": "united-states",
    "US/Mountain": "united-states",
    "US/Pacific": "united-states",
    "Europe/Oslo": "norway",
}


def suggested_preset(tz: str) -> dict:
    pid = _TZ_TO_PRESET.get(tz, "world")
    return next(p for p in GRID_PRESETS if p["id"] == pid)


def summary() -> dict:
    """Everything the Methods & sources page shows about emission factors."""
    return {
        "natural_gas": {
            "kg_co2_per_mmbtu": GAS_KG_CO2_PER_MMBTU,
            "boiler_efficiency": GAS_BOILER_EFFICIENCY,
            "t_co2_per_mwh_th": GAS_T_CO2_PER_MWH_TH,
            "source": GAS_SOURCE,
        },
        "grid_presets": GRID_PRESETS,
        "grid_source": {"name": GRID_SOURCE, "url": GRID_SOURCE_URL},
        "grid_by_timezone": _TZ_TO_PRESET,
        "iso_ne": {
            "lb_per_mwh": ISO_NE_2023_LB_PER_MWH,
            "t_per_mwh": round(ISO_NE_2023_LB_PER_MWH * 0.000453592, 3),
            "source": ISO_NE_SOURCE,
        },
    }
