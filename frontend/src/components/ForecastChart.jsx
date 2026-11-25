import { useMemo } from 'react'
import { Area, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { TooltipShell } from './ui'
import { COLORS, axisProps, gridProps } from '../lib/chartTheme'
import { fmt } from '../lib/format'
import TimePair, { DualTimeTick } from './TimePair'

/**
 * Recent actuals flowing into the forecast, with the uncertainty band.
 *
 * Recharts draws a "range area" when dataKey returns [low, high]; that's the
 * band. Clicking a forecast hour selects it for the SHAP waterfall.
 */
export default function ForecastChart({ history, points, selected, onSelect, tz = 'UTC' }) {
  const data = useMemo(() => {
    const h = history.map((p) => ({ t: p.t, actual: p.actual_mw }))
    const f = points.map((p, i) => ({ t: p.t, predicted: p.predicted_mw, band: [p.lower_mw, p.upper_mw], idx: i }))
    // Repeat the last actual as the first forecast value so the two lines join
    // visually instead of leaving a gap at "now".
    if (h.length && f.length) h[h.length - 1].predicted = h[h.length - 1].actual
    return [...h, ...f]
  }, [history, points])
  const now = history.at(-1)?.t

  return (
    <ResponsiveContainer width="100%" height={320}>
      <ComposedChart data={data} margin={{ top: 10, right: 12, left: -8, bottom: 0 }}
        onClick={(e) => {
          const idx = e?.activePayload?.[0]?.payload?.idx ?? data[e?.activeTooltipIndex]?.idx
          if (idx != null) onSelect(idx)
        }}>
        <CartesianGrid {...gridProps} />
        <XAxis dataKey="t" {...axisProps} tick={<DualTimeTick tz={tz} withHour />} height={48} minTickGap={72} />
        <YAxis width={44} tickFormatter={(v) => fmt.n(v, 1)} domain={['auto', 'auto']} {...axisProps} />
        <Tooltip cursor={{ stroke: 'var(--chart-cursor)' }}
          content={({ active, payload }) => {
            if (!active || !payload?.length) return null
            const p = payload[0].payload
            const rows = []
            if (p.actual != null) rows.push(['Actual', fmt.mw(p.actual), COLORS.cool])
            if (p.idx != null) {
              rows.push(['Forecast', fmt.mw(p.predicted), COLORS.model])
              rows.push(['~95% band', `${fmt.n(p.band[0])}–${fmt.n(p.band[1])}`])
            }
            return <TooltipShell title={<TimePair iso={p.t} tz={tz} compact />} rows={rows} />
          }} />
        {now && <ReferenceLine x={now} stroke="var(--chart-ref)" strokeDasharray="3 3"
          label={{ value: 'now', fill: 'var(--color-ink-muted)', fontSize: 14, position: 'insideTopRight' }} />}
        {selected != null && points[selected] && (
          <ReferenceLine x={points[selected].t} stroke={COLORS.model} strokeOpacity={0.6} />
        )}
        <Area dataKey="band" stroke="none" fill={COLORS.model} fillOpacity={0.15} isAnimationActive={false} />
        <Line dataKey="actual" stroke={COLORS.cool} strokeWidth={2} dot={false} isAnimationActive={false} />
        <Line dataKey="predicted" stroke={COLORS.model} strokeWidth={2} dot={false}
          activeDot={{ r: 5, stroke: 'var(--color-surface)', strokeWidth: 2, cursor: 'pointer' }} animationDuration={1200} />
      </ComposedChart>
    </ResponsiveContainer>
  )
}
