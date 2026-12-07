import { useMemo, useState } from 'react'
import { Bar, BarChart, CartesianGrid, Cell, LabelList, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { api } from '../api/client'
import { useAsync } from '../hooks/useAsync'
import { useDebounced } from '../hooks/useDebounced'
import { useDataset } from '../context/DatasetContext'
import { useViewMode } from '../context/ViewModeContext'
import { useUnits } from '../context/UnitsContext'
import { Card, ErrorNote, Kpi, Loading, LocationTag, MethodsLink, TooltipShell } from '../components/ui'
import DatasetWarnings from '../components/DatasetWarnings'
import { COLORS, axisProps, gridProps } from '../lib/chartTheme'
import { fmt } from '../lib/format'

// 'metric tons' in full: in the US a bare 't' is easily misread as short tons.
const t = (v) => (v == null ? '--' : `${fmt.n(v, 0)} metric tons`)

/** Bar value label that sits past the bar's end, on the side the bar grows
 *  (left for negative values), so it never collides with the axis labels. */
function SignedLabel({ x, y, width, height, value }) {
  const neg = value < 0
  return (
    <text x={neg ? x + width - 6 : x + width + 6} y={y + height / 2} dy={4}
      textAnchor={neg ? 'end' : 'start'} fill="var(--color-ink-muted)" fontSize={14}>
      {fmt.n(value, 0)}
    </text>
  )
}
/** Round "nice" step: 1, 2, 2.5 or 5 x 10^k, e.g. 2,500 rather than 2,318. */
function niceStep(raw) {
  const p = 10 ** Math.floor(Math.log10(raw || 1))
  return [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= raw)
}

/** Value-axis domain and ticks on round numbers, padded so the bar value
 *  labels (which sit past each bar's end) have room on both sides.
 *  Negative bars get extra room because their labels sit to the left. */
function niceAxis(values) {
  const lo = Math.min(0, ...values)
  const hi = Math.max(0, ...values)
  const span = hi - lo || 1
  const step = niceStep(span / 6)
  const min = lo < 0 ? -Math.ceil((-lo + span * 0.12) / step) * step : 0
  const max = hi > 0 ? Math.ceil((hi + span * 0.1) / step) * step : 0
  const ticks = []
  for (let v = min; v <= max + step / 2; v += step) ticks.push(v)
  return { domain: [min, max], ticks }
}

// Slider presentation; bounds and defaults come from the API's Pydantic model.
const SLIDERS = [
  { key: 'capture_fraction', label: 'Heat captured', step: 0.01, show: (v) => fmt.pct(v * 100) },
  { key: 'heat_pump_cop', label: 'Heat-pump COP', step: 0.1, show: (v) => fmt.n(v, 1) },
  { key: 'displaced_heat_t_per_mwh', label: 'CO₂ of heat displaced', step: 0.01, show: (v) => `${fmt.n(v)} metric tons/MWhth` },
  { key: 'home_heat_mwh_per_year', label: 'Heat per home', step: 0.5, show: (v) => `${fmt.n(v, 1)} MWhth/yr` },
]

export default function SustainabilityPage() {
  const { datasetId, summary } = useDataset()
  const { showBusiness, showData } = useViewMode()
  useUnits() // re-render when °C/°F changes
  const defaults = useAsync(() => api.sustainabilityDefaults(), [])
  // Only what the user changed is sent; the server fills in the rest,
  // including a grid default picked from the facility's location.
  const [overrides, setOverrides] = useState({})
  const debounced = useDebounced(overrides, 250)
  const res = useAsync((signal) => api.sustainability(datasetId, debounced, signal), [datasetId, JSON.stringify(debounced)])
  const r = res.data

  const props = defaults.data?.schema.properties
  const value = (k) => overrides[k] ?? r?.assumptions[k] ?? props?.[k]?.default
  const set = (k, v) => setOverrides((s) => ({ ...s, [k]: v }))

  if (res.error && !r) return <ErrorNote error={res.error} />
  if (!r || !props) return <Loading label="Calculating footprint…" />
  const e = r.energy
  const c = r.carbon

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Sustainability</h1>
        <p className="text-sm text-ink-muted">
          How much energy gets a second life, what that does to the carbon footprint, and which design choices move it.
        </p>
        {summary?.name && (
          <div className="mt-1 flex flex-wrap items-center gap-3 text-sm">
            <span className="text-ink">{summary.name}</span>
            <LocationTag location={summary.location} />
          </div>
        )}
      </div>

      <DatasetWarnings />

      <div className={`grid grid-cols-2 gap-3 md:grid-cols-4 ${res.loading ? 'opacity-60' : ''}`}>
        <Kpi label="Net CO₂ avoided" value={`${t(c.net_avoided_t)}/yr`} tone="cool"
          hint={c.pct_of_footprint_offset != null ? `offsets ${fmt.pct(c.pct_of_footprint_offset)} of the footprint` : null} />
        <Kpi label="Energy reused" value={fmt.pct(e.erf * 100)}
          hint={showData ? `ERF ${fmt.n(e.erf, 3)}` : 'of all facility energy'} tone="heat" />
        <Kpi label="Homes heated" value={fmt.n(c.homes_heated, 0)} hint={`at ${fmt.n(value('home_heat_mwh_per_year'), 1)} MWhth each`} />
        {showData
          ? <Kpi label="ERE vs PUE" value={`${fmt.n(e.ere, 2)} vs ${fmt.n(e.pue, 2)}`} hint="lower ERE = more energy reused" tone="model" />
          : <Kpi label="Facility footprint" value={`${t(c.facility_t)}/yr`} hint={`on a ${fmt.n(r.grid.g_per_kwh, 0)} g/kWh grid`} />}
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <Card title="Carbon footprint, with and without heat recovery" subtitle="Metric tons of CO₂ per year">
          <CarbonBars carbon={c} />
          {showBusiness && (
            <p className="mt-3 text-sm text-ink-muted">
              Running this facility emits about <span className="text-ink">{t(c.facility_t)}</span> a year on this grid.
              Selling its waste heat avoids <span className="text-ink">{t(c.net_avoided_t)}</span> by replacing{' '}
              gas-fired heating, after the recovery system’s own electricity
              {c.net_footprint_t < 0 ? ', which is more than the facility emits.' : '.'}
            </p>
          )}
        </Card>

        <Card title="Assumptions" subtitle="Edit to match your site">
          <GridPicker grid={r.grid} value={value('grid_g_per_kwh')} onChange={(v) => set('grid_g_per_kwh', v)} />
          <div className="mt-4 space-y-4">
            {SLIDERS.map((s) => (
              <div key={s.key}>
                <div className="flex items-baseline justify-between text-xs">
                  <label htmlFor={`sus-${s.key}`} className="text-ink-muted">{s.label}</label>
                  <span className="font-medium tabular-nums text-ink">{s.show(value(s.key))}</span>
                </div>
                <input id={`sus-${s.key}`} type="range" className="mt-1 w-full" step={s.step}
                  min={props[s.key].minimum ?? props[s.key].exclusiveMinimum ?? 0} max={props[s.key].maximum}
                  value={value(s.key)} onChange={(ev) => set(s.key, Number(ev.target.value))} />
              </div>
            ))}
          </div>
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Design lever: run the coolant hotter"
          subtitle={`Share of hours at or above ${fmt.c(r.threshold_c, 0)}, where heat can be used without a heat pump`}>
          <TemperatureLever lever={r.temperature_lever} />
        </Card>
        <Card title="Siting lever: the same facility on different grids"
          subtitle="Net footprint after heat recovery, metric tons of CO₂ per year. Below zero: recovery avoids more than the facility emits.">
          <GridComparison rows={r.grid_comparison} current={r.grid.g_per_kwh} />
        </Card>
      </div>

      {showData && (
        <Card title="Definitions and sources">
          <dl className="grid gap-x-8 gap-y-3 text-xs sm:grid-cols-2">
            <div><dt className="font-medium text-ink">ERF, Energy Reuse Factor</dt>
              <dd className="text-ink-muted">Reused energy ÷ total facility energy. {r.sources.erf}.</dd></div>
            <div><dt className="font-medium text-ink">ERE, Energy Reuse Effectiveness</dt>
              <dd className="text-ink-muted">(Total − reused) ÷ IT energy. {r.sources.ere}.</dd></div>
            <div><dt className="font-medium text-ink">Reused energy</dt>
              <dd className="text-ink-muted">Heat taken from the data center: {fmt.mwh(e.reused_mwh)}/yr. Heat delivered after the heat pump: {fmt.mwh(e.delivered_heat_mwh)}/yr.</dd></div>
            <div><dt className="font-medium text-ink">Grid carbon intensity</dt>
              <dd className="text-ink-muted">{r.grid.source}. Country averages; regional grids can differ several-fold.</dd></div>
          </dl>
          <p className="mt-3 text-xs text-ink-muted">All factors, standards and defaults: <MethodsLink section="emissions" />.</p>
          {r.annualization_factor > 1.2 && (
            <p className="mt-3 text-xs text-ink-muted">Annualized from {fmt.n(8760 / r.annualization_factor, 0)} hours of data.</p>
          )}
        </Card>
      )}
    </div>
  )
}

