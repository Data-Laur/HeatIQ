import { Bar, BarChart, CartesianGrid, Cell, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { TooltipShell } from './ui'
import { COLORS, axisProps } from '../lib/chartTheme'
import { FEATURE_LABELS, fmt } from '../lib/format'

/**
 * SHAP waterfall for ONE forecast hour.
 *
 * SHAP values are additive: prediction = base value + Σ contributions. A
 * waterfall shows that sum step by step. Each bar starts where the previous
 * one ended. Recharts has no waterfall type, so we fake it with a stacked bar
 * whose first segment is invisible ("offset") and lifts the visible segment
 * to the running total.
 *
 * Color is diverging: amber pushes waste heat UP, cyan pushes it DOWN. The
 * sign is also printed in the tooltip, so meaning never relies on color alone.
 */
export function ShapWaterfall({ point, baseValue }) {
  const entries = Object.entries(point.shap).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
  let running = baseValue
  const rows = [{ name: 'Base value', offset: 0, value: baseValue, kind: 'total', raw: baseValue }]
  for (const [feature, v] of entries) {
    rows.push({
      name: FEATURE_LABELS[feature] ?? feature,
      offset: Math.min(running, running + v),
      value: Math.abs(v),
      kind: v >= 0 ? 'up' : 'down',
      raw: v,
      input: point.features[feature],
    })
    running += v
  }
  rows.push({ name: 'Prediction', offset: 0, value: running, kind: 'total', raw: running })
  const fill = { up: COLORS.heat, down: COLORS.cool, total: COLORS.model }

  // Zoom the axis to the interesting region: starting at 0 would squash small
  // contributions into invisible slivers next to a large base value.
  const lo = Math.min(...rows.filter((r) => r.kind !== 'total').map((r) => r.offset), running, baseValue)
  const hi = Math.max(...rows.map((r) => r.offset + r.value))
  const pad = (hi - lo) * 0.15 || 0.1

  return (
    <ResponsiveContainer width="100%" height={300}>
      <BarChart data={rows} layout="vertical" margin={{ top: 4, right: 16, left: 8, bottom: 0 }} barCategoryGap={4}>
        <CartesianGrid stroke="rgb(255 255 255 / 0.06)" horizontal={false} />
        <XAxis type="number" domain={[Math.max(0, lo - pad), hi + pad]}
          // Narrow ranges need more decimals, or ticks read "0.86, 0.86, 0.88".
          tickFormatter={(v) => fmt.n(v, hi - lo < 0.1 ? 3 : 2)}
          allowDataOverflow {...axisProps} />
        <YAxis type="category" dataKey="name" width={110} {...axisProps} />
        <Tooltip cursor={{ fill: 'rgb(255 255 255 / 0.04)' }}
          content={({ active, payload }) => {
            if (!active || !payload?.length) return null
            const r = payload[0].payload
            const rows2 = r.kind === 'total'
              ? [['Value', fmt.mw(r.raw, 3), fill.total]]
              : [['Contribution', `${r.raw >= 0 ? '+' : '−'}${fmt.n(Math.abs(r.raw), 3)} MW`, fill[r.kind]],
                 ['Input value', fmt.n(r.input, 2)]]
            return <TooltipShell title={r.name} rows={rows2} />
          }} />
        <Bar dataKey="offset" stackId="w" fill="transparent" isAnimationActive={false} />
        <Bar dataKey="value" stackId="w" radius={4} animationDuration={600}>
          {rows.map((r) => <Cell key={r.name} fill={fill[r.kind]} />)}
        </Bar>
        <ReferenceLine x={baseValue} stroke="rgb(255 255 255 / 0.25)" strokeDasharray="3 3" />
      </BarChart>
    </ResponsiveContainer>
  )
}

/** Global importance: mean |SHAP| over the whole forecast horizon. */
export function ShapImportance({ importance }) {
  const data = importance.map((d) => ({ name: FEATURE_LABELS[d.feature] ?? d.feature, v: d.mean_abs_shap_mw }))
  return (
    <ResponsiveContainer width="100%" height={240}>
      <BarChart data={data} layout="vertical" margin={{ top: 4, right: 16, left: 8, bottom: 0 }} barCategoryGap={6}>
        <XAxis type="number" tickFormatter={(v) => fmt.n(v, 2)} {...axisProps} />
        <YAxis type="category" dataKey="name" width={110} {...axisProps} />
        <Tooltip cursor={{ fill: 'rgb(255 255 255 / 0.04)' }}
          content={({ active, payload }) => active && payload?.length ? (
            <TooltipShell title={payload[0].payload.name}
              rows={[['Mean |SHAP|', `${fmt.n(payload[0].value, 3)} MW`, COLORS.model]]} />
          ) : null} />
        <Bar dataKey="v" fill={COLORS.model} radius={[0, 4, 4, 0]} animationDuration={800} />
      </BarChart>
    </ResponsiveContainer>
  )
}
