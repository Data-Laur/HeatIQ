import { useEffect, useMemo, useState } from 'react'
import { Area, AreaChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { ChevronDown } from 'lucide-react'
import { api } from '../api/client'
import { useAsync } from '../hooks/useAsync'
import { useDebounced } from '../hooks/useDebounced'
import { fmt } from '../lib/format'
import { ErrorNote, Kpi, Loading, MethodsLink, TooltipShell } from './ui'
import { COLORS, axisProps, gridProps } from '../lib/chartTheme'

// Presentation-only metadata. Bounds and defaults are NOT here: they come
// from the API (`/api/business-case/defaults`, generated from the Pydantic
// model), so frontend and backend validation can never disagree.
const SLIDERS = [
  { key: 'capture_fraction', label: 'Heat capture', step: 0.01, show: (v) => fmt.pct(v * 100) },
  { key: 'heat_price_usd_per_mwh', label: 'Heat sale price', step: 1, show: (v) => `$${v}/MWhth` },
  { key: 'electricity_price_usd_per_mwh', label: 'Electricity price', step: 1, show: (v) => `$${v}/MWhe` },
  { key: 'heat_pump_cop', label: 'Heat-pump COP', step: 0.1, show: (v) => fmt.n(v, 1),
    help: 'Units of heat delivered per unit of compressor electricity. Pumping energy is counted separately.' },
  { key: 'capex_usd_per_kw', label: 'Capex per kW', step: 10, show: (v) => `$${v}/kW` },
  { key: 'discount_rate', label: 'Discount rate', step: 0.005, show: (v) => fmt.pct(v * 100, 1) },
  { key: 'lifetime_years', label: 'Project life', step: 1, show: (v) => `${v} yr` },
  { key: 'opex_pct_of_capex', label: 'O&M (% capex/yr)', step: 0.005, show: (v) => fmt.pct(v * 100, 1), advanced: true },
  { key: 'aux_power_fraction', label: 'Pumping energy', step: 0.005, show: (v) => fmt.pct(v * 100, 1), advanced: true,
    help: 'Electricity for the circulation pumps that move water through the heat exchanger and pipes, as a share of '
      + 'recovered heat. Separate from the heat-pump COP, which covers only the compressor. Both count in electricity used.' },
  { key: 'displaced_heat_tco2_per_mwh', label: 'Displaced heat CO₂', step: 0.01, show: (v) => `${fmt.n(v)} metric tons/MWhth`, advanced: true },
  { key: 'grid_tco2_per_mwh', label: 'Grid CO₂', step: 0.001, show: (v) => `${fmt.n(v, 3)} metric tons/MWhe`, advanced: true,
    help: 'Starts at the grid for the facility’s location (Ember 2024 annual average), the same as the Sustainability page.' },
]

/** Slider limits from the API's JSON schema. An optional field (number or
 *  null, e.g. the grid factor, whose default comes from the site's location)
 *  keeps its limits inside `anyOf`, so look there too. */
function numericBounds(prop) {
  return prop?.anyOf?.find((t) => t.type === 'number') ?? prop ?? {}
}

function Slider({ spec, bounds, value, onChange }) {
  const id = `slider-${spec.key}`
  return (
    <div>
      <div className="flex items-baseline justify-between text-xs">
        <label htmlFor={id} className="text-ink-muted">{spec.label}</label>
        <span className="font-medium tabular-nums text-ink">{spec.show(value)}</span>
      </div>
      <input id={id} type="range" className="mt-1 w-full" min={numericBounds(bounds).minimum} max={numericBounds(bounds).maximum}
        step={spec.step} value={value} onChange={(e) => onChange(spec.key, Number(e.target.value))}
        aria-describedby={spec.help ? `${id}-help` : undefined} />
      {/* Help text is on the page, not in a hover tooltip: people watching a
          screen-share can't see tooltips, and touch screens can't hover. */}
      {spec.help && <p id={`${id}-help`} className="mt-1 text-xs text-ink-muted">{spec.help}</p>}
    </div>
  )
}

/**
 * Sliders -> debounced POST /api/business-case -> KPIs + cumulative cashflow.
 * `onResult` lifts the latest result up to the page so the PDF export can
 * include it.
 */
export default function BusinessCasePanel({ datasetId, onResult }) {
  const defaults = useAsync(() => api.businessCaseDefaults(), [])
  // Only the sliders the user has MOVED are stored; everything else is
  // derived from the server defaults. Deriving instead of copying defaults
  // into state avoids a "sync state in an effect" render loop.
  const [overrides, setOverrides] = useState({})
  const [showAdvanced, setShowAdvanced] = useState(false)
  // Only the moved sliders are SENT. The server fills the rest, including
  // defaults that depend on the site (the grid's CO2 is picked from the
  // facility's location), and returns what it used in `assumptions`.
  const debounced = useDebounced(overrides, 250)
  const result = useAsync(
    (signal) => api.businessCase(datasetId, debounced, signal),
    [datasetId, JSON.stringify(debounced)],
  )
  // What each slider SHOWS: your change, else what the server used, else the
  // schema default (before the first answer arrives).
  const values = useMemo(() => {
    if (!defaults.data) return null
    const props = defaults.data.properties
    const schemaDefaults = Object.fromEntries(Object.keys(props).map((k) => [k, props[k].default ?? 0]))
    return { ...schemaDefaults, ...(result.data?.assumptions ?? {}), ...overrides }
  }, [defaults.data, result.data, overrides])
  useEffect(() => {
    if (result.data) onResult?.(result.data)
  }, [result.data, onResult])

  const setOne = (k, v) => setOverrides((s) => ({ ...s, [k]: v }))
  const r = result.data
  const breakEven = useMemo(() => r?.cashflow.find((c) => c.cumulative >= 0)?.year, [r])

  if (defaults.error) return <ErrorNote error={defaults.error} />
  if (!values) return <Loading />
  const props = defaults.data.properties

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,280px)_1fr]">
      <div className="space-y-4">
        {SLIDERS.filter((s) => !s.advanced).map((s) => (
          <Slider key={s.key} spec={s} bounds={props[s.key]} value={values[s.key]} onChange={setOne} />
        ))}
        <button onClick={() => setShowAdvanced((v) => !v)}
          className="flex items-center gap-1 text-xs text-ink-muted hover:text-ink" aria-expanded={showAdvanced}>
          <ChevronDown className={`h-3.5 w-3.5 transition-transform ${showAdvanced ? 'rotate-180' : ''}`} />
          Advanced assumptions
        </button>
        {showAdvanced && SLIDERS.filter((s) => s.advanced).map((s) => (
          <Slider key={s.key} spec={s} bounds={props[s.key]} value={values[s.key]} onChange={setOne} />
        ))}
      </div>

      <div className={`min-w-0 transition-opacity ${result.loading ? 'opacity-60' : ''}`}>
        <ErrorNote error={result.error} />
        {r && (
          <>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 2xl:grid-cols-5">
              <Kpi label="NPV" value={fmt.usd(r.npv_usd)} tone={r.npv_usd >= 0 ? 'good' : 'bad'}
                hint={`${r.assumptions.lifetime_years} yr @ ${fmt.pct(r.assumptions.discount_rate * 100, 1)}`} />
              <Kpi label="Payback" value={fmt.years(r.simple_payback_years)} hint={`Capex ${fmt.usd(r.capex_usd)}`} />
              <Kpi label="Net / year" value={fmt.usd(r.annual_net_usd)} hint={`Revenue ${fmt.usd(r.annual_revenue_usd)}`} />
              <Kpi label="CO₂ avoided" value={fmt.t(r.annual_co2_avoided_t)} hint="per year" tone="cool" />
              {/* Levelized cost of heat: what each MWh of heat costs to make,
                  capital included. The number a heat buyer compares with gas. */}
              <Kpi label="Cost of heat" value={fmt.usdPerMwhT(r.lcoh_usd_per_mwh_t)}
                hint={`vs $${r.assumptions.heat_price_usd_per_mwh} sale price`} tone="heat" />
            </div>
            <div className="mt-4 text-xs text-ink-muted">
              Cumulative cash flow{breakEven != null ? `, break-even in year ${breakEven}` : ', no break-even within project life'}
            </div>
            <ResponsiveContainer width="100%" height={180}>
              <AreaChart data={r.cashflow} margin={{ top: 8, right: 12, left: 4, bottom: 0 }}>
                <CartesianGrid {...gridProps} />
                <XAxis dataKey="year" {...axisProps} />
                <YAxis tickFormatter={fmt.usd} width={56} {...axisProps} />
                <ReferenceLine y={0} stroke="var(--chart-ref)" />
                <Tooltip cursor={{ stroke: 'var(--chart-cursor)' }}
                  content={({ active, payload }) => active && payload?.length ? (
                    <TooltipShell title={`Year ${payload[0].payload.year}`}
                      rows={[['Cumulative', fmt.usd(payload[0].payload.cumulative), COLORS.model],
                        ['This year', fmt.usd(payload[0].payload.net)]]} />
                  ) : null} />
                <Area type="monotone" dataKey="cumulative" stroke={COLORS.model} strokeWidth={2}
                  fill={COLORS.model} fillOpacity={0.15} dot={false} isAnimationActive={false} />
              </AreaChart>
            </ResponsiveContainer>
            <p className="mt-2 text-xs text-ink-muted">
              {fmt.mwh(r.annual_heat_delivered_mwh)}/yr delivered · {fmt.pct(r.pct_hours_direct)} of hours direct-use ·
              sized for {fmt.n(r.recovery_capacity_kw / 1000, 2)} MWth (P95).{' '}<MethodsLink section="costs">How this is calculated</MethodsLink>
              {r.annualization_factor > 1.2 && ` Annualized from ${fmt.n(8760 / r.annualization_factor, 0)} h of data; seasonal bias possible.`}
            </p>
          </>
        )}
      </div>
    </div>
  )
}