function GridPicker({ grid, value, onChange }) {
  const match = grid.presets.find((p) => p.g_per_kwh === value)
  return (
    <div>
      <label htmlFor="grid-preset" className="text-xs text-ink-muted">Electricity grid</label>
      <div className="mt-1 space-y-2">
        <select id="grid-preset" value={match?.id ?? 'custom'} onChange={(e) => {
          const p = grid.presets.find((x) => x.id === e.target.value)
          if (p) onChange(p.g_per_kwh)
        }} className="select w-full rounded-lg border border-ink/10 bg-surface/80 py-1.5 pl-3 text-sm text-ink">
          {grid.presets.map((p) => (
            <option key={p.id} value={p.id}>{p.label}{p.id === grid.suggested.id ? ' (this site)' : ''}</option>
          ))}
          {!match && <option value="custom">Custom</option>}
        </select>
        <label className="flex items-center justify-between gap-1 rounded-lg border border-ink/10 bg-surface/80 px-3 py-1.5 text-sm">
          <span className="text-xs text-ink-muted">Carbon intensity</span>
          <span className="flex items-center gap-1">
          <input type="number" min={0} max={1200} value={value}
            onChange={(e) => onChange(Number(e.target.value))}
            className="w-16 bg-transparent text-right tabular-nums text-ink outline-none" aria-label="Grid intensity in g CO2 per kWh" />
          <span className="text-xs text-ink-muted">g CO₂/kWh</span>
          </span>
        </label>
      </div>
    </div>
  )
}

