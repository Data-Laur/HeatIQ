"""Heat-recovery business case: energy, money, carbon.

Model of the system:

    data-center loop --(heat exchanger)--> heat customer (district heating etc.)
                                \\--(heat pump, only when loop < threshold)

  * Hours where supply >= threshold: heat is sold DIRECTLY. Only a small
    pumping/aux electricity cost applies.
  * Hours below threshold: a heat pump lifts the temperature. With a
    coefficient of performance COP, delivering Q_out of heat takes
    Q_out / COP of electricity, and Q_out = Q_source * COP / (COP - 1)
    because the electricity itself also becomes delivered heat.

Everything is annualised from the dataset: if you upload 90 days, we scale to
8,760 h/yr. We say so in the response (`annualization_factor`) because a
winter-only sample will overstate a heating business case -- the kind of
caveat that protects your credibility in front of a CFO.
"""

from __future__ import annotations

import numpy as np
import pandas as pd
from pydantic import BaseModel, Field

from app.analytics import factors
from app.data import schema

HOURS_PER_YEAR = 8760


class Assumptions(BaseModel):
    """Slider inputs. Field bounds double as server-side validation."""

    capture_fraction: float = Field(0.7, ge=0, le=1, description="Share of waste heat recovered")
    heat_price_usd_per_mwh: float = Field(35, ge=0, le=300)
    electricity_price_usd_per_mwh: float = Field(80, ge=0, le=500)
    heat_pump_cop: float = Field(4.0, ge=1.5, le=8)
    capex_usd_per_kw: float = Field(600, ge=0, le=5000, description="Per kW of recovery capacity")
    opex_pct_of_capex: float = Field(0.03, ge=0, le=0.2, description="Annual O&M as share of capex")
    aux_power_fraction: float = Field(
        0.02, ge=0, le=0.2, description="Pumping energy per MWh moved"
    )
    discount_rate: float = Field(0.07, ge=0, le=0.3)
    lifetime_years: int = Field(15, ge=1, le=40)
    # CO2 factors come from app/analytics/factors.py, shared with the
    # Sustainability page, so both pages report the same CO2.
    displaced_heat_tco2_per_mwh: float = Field(factors.GAS_T_CO2_PER_MWH_TH, ge=0, le=1)
    # None -> the facility location's grid (same preset the Sustainability
    # page picks). Metric tons CO2 per MWh of electricity.
    grid_tco2_per_mwh: float | None = Field(None, ge=0, le=1.5)


def capital_recovery_factor(rate: float, years: int) -> float:
    """Share of an investment to pay back each year at `rate` over `years`."""
    if rate == 0:
        return 1 / years
    g = (1 + rate) ** years
    return rate * g / (g - 1)


def energy_flows(
    df: pd.DataFrame,
    capture_fraction: float,
    heat_pump_cop: float,
    aux_power_fraction: float,
    threshold_c: float,
    temp_offset_c: float = 0.0,
) -> dict:
    """Annual heat delivered and electricity used by a heat-recovery system.

    Shared by the business case and the sustainability page so both always
    describe the same physical system. `temp_offset_c` shifts the supply
    temperature to answer "what if the facility ran its coolant N degrees
    hotter?" (a design decision for new builds and retrofits).
    """
    d = df.dropna(subset=[schema.TARGET])
    if d.empty:
        raise ValueError("Dataset has no waste-heat values.")

    source = d[schema.TARGET].to_numpy() * capture_fraction  # MW, per hour -> MWh
    if "supply_temp_c" in d:
        temp = d["supply_temp_c"].to_numpy() + temp_offset_c
        # Unknown temperature hours are treated conservatively as "needs lift".
        direct_mask = np.nan_to_num(temp, nan=-np.inf) >= threshold_c
    else:
        direct_mask = np.zeros(len(d), dtype=bool)

    lift = ~direct_mask
    cop = heat_pump_cop
    delivered_direct = source[direct_mask].sum()
    delivered_hp = (source[lift] * cop / (cop - 1)).sum()
    hp_elec = (source[lift] / (cop - 1)).sum()  # = delivered_hp / cop
    aux_elec = source.sum() * aux_power_fraction

    factor = HOURS_PER_YEAR / len(d)  # each row is one hour after normalisation
    return {
        "rows": d,
        "factor": factor,
        "source_mwh": float(source.sum() * factor),  # heat taken from the DC = "reused energy"
        "delivered_mwh": float((delivered_direct + delivered_hp) * factor),
        "electricity_mwh": float((hp_elec + aux_elec) * factor),
        "pct_direct": float(direct_mask.mean()),
        # Size equipment on the 95th-percentile load, not the peak: designing
        # for the single highest hour over-sizes kit that sits idle 99% of the time.
        "p95_kw": float(np.percentile(source, 95)) * 1000 * (1 + lift.mean() / (cop - 1)),
    }


