import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { TooltipShell } from './ui'
import { COLORS, axisProps, gridProps } from '../lib/chartTheme'
import { fmt } from '../lib/format'

/** Recovered-heat potential over time (single series, single axis). */
export default function HeatChart({ data }) {
  return (
    <ResponsiveContainer width="100%" height={160}>
      <AreaChart data={data} margin={{ top: 6, right: 12, left: -8, bottom: 0 }}>
        <defs>
          <linearGradient id="heatFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset={0} stopColor={COLORS.heat} stopOpacity={0.35} />
            <stop offset={1} stopColor={COLORS.heat} stopOpacity={0} />
          </linearGradient>
        </defs>
        <CartesianGrid {...gridProps} />
        <XAxis dataKey="t" tickFormatter={fmt.date} minTickGap={48} {...axisProps} />
        <YAxis width={44} tickFormatter={(v) => fmt.n(v, 1)} {...axisProps} />
        <Tooltip
          cursor={{ stroke: 'rgb(255 255 255 / 0.25)' }}
          content={({ active, payload }) =>
            active && payload?.length ? (
              <TooltipShell title={fmt.datetime(payload[0].payload.t)}
                rows={[['Waste heat', fmt.mw(payload[0].value), COLORS.heat]]} />
            ) : null
          }
        />
        <Area type="monotone" dataKey="total_waste_heat_mw" stroke={COLORS.heat} strokeWidth={2}
          fill="url(#heatFill)" dot={false} animationDuration={1800} />
      </AreaChart>
    </ResponsiveContainer>
  )
}
