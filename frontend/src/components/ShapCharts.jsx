import { Bar, BarChart, CartesianGrid, Cell, LabelList, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { TooltipShell } from './ui'
import { CHART_FONT, COLORS, axisProps } from '../lib/chartTheme'
import { FEATURE_LABELS, UNIT, fmt } from '../lib/format'

/**
 * SHAP waterfall for ONE forecast hour.
 *
 * SHAP values are additive: forecast = base value + sum of contributions.
 * The base value is the model's AVERAGE hour; each input then pushes this
 * hour's forecast up or down from it. ALL the pushes together make up the
 * gap: no single pair of inputs has to, and big pushes can cancel out
 * (for Frontier's first forecast hour: month +0.28 and accessory -0.26
 * nearly cancel, while compute load alone is -0.89 of the -1.03 gap).
 *
 * How it's drawn, so the sum can be checked by eye:
 *   - the base value and the forecast are labelled VERTICAL LINES, not bars
 *     (a bar from the axis edge suggested a length that meant nothing);
 *   - each input is a floating bar from the running total to the next one,
 *     with its signed value printed at the end;
 *   - a last "Total change" bar spans exactly base -> forecast.
 * Recharts has no waterfall type, so each bar is a stack of an invisible
 * "offset" segment and the visible step.
 *
 * Colour is diverging: amber pushes waste heat UP, cyan pushes it DOWN. The
 * printed sign carries the same meaning, so colour is never the only cue.
 */
export function ShapWaterfall({ point, baseValue }) {
  const entries = Object.entries(point.shap)
    .filter(([, v]) => v != null)
    .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
  let running = baseValue
  const rows = []
  for (const [feature, v] of entries) {
    rows.push({
      feature,
      name: FEATURE_LABELS[feature] ?? feature,
      offset: Math.min(running, running + v),
      value: Math.abs(v),
      kind: v >= 0 ? 'up' : 'down',
      raw: v,
      input: point.features[feature],
    })
    running += v
  }
  const forecast = running
  rows.push({
    feature: 'total',
    name: 'Total change',
    offset: Math.min(baseValue, forecast),
    value: Math.abs(forecast - baseValue),
    kind: 'total',
    raw: forecast - baseValue,
  })
  const fill = { up: COLORS.heat, down: COLORS.cool, total: COLORS.model }

  // Zoom to the interesting region (starting at 0 would squash the steps into
  // slivers), with room either side for the printed values.
  const ends = rows.flatMap((r) => [r.offset, r.offset + r.value]).concat([baseValue, forecast])
  const lo = Math.min(...ends)
  const hi = Math.max(...ends)
  const pad = (hi - lo) * 0.28 || 0.1
  const digits = hi - lo < 0.1 ? 3 : 2

  return (
    <ResponsiveContainer width="100%" height={330}>
      <BarChart data={rows} layout="vertical" margin={{ top: 30, right: 16, left: 8, bottom: 0 }} barCategoryGap={5}>
        <CartesianGrid stroke="var(--chart-grid)" horizontal={false} />
        <XAxis type="number" domain={[lo - pad, hi + pad]} tickFormatter={(v) => fmt.n(v, digits)}
          allowDataOverflow {...axisProps} />
        <YAxis type="category" dataKey="name" width={140} {...axisProps} />
        <Tooltip cursor={{ fill: 'var(--chart-cursor-fill)' }}
          content={({ active, payload }) => {
            if (!active || !payload?.length) return null
            const r = payload[0].payload
            const signed = `${r.raw >= 0 ? '+' : '−'}${fmt.n(Math.abs(r.raw), 3)} ${UNIT.mwT}`
            const rows2 = r.kind === 'total'
              ? [['Forecast − base value', signed, fill.total]]
              : [['Contribution', signed, fill[r.kind]], ['Input value', inputValue(r.feature, r.input)]]
            return <TooltipShell title={r.name} rows={rows2} />
          }} />
        <Bar dataKey="offset" stackId="w" fill="transparent" isAnimationActive={false} />
        <Bar dataKey="value" stackId="w" radius={4} animationDuration={600}>
          {rows.map((r) => <Cell key={r.name} fill={fill[r.kind]} />)}
          <LabelList dataKey="raw" content={<StepLabel rows={rows} digits={digits} />} />
        </Bar>
        <ReferenceLine x={baseValue} stroke="var(--color-ink-muted)" strokeDasharray="4 3"
          label={{ value: `Average hour ${fmt.n(baseValue, digits)}`, position: 'top', fill: 'var(--color-ink-muted)', fontSize: CHART_FONT }} />
        <ReferenceLine x={forecast} stroke={COLORS.model} strokeWidth={2}
          label={{ value: `This forecast ${fmt.n(forecast, digits)}`, position: 'top', fill: 'var(--color-ink)', fontSize: CHART_FONT }} />
      </BarChart>
    </ResponsiveContainer>
  )
}

/** Signed value printed at the end of each step, on the side it moves to. */
function StepLabel({ x, y, width, height, index, rows, digits }) {
  const r = rows.at(index)
  if (!r) return null
  const goesLeft = r.raw < 0
  return (
    <text x={goesLeft ? x - 6 : x + width + 6} y={y + height / 2} dy={5} textAnchor={goesLeft ? 'end' : 'start'}
      fill="var(--color-ink)" fontSize={CHART_FONT}>
      {`${r.raw >= 0 ? '+' : '−'}${fmt.n(Math.abs(r.raw), digits)}`}
    </text>
  )
}

/** A feature's input value in words, with units (temperature follows °C/°F). */
function inputValue(feature, v) {
  if (v == null) return 'not measured'
  switch (feature) {
    case 'supply_temp_c': return fmt.c(v)
    case 'compute_power_mw':
    case 'accessory_power_mw': return fmt.mwE(v)
    case 'total_flow_gpm': return `${fmt.n(v, 0)} gpm`
    case 'month': return new Date(2000, v - 1, 1).toLocaleString('en-US', { month: 'long' })
    case 'hour': return `${String(v).padStart(2, '0')}:00 facility time`
    case 'day_of_week': return ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].at(v) ?? String(v)
    default: return fmt.n(v, 2)
  }
}

/** Global importance: mean |SHAP| over the whole forecast horizon. */
export function ShapImportance({ importance }) {
  const data = importance.map((d) => ({ name: FEATURE_LABELS[d.feature] ?? d.feature, v: d.mean_abs_shap_mw }))
  return (
    <ResponsiveContainer width="100%" height={240}>
      <BarChart data={data} layout="vertical" margin={{ top: 4, right: 16, left: 8, bottom: 0 }} barCategoryGap={6}>
        <XAxis type="number" tickFormatter={(v) => fmt.n(v, 2)} {...axisProps} />
        <YAxis type="category" dataKey="name" width={140} {...axisProps} />
        <Tooltip cursor={{ fill: 'var(--chart-cursor-fill)' }}
          content={({ active, payload }) => active && payload?.length ? (
            <TooltipShell title={payload[0].payload.name}
              rows={[['Mean |SHAP|', `${fmt.n(payload[0].value, 3)} MWth`, COLORS.model]]} />
          ) : null} />
        <Bar dataKey="v" fill={COLORS.model} radius={[0, 4, 4, 0]} animationDuration={800} />
      </BarChart>
    </ResponsiveContainer>
  )
}
