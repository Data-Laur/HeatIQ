import { fmt } from '../lib/format'

/**
 * One instant (or a range), shown side by side as "Facility Time" and "UTC".
 *
 * Why both? Operators think in local time ("the load drops at 6 pm"), but
 * engineers comparing sites, or matching against logs, need UTC. Showing
 * both everywhere removes a whole class of "which timezone is this?"
 * questions, and the facility column carries the zone abbreviation (EST vs
 * EDT) so daylight-saving shifts are visible.
 *
 *   <TimePair iso={t} tz="US/Eastern" />           -> one timestamp
 *   <TimePair iso={start} end={end} tz=... range /> -> a date range
 *   compact: smaller, for chart tooltips
 */
export default function TimePair({ iso, end, tz = 'UTC', range = false, compact = false }) {
  const facility = range ? fmt.range(iso, end, tz) : fmt.datetime(iso, tz, { zoneName: true })
  const utc = range ? fmt.range(iso, end, 'UTC') : fmt.datetime(iso, 'UTC')
  const label = compact ? 'text-[10px]' : 'text-[11px]'
  const value = compact ? 'text-xs' : 'text-sm'
  return (
    <div className={`grid grid-cols-2 ${compact ? 'gap-3' : 'gap-6'}`}>
      <div>
        <div className={`${label} font-medium uppercase tracking-wider text-ink-muted`}>Facility Time · {tz}</div>
        <div className={`${value} tabular-nums text-ink`}>{facility}</div>
      </div>
      <div>
        <div className={`${label} font-medium uppercase tracking-wider text-ink-muted`}>UTC</div>
        <div className={`${value} tabular-nums text-ink`}>{utc}</div>
      </div>
    </div>
  )
}

/**
 * Recharts x-axis tick with two lines: facility time on top, UTC below.
 * Recharts calls this with SVG coordinates (x, y) and the tick's value.
 */
export function DualTimeTick({ x, y, payload, tz = 'UTC', withHour = false }) {
  return (
    <g transform={`translate(${x},${y})`}>
      <text dy={12} textAnchor="middle" fill="var(--color-ink-muted)" fontSize={11}>
        {fmt.tick(payload.value, tz, withHour)}
      </text>
      <text dy={25} textAnchor="middle" fill="var(--color-ink-faint)" fontSize={10}>
        {fmt.tick(payload.value, 'UTC', withHour)} UTC
      </text>
    </g>
  )
}

/** Caption explaining the two-line axis ticks. */
export function AxisTimeNote({ tz }) {
  return (
    <span className="text-ink-muted">
      Axis: facility time ({tz}) above, UTC below
    </span>
  )
}
