import { useState } from 'react'
import { AlertTriangle, Info, Wrench } from 'lucide-react'
import { api } from '../api/client'
import { useAsync } from '../hooks/useAsync'
import { useDebounced } from '../hooks/useDebounced'
import { useDataset } from '../context/DatasetContext'
import { useViewMode } from '../context/ViewModeContext'
import { useUnits } from '../context/UnitsContext'
import { Card, ErrorNote, Kpi, Loading, LocationTag, MethodsLink, Notice } from '../components/ui'
import DatasetWarnings from '../components/DatasetWarnings'
import { fmt } from '../lib/format'

// One brief, many readers. Watch-outs are tagged by role so each team on a
// project can filter to what's theirs, while everyone works from the same
// numbers. That's the "nothing gets lost in translation" part.
const ROLES = [
  { id: 'all', label: 'Everyone' },
  { id: 'engineering', label: 'Engineering' },
  { id: 'operations', label: 'Operations' },
  { id: 'commercial', label: 'Commercial' },
  { id: 'sustainability', label: 'Sustainability' },
]
const ROLE_LABEL = Object.fromEntries(ROLES.map((r) => [r.id, r.label]))

export default function RetrofitPage() {
  const { datasetId, summary } = useDataset()
  const { showData } = useViewMode()
  const { tempUnit } = useUnits()
  const [assumptions, setAssumptions] = useState({
    network: 'dh4', capture_fraction: 0.7, storage_hours: 2, distance_km: 1, setting: 'urban',
  })
  const [role, setRole] = useState('all')
  const debounced = useDebounced(assumptions, 250)
  // The brief's text is written by the API, so it needs the display unit too.
  const res = useAsync(
    (signal) => api.retrofit(datasetId, { ...debounced, temp_unit: tempUnit }, signal),
    [datasetId, JSON.stringify(debounced), tempUnit],
  )
  const r = res.data
  const set = (k, v) => setAssumptions((s) => ({ ...s, [k]: v }))

  if (res.error && !r) return <ErrorNote error={res.error} />
  if (!r) return <Loading label="Sizing equipment…" />
  const i = r.inputs
  const d = r.distribution
  const flags = r.watch_outs.filter((f) => role === 'all' || f.role === role || f.role === 'all')

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Retrofit brief</h1>
        <p className="text-sm text-ink-muted">
          What it would take to recover this facility’s heat: indicative equipment, things to watch for, and local context.
        </p>
        {summary?.name && (
          <div className="mt-1 flex flex-wrap items-center gap-3 text-sm">
            <span className="text-ink">{summary.name}</span>
            <LocationTag location={summary.location} />
          </div>
        )}
      </div>

      <Notice tone="info">
        <span className="font-medium">{r.disclaimer}</span> Sizes come from hourly data and textbook relationships;
        real designs need site surveys, the heat customer’s network data and local codes.
      </Notice>
      <DatasetWarnings />

      <Card title="Heat customer" subtitle="Where the heat goes sets the temperature, and so the equipment">
        <div className="grid gap-5 md:grid-cols-[minmax(0,2fr)_1fr_1fr]">
          <div>
            <label htmlFor="network" className="text-xs text-ink-muted">Network type</label>
            <select id="network" value={assumptions.network} onChange={(e) => set('network', e.target.value)}
              className="select mt-1 w-full rounded-lg border border-ink/10 bg-surface/80 py-1.5 pl-3 text-sm text-ink">
              {r.networks.map((n) => (
                <option key={n.key} value={n.key}>{n.label} · {fmt.c(n.supply_c, 0)} / {fmt.c(n.return_c, 0)}</option>
              ))}
            </select>
            <p className="mt-1 text-xs text-ink-muted">Typical design temperatures. Replace with the customer’s actual figures.</p>
          </div>
          <Range id="capture" label="Heat captured" value={assumptions.capture_fraction} min={0.05} max={1} step={0.05}
            show={(v) => fmt.pct(v * 100)} onChange={(v) => set('capture_fraction', v)} />
          <Range id="storage" label="Buffer storage" value={assumptions.storage_hours} min={0} max={12} step={0.5}
            show={(v) => `${v} h`} onChange={(v) => set('storage_hours', v)} />
        </div>
      </Card>

      <div className={`grid grid-cols-2 gap-3 md:grid-cols-4 ${res.loading ? 'opacity-60' : ''}`}>
        <Kpi label="Recovery capacity" value={fmt.mw(i.p95_source_mw, 1)} hint="95th-percentile captured heat" tone="heat" />
        <Kpi label="Heat-source temperature" value={fmt.c(i.typical_source_c)} hint={`${fmt.c(i.cold_day_source_c)} on cold days`} />
        <Kpi label="Heat pump needed" value={fmt.pct(i.pct_hours_needing_lift)} hint={`of hours, to reach ${fmt.c(r.network.supply_c, 0)}`} />
        <Kpi label="Heat-pump efficiency" value={i.cop_design ? `COP ${fmt.n(i.cop_design, 1)}` : 'not needed'}
          hint={i.cop_cold_day ? `${fmt.n(i.cop_cold_day, 1)} on cold days` : null} tone="model" />
      </div>

      <Card title="Indicative equipment" subtitle="Order-of-magnitude sizes to brief an engineer">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-sm">
            <thead className="text-left text-xs text-ink-muted">
              <tr><th className="pb-2 font-medium">Item</th><th className="pb-2 font-medium">Indicative size</th><th className="pb-2 font-medium">Why / notes</th></tr>
            </thead>
            <tbody>
              {r.equipment.map((e) => (
                <tr key={e.item} className="border-t border-ink/5 align-top">
                  <td className="py-2.5 pr-4 font-medium text-ink">
                    <span className="flex items-center gap-2"><Wrench className="h-3.5 w-3.5 text-ink-muted" aria-hidden />{e.item}</span>
                  </td>
                  <td className="py-2.5 pr-4 tabular-nums text-ink">{e.size}</td>
                  <td className="py-2.5 text-ink-muted">{e.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Getting the heat to the customer: the question heat buyers ask first. */}
      <Card title="Getting the heat to the customer"
        subtitle="Pipe cost, heat lost on the way, and what each MWhth costs at the customer's building">
        <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <Range id="distance" label="Distance to the heat customer" value={assumptions.distance_km} min={0} max={10} step={0.25}
            show={(v) => `${v} km (${fmt.n(v * 0.621, 1)} mi)`} onChange={(v) => set('distance_km', v)} />
          <div>
            <label htmlFor="setting" className="text-xs text-ink-muted">Pipe route through</label>
            <select id="setting" value={assumptions.setting} onChange={(e) => set('setting', e.target.value)}
              className="select mt-1 w-full rounded-lg border border-ink/10 bg-surface/80 py-1.5 pl-3 text-sm text-ink">
              <option value="urban">Urban streets (paved, dense utilities)</option>
              <option value="suburban">Suburban (partly paved)</option>
              <option value="rural">Open ground (unpaved)</option>
            </select>
          </div>
        </div>
        <div className={`mt-5 grid grid-cols-2 gap-3 md:grid-cols-4 ${res.loading ? 'opacity-60' : ''}`}>
          <Kpi label="Cost at the building" value={fmt.usdPerMwhT(d.cost_at_building_usd_per_mwh_t)}
            hint={`plant ${fmt.usdPerMwhT(d.plant_cost_usd_per_mwh_t)} + pipe ${fmt.usdPerMwhT(d.distribution_cost_usd_per_mwh_t)}`} tone="heat" />
          <Kpi label="Pipe investment" value={fmt.usd(d.pipe_capex_usd)}
            hint={`~DN${d.pipe_dn} at ${fmt.usd(d.pipe_cost_usd_per_m)}/m of route`} />
          <Kpi label="Heat lost in the pipe" value={fmt.pct(d.heat_loss_pct, 2)}
            hint={`${fmt.mwh(d.heat_loss_mwh_t_per_year)} per year`} tone="cool" />
          <Kpi label="Pumping power" value={`${fmt.mwhE(d.pumping_mwh_e_per_year)}/yr`} hint="circulation pumps, separate from heat-pump COP" />
        </div>
        <p className="mt-3 text-xs text-ink-muted">
          Pipe costs: {d.assumptions.pipe_cost_source}. These are European benchmarks; US downtown costs are often higher,
          so replace them with a local quote. Losses assume {d.assumptions.pipe_loss_w_per_mk} W per metre per °C of
          insulated pipe; pipe paid off over {d.assumptions.pipe_life_years} years at {fmt.pct(d.assumptions.discount_rate * 100)}.
          {' '}<MethodsLink section="costs" />
        </p>
      </Card>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.6fr)_1fr]">
        <Card title="Watch-outs" subtitle="Flagged from this dataset, tagged by who owns them"
          action={
            <div className="flex flex-wrap gap-1" role="group" aria-label="Filter by role">
              {ROLES.map((x) => (
                <button key={x.id} onClick={() => setRole(x.id)} aria-pressed={role === x.id}
                  className={`rounded-full border px-2.5 py-0.5 text-xs transition-colors ${role === x.id ? 'border-ink/30 bg-ink/10 text-ink' : 'border-ink/10 text-ink-muted hover:text-ink'}`}>
                  {x.label}
                </button>
              ))}
            </div>
          }>
          <ul className="space-y-3">
            {flags.map((f) => (
              <li key={f.title} className="flex gap-3">
                {f.level === 'warn'
                  ? <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-heat" aria-label="Warning" />
                  : <Info className="mt-0.5 h-4 w-4 shrink-0 text-cool" aria-label="Note" />}
                <div>
                  <div className="flex flex-wrap items-center gap-2 text-sm font-medium text-ink">
                    {f.title}
                    <span className="rounded-full bg-ink/5 px-2 py-0.5 text-xs font-normal uppercase tracking-wide text-ink-muted">
                      {f.role === 'all' ? 'Everyone' : ROLE_LABEL[f.role]}
                    </span>
                  </div>
                  <p className="mt-0.5 text-sm text-ink-muted">{f.detail}</p>
                </div>
              </li>
            ))}
            {!flags.length && <li className="text-sm text-ink-muted">Nothing flagged for this role.</li>}
          </ul>
        </Card>

        <div className="space-y-6">
          <Card title="Local context" subtitle={summary?.location ?? 'Based on the facility timezone'}>
            <ul className="list-disc space-y-2 pl-4 text-sm text-ink-muted marker:text-ink-muted/50">
              {r.region_notes.map((n) => <li key={n}>{n}</li>)}
            </ul>
          </Card>
          {showData && (
            <Card title="Method" subtitle="How the sizes are estimated">
              <ul className="space-y-1.5 text-xs text-ink-muted">
                <li>Sizing basis: {r.method.sizing_basis}.</li>
                <li>Heat-pump COP = {r.method.carnot_efficiency} × Carnot COP, with 3 K refrigerant approaches.</li>
                <li>Heat exchanger approach: {r.method.hx_approach_k} K. Pipe velocity: {r.method.pipe_velocity_m_s} m/s.</li>
                <li>Water: Q [kW] = 1.163 × flow [m³/h] × ΔT [K].</li>
                {i.pue && <li>Measured PUE: {fmt.n(i.pue, 3)}.</li>}
              </ul>
            </Card>
          )}
        </div>
      </div>
    </div>
  )
}

function Range({ id, label, value, min, max, step, show, onChange }) {
  return (
    <div>
      <div className="flex items-baseline justify-between text-xs">
        <label htmlFor={id} className="text-ink-muted">{label}</label>
        <span className="font-medium tabular-nums text-ink">{show(value)}</span>
      </div>
      <input id={id} type="range" className="mt-2 w-full" min={min} max={max} step={step} value={value}
        onChange={(e) => onChange(Number(e.target.value))} />
    </div>
  )
}