def compute(df: pd.DataFrame, a: Assumptions, threshold_c: float, tz: str = "UTC") -> dict:
    grid = factors.suggested_preset(tz)
    if a.grid_tco2_per_mwh is None:
        a = a.model_copy(update={"grid_tco2_per_mwh": grid["g_per_kwh"] / 1000})
    flows_ = energy_flows(
        df, a.capture_fraction, a.heat_pump_cop, a.aux_power_fraction, threshold_c
    )
    factor = flows_["factor"]
    delivered = flows_["delivered_mwh"]
    elec = flows_["electricity_mwh"]
    direct_share = flows_["pct_direct"]
    p95_kw = flows_["p95_kw"]
    capex = p95_kw * a.capex_usd_per_kw

    revenue = delivered * a.heat_price_usd_per_mwh
    energy_cost = elec * a.electricity_price_usd_per_mwh
    om_cost = capex * a.opex_pct_of_capex
    net = revenue - energy_cost - om_cost

    # Levelized cost of heat (LCOH), $ per MWh of heat delivered: what each
    # MWh_t costs to produce over the project's life. Capex is spread into
    # equal yearly payments with the capital recovery factor (the same maths
    # as a mortgage payment), then running costs are added. Comparable with a
    # gas boiler's cost of heat, which is how heat buyers will judge it.
    crf = capital_recovery_factor(a.discount_rate, a.lifetime_years)
    lcoh = (capex * crf + om_cost + energy_cost) / delivered if delivered else None

    years = np.arange(0, a.lifetime_years + 1)
    flows = np.where(years == 0, -capex, net)
    disc = (1 + a.discount_rate) ** years
    npv = float(np.sum(flows / disc))
    cumulative = np.cumsum(flows)
    payback = float(capex / net) if net > 0 else None

    co2 = delivered * a.displaced_heat_tco2_per_mwh - elec * a.grid_tco2_per_mwh

    return {
        "assumptions": a.model_dump(),
        "grid_suggested": grid,
        "annualization_factor": round(factor, 3),
        "pct_hours_direct": round(100 * direct_share, 1),
        "annual_heat_delivered_mwh": round(delivered, 0),
        "annual_electricity_mwh": round(elec, 0),
        "recovery_capacity_kw": round(p95_kw, 0),
        "capex_usd": round(capex, 0),
        "annual_revenue_usd": round(revenue, 0),
        "annual_energy_cost_usd": round(energy_cost, 0),
        "annual_om_cost_usd": round(om_cost, 0),
        "annual_net_usd": round(net, 0),
        "simple_payback_years": round(payback, 2) if payback is not None else None,
        "npv_usd": round(npv, 0),
        "lcoh_usd_per_mwh_t": round(lcoh, 2) if lcoh is not None else None,
        "annual_co2_avoided_t": round(co2, 1),
        "cashflow": [
            {"year": int(y), "net": round(float(f), 0), "cumulative": round(float(c), 0)}
            for y, f, c in zip(years, flows, cumulative, strict=True)
        ],
    }