/** Waterfall of the footprint: emissions up, displaced heat down, net. */
function CarbonBars({ carbon: c }) {
  const rows = [
    { name: 'Facility electricity', value: c.facility_t, kind: 'add' },
    { name: 'Recovery electricity', value: c.recovery_electricity_t, kind: 'add' },
    { name: 'Gas heating displaced', value: -c.displaced_heat_t, kind: 'cut' },
    { name: 'Net footprint', value: c.net_footprint_t, kind: 'total' },
  ]
  const axis = niceAxis(rows.map((r) => r.value))
  const fill = { add: COLORS.model, cut: COLORS.cool, total: COLORS.heat }
  return (
    <ResponsiveContainer width="100%" height={220}>
      <BarChart data={rows} layout="vertical" margin={{ top: 4, right: 64, left: 8, bottom: 0 }} barCategoryGap={8}>
        <CartesianGrid stroke="var(--chart-grid)" horizontal={false} />
        <XAxis type="number" domain={axis.domain} ticks={axis.ticks} tickFormatter={(v) => fmt.n(v, 0)} {...axisProps} />
        <YAxis type="category" dataKey="name" width={180} {...axisProps} />
        <ReferenceLine x={0} stroke="var(--chart-ref)" />
        <Tooltip cursor={{ fill: 'var(--chart-cursor-fill)' }}
          content={({ active, payload }) => active && payload?.length ? (
            <TooltipShell title={payload[0].payload.name} rows={[['t CO₂ / yr', fmt.n(payload[0].value, 0), fill[payload[0].payload.kind]]]} />
          ) : null} />
        <Bar dataKey="value" radius={4} animationDuration={800}>
          {rows.map((r) => <Cell key={r.name} fill={fill[r.kind]} />)}
          <LabelList dataKey="value" content={<SignedLabel />} />
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  )
}

