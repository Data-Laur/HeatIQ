import { useMemo, useState } from 'react'
import { Area, AreaChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { RotateCcw } from 'lucide-react'
import { TooltipShell } from './ui'
import { COLORS, axisProps, gridProps } from '../lib/chartTheme'
import { fmt } from '../lib/format'
import TimePair, { AxisTimeNote, DualTimeTick } from './TimePair'

/**
 * Heat-source temperature over time, split visually at the 30 °C threshold.
 *
 * The color split is one SVG <linearGradient> with a HARD stop exactly at the
 * threshold's vertical position: amber above, cyan below. We compute that
 * position as a fraction of the y-axis domain, so the switch happens exactly
 * at the dashed line, not "roughly near it".
 *
 * Only ONE y-axis (°C). Waste heat (MW) gets its own chart below. Dual-axis
 * charts invite false correlations, because the two scales are arbitrary.
 */
export default function ThresholdChart({ data, threshold, tz = 'UTC' }) {
  // Bumping `runKey` remounts the chart, which replays the draw-in animation.
  const [runKey, setRunKey] = useState(0)

  const { domain, offset } = useMemo(() => {
    const temps = data.map((d) => d.supply_temp_c).filter((v) => v != null)
    const lo = Math.floor(Math.min(...temps, threshold) - 1)
    const hi = Math.ceil(Math.max(...temps, threshold) + 1)
    // SVG gradients run top (0) -> bottom (1); the top of the chart is `hi`.
    return { domain: [lo, hi], offset: (hi - threshold) / (hi - lo) }
  }, [data, threshold])

  return (
    <div>
      <ResponsiveContainer width="100%" height={300} key={runKey}>
        <AreaChart data={data} margin={{ top: 10, right: 12, left: -8, bottom: 0 }}>
          <defs>
            <linearGradient id="tempStroke" x1="0" y1="0" x2="0" y2="1">
              <stop offset={offset} stopColor={COLORS.heat} />
              <stop offset={offset} stopColor={COLORS.cool} />
            </linearGradient>
            <linearGradient id="tempFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset={0} stopColor={COLORS.heat} stopOpacity={0.45} />
              <stop offset={offset} stopColor={COLORS.heat} stopOpacity={0.12} />
              <stop offset={offset} stopColor={COLORS.cool} stopOpacity={0.18} />
              <stop offset={1} stopColor={COLORS.cool} stopOpacity={0.02} />
            </linearGradient>
          </defs>
          <CartesianGrid {...gridProps} />
          {/* axisProps first: its default `tick` would otherwise override ours */}
          <XAxis dataKey="t" {...axisProps} tick={<DualTimeTick tz={tz} />} height={48} minTickGap={56} />
          <YAxis domain={domain} tickFormatter={(v) => `${v}°`} width={44} {...axisProps} />
          <Tooltip
            cursor={{ stroke: 'var(--chart-cursor)' }}
            content={({ active, payload }) =>
              active && payload?.length ? (
                <TooltipShell
                  title={<TimePair iso={payload[0].payload.t} tz={tz} compact />}
                  rows={[
                    ['Heat-source temp', fmt.c(payload[0].payload.supply_temp_c),
                      payload[0].payload.supply_temp_c >= threshold ? COLORS.heat : COLORS.cool],
                    ['vs threshold', `${payload[0].payload.supply_temp_c >= threshold ? '+' : ''}${fmt.n(payload[0].payload.supply_temp_c - threshold, 1)} °C`],
                  ]}
                />
              ) : null
            }
          />
          <Area
            type="monotone"
            dataKey="supply_temp_c"
            stroke="url(#tempStroke)"
            strokeWidth={2}
            fill="url(#tempFill)"
            baseValue={domain[0]}
            dot={false}
            activeDot={{ r: 4, strokeWidth: 2, stroke: 'var(--color-surface)' }}
            isAnimationActive
            animationDuration={1800}
            animationEasing="ease-out"
          />
          <ReferenceLine
            y={threshold}
            stroke={COLORS.ink}
            strokeDasharray="6 4"
            strokeOpacity={0.7}
            label={{ value: `${threshold} °C direct-reuse threshold`, position: 'insideTopLeft', fill: COLORS.ink, fontSize: 14 }}
          />
        </AreaChart>
      </ResponsiveContainer>
      <div className="mt-2 flex flex-wrap items-center gap-4 text-xs text-ink-muted">
        <span className="flex items-center gap-1.5"><span className="h-2 w-4 rounded-sm bg-heat" />At or above {threshold} °C: direct reuse</span>
        <span className="flex items-center gap-1.5"><span className="h-2 w-4 rounded-sm bg-cool" />Below: needs heat-pump lift</span>
        <AxisTimeNote tz={tz} />
        <button
          onClick={() => setRunKey((k) => k + 1)}
          className="ml-auto flex items-center gap-1 rounded-lg px-2 py-1 hover:bg-ink/5 hover:text-ink"
          aria-label="Replay animation"
        >
          <RotateCcw className="h-3.5 w-3.5" /> Replay
        </button>
      </div>
    </div>
  )
}
