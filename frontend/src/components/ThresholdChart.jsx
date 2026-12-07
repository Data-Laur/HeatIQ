import { useMemo, useState } from 'react'
import { Area, AreaChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { RotateCcw } from 'lucide-react'
import { TooltipShell } from './ui'
import { COLORS, axisProps, gridProps } from '../lib/chartTheme'
import { fmt, toTempUnit } from '../lib/format'
import { useUnits } from '../context/UnitsContext'
import TimePair, { AxisTimeNote, DualTimeTick } from './TimePair'

/**
 * Heat-source temperature over time, split visually at the 30 °C threshold.
 *
 * The color split is one SVG <linearGradient> with a HARD stop exactly at the
 * threshold's vertical position: amber above, cyan below. We compute that
 * position as a fraction of the y-axis domain, so the switch happens exactly
 * at the dashed line, not "roughly near it".
 *
 * Units: the data arrives in °C. When the user picks °F we convert the
 * plotted values AND the threshold together, so the line, the colour split
 * and the axis all stay consistent. (Converting only the labels would put
 * the threshold line in the wrong place.)
 *
 * Only ONE y-axis (temperature). Waste heat gets its own chart below.
 * Dual-axis charts invite false correlations, because the two scales are
 * arbitrary.
 */
export default function ThresholdChart({ data, threshold, tz = 'UTC' }) {
  // Bumping `runKey` remounts the chart, which replays the draw-in animation.
  const [runKey, setRunKey] = useState(0)
  const { tempUnit } = useUnits()

  // Plotted values in the display unit; the raw °C stays on each row for
  // the tooltip (fmt.c converts it itself).
  const shown = useMemo(
    () => data.map((d) => ({ ...d, temp: toTempUnit(d.supply_temp_c) })),
    // tempUnit is read inside toTempUnit, so it must re-run when it changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, tempUnit],
  )
  const thr = toTempUnit(threshold)

  const { domain, offset } = useMemo(() => {
    const temps = shown.map((d) => d.temp).filter((v) => v != null)
    const lo = Math.floor(Math.min(...temps, thr) - 1)
    const hi = Math.ceil(Math.max(...temps, thr) + 1)
    // SVG gradients run top (0) -> bottom (1); the top of the chart is `hi`.
    return { domain: [lo, hi], offset: (hi - thr) / (hi - lo) }
  }, [shown, thr])

  return (
    <div>
      <ResponsiveContainer width="100%" height={300} key={runKey}>
        <AreaChart data={shown} margin={{ top: 10, right: 12, left: -8, bottom: 0 }}>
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
          <YAxis domain={domain} tickFormatter={(v) => `${v}°`} width={48} {...axisProps} />
          <Tooltip
            cursor={{ stroke: 'var(--chart-cursor)' }}
            content={({ active, payload }) => {
              if (!active || !payload?.length) return null
              const c = payload[0].payload.supply_temp_c
              const diff = c - threshold
              return (
                <TooltipShell
                  title={<TimePair iso={payload[0].payload.t} tz={tz} compact />}
                  rows={[
                    ['Heat-source temp', fmt.c(c), c >= threshold ? COLORS.heat : COLORS.cool],
                    // A difference: fmt.dc scales for °F without the +32 offset.
                    ['vs threshold', `${diff >= 0 ? '+' : '−'}${fmt.dc(Math.abs(diff))}`],
                  ]}
                />
              )
            }}
          />
          <Area
            type="monotone"
            dataKey="temp"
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
            y={thr}
            stroke={COLORS.ink}
            strokeDasharray="6 4"
            strokeOpacity={0.7}
            // No in-chart label: text drawn over a dense line is hard to read.
            // The dashed line is explained in the legend below instead.
          />
        </AreaChart>
      </ResponsiveContainer>
      <div className="mt-2 flex flex-wrap items-center gap-4 text-xs text-ink-muted">
        <span className="flex items-center gap-1.5">
          <svg width="20" height="8" aria-hidden="true">
            <line x1="0" y1="4" x2="20" y2="4" stroke="currentColor" strokeWidth="2" strokeDasharray="6 4" />
          </svg>
          {fmt.c(threshold, 0)} direct-reuse threshold
        </span>
        <span className="flex items-center gap-1.5"><span className="h-2 w-4 rounded-sm bg-heat" />At or above {fmt.c(threshold, 0)}: direct reuse</span>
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
