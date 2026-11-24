import { PolarAngleAxis, PolarGrid, PolarRadiusAxis, Radar, RadarChart, ResponsiveContainer, Tooltip } from 'recharts'
import { TooltipShell } from './ui'
import { COLORS } from '../lib/chartTheme'

/** Five-axis readiness radar plus the overall letter grade in the centre. */
export default function ScorecardRadar({ axes, overall, grade }) {
  return (
    <div className="relative">
      <ResponsiveContainer width="100%" height={300}>
        {/* Side margins + a smaller radius leave room for the longest labels
            ("Data Quality", "Heat Volume") so they aren't clipped at the edges. */}
        <RadarChart data={axes} outerRadius="64%" margin={{ top: 8, right: 48, bottom: 8, left: 48 }}>
          <PolarGrid stroke="var(--chart-polar)" />
          <PolarAngleAxis dataKey="label" tick={{ fill: 'var(--color-ink-muted)', fontSize: 11 }} />
          <PolarRadiusAxis domain={[0, 100]} tick={false} axisLine={false} />
          <Tooltip
            content={({ active, payload }) =>
              active && payload?.length ? (
                <TooltipShell title={payload[0].payload.label}
                  rows={[['Score', `${payload[0].value} / 100`, COLORS.heat],
                    ['Weight', `${Math.round(payload[0].payload.weight * 100)}%`]]} />
              ) : null
            }
          />
          <Radar dataKey="score" stroke={COLORS.heat} strokeWidth={2} fill={COLORS.heat} fillOpacity={0.25}
            dot={{ r: 3, fill: COLORS.heat, stroke: 'var(--color-surface)', strokeWidth: 2 }}
            animationDuration={1200} />
        </RadarChart>
      </ResponsiveContainer>
      {/* pointer-events-none so the overlay never blocks the radar's hover */}
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
        <div className="text-3xl font-bold text-ink drop-shadow">{grade}</div>
        <div className="text-[11px] text-ink-muted tabular-nums">{overall} / 100</div>
      </div>
    </div>
  )
}