function TemperatureLever({ lever }) {
  const { showData } = useViewMode()
  // Highlight a few steps in a table: the chart shows the shape, the table
  // gives citable numbers, including the carbon effect, which can go either way.
  const steps = useMemo(() => lever.filter((p) => [0, 3, 5, 10].includes(p.offset_c)), [lever])
  if (!lever.length) return <p className="py-10 text-center text-sm text-ink-muted">This dataset has no coolant temperature.</p>
  const base = lever[0]
  return (
    <>
      <ResponsiveContainer width="100%" height={170}>
        <LineChart data={lever} margin={{ top: 8, right: 12, left: 4, bottom: 0 }}>
          <CartesianGrid {...gridProps} />
          <XAxis dataKey="offset_c" tickFormatter={(v) => `+${fmt.dc(v, 0)}`} {...axisProps} />
          <YAxis domain={[0, 100]} tickFormatter={(v) => `${v}%`} width={44} {...axisProps} />
          <Tooltip cursor={{ stroke: 'var(--chart-cursor)' }}
            content={({ active, payload }) => active && payload?.length ? (
              <TooltipShell title={`Coolant +${fmt.dc(payload[0].payload.offset_c, 0)} (avg ${fmt.c(payload[0].payload.mean_supply_c)})`}
                rows={[['Hours direct reuse', fmt.pct(payload[0].value, 1), COLORS.heat]]} />
            ) : null} />
          <Line dataKey="pct_hours_direct" stroke={COLORS.heat} strokeWidth={2} dot={false} activeDot={{ r: 4 }} />
        </LineChart>
      </ResponsiveContainer>
      <table className="mt-3 w-full text-xs">
        <thead className="text-ink-muted">
          <tr>
            <th className="py-1 text-left font-medium">Coolant</th>
            <th className="py-1 text-right font-medium">Direct-use hours</th>
            <th className="py-1 text-right font-medium">Heat-pump power saved</th>
            <th className="py-1 text-right font-medium">CO₂ avoided</th>
          </tr>
        </thead>
        <tbody>
          {steps.map((p) => (
            <tr key={p.offset_c} className="border-t border-ink/5 tabular-nums">
              <td className="py-1.5">{p.offset_c === 0 ? 'Today' : `+${fmt.dc(p.offset_c, 0)}`} <span className="text-ink-muted">({fmt.c(p.mean_supply_c)})</span></td>
              <td className="py-1.5 text-right">{fmt.pct(p.pct_hours_direct)}</td>
              <td className="py-1.5 text-right">{fmt.mwhE(base.recovery_electricity_mwh - p.recovery_electricity_mwh)}/yr</td>
              <td className="py-1.5 text-right">{t(p.net_avoided_t)}/yr</td>
            </tr>
          ))}
        </tbody>
      </table>
      {/* The counter-intuitive case, explained rather than hidden. */}
      {lever.at(-1).net_avoided_t < base.net_avoided_t && (
        <p className="mt-3 text-xs text-ink-muted">
          On this clean grid, hotter coolant saves electricity but slightly <em>reduces</em> CO₂ avoided: heat pumps
          turn low-carbon electricity into extra heat, which displaces more gas.
          {showData && ' Delivered heat = recovered heat × COP ÷ (COP − 1) when a heat pump runs.'}
        </p>
      )}
    </>
  )
}

function GridComparison({ rows, current }) {
  const data = rows.map((r) => ({ ...r, current: r.g_per_kwh === current }))
  const axis = niceAxis(data.map((r) => r.net_footprint_t))
  return (
    <ResponsiveContainer width="100%" height={250}>
      <BarChart data={data} layout="vertical" margin={{ top: 4, right: 64, left: 8, bottom: 0 }} barCategoryGap={6}>
        <CartesianGrid stroke="var(--chart-grid)" horizontal={false} />
        <XAxis type="number" domain={axis.domain} ticks={axis.ticks} tickFormatter={(v) => fmt.n(v, 0)} {...axisProps} />
        <YAxis type="category" dataKey="label" width={185}
          tickFormatter={(v, i) => `${v} · ${data[i]?.g_per_kwh} g`} {...axisProps} />
        <ReferenceLine x={0} stroke="var(--chart-ref)" />
        <Tooltip cursor={{ fill: 'var(--chart-cursor-fill)' }}
          content={({ active, payload }) => active && payload?.length ? (
            <TooltipShell title={`${payload[0].payload.label} (${payload[0].payload.g_per_kwh} g CO₂/kWh)`}
              rows={[['Net footprint', `${fmt.n(payload[0].value, 0)} metric tons/yr`, COLORS.cool],
                ['Facility alone', `${fmt.n(payload[0].payload.facility_t, 0)} metric tons/yr`]]} />
          ) : null} />
        <Bar dataKey="net_footprint_t" radius={4} animationDuration={800}>
          {data.map((r) => <Cell key={r.id} fill={r.current ? COLORS.heat : COLORS.cool} fillOpacity={r.current ? 1 : 0.55} />)}
          <LabelList dataKey="net_footprint_t" content={<SignedLabel />} />
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  )
}
