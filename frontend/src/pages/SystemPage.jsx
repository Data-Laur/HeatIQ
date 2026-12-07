import { Building2, BrainCircuit, CircleDollarSign, Container, Factory, Fan, Gauge, Route, Server, ShowerHead, Waves } from 'lucide-react'
import { Card, MethodsLink } from '../components/ui'
import { useUnits } from '../context/UnitsContext'
import { fmt } from '../lib/format'

/**
 * System Overview: the whole thermal-recovery chain on one picture, with
 * HeatIQ shown where it sits, as the analytics layer, not in the pipe.
 *
 * Two kinds of flow, drawn differently on purpose:
 *   - HEAT (amber, solid): the physical path. Hot water leaves the data
 *     center, passes the heat exchanger, and travels the pipe network to the
 *     end uses. Heat never passes through software.
 *   - DATA (violet, dashed): telemetry flows into HeatIQ, and sizing and
 *     business decisions flow out to the people designing the plant.
 * Drawing both through HeatIQ would be simpler, and physically wrong.
 *
 * Pure React + inline SVG (no diagram library). The moving dashes are a CSS
 * animation (index.css, `.flow-line`), which the app's reduced-motion rule
 * switches off for people who've asked their OS for less motion.
 */

// --- Example system: a 10 MW data center -----------------------------------
// The inputs below are stated assumptions; the CO2 figure is COMPUTED from
// them (not typed), using the same method as the Sustainability page, so the
// example can't drift out of line with the rest of the app.
const EXAMPLE = {
  itMw: 10,
  wasteHeatMwTh: 8, // ~80% of IT power reaches the liquid loop (Frontier: ~78%)
  directHours: 6100, // 70% of 8,760 h at or above 30 °C (Frontier: 70.4%)
  hxEfficiency: 0.85,
  gasTPerMwhTh: 0.2, // gas heating displaced (EPA natural-gas factor, 90% boiler)
  pumpingShare: 0.02, // pumping electricity, share of heat moved
  gridLbPerMwhE: 571, // ISO New England 2023, generation + imports
}
const LB_TO_T = 0.000453592

function exampleRows(e) {
  const deliveredMw = e.wasteHeatMwTh * e.hxEfficiency
  const annualHeat = deliveredMw * e.directHours // MWhth per year
  const pumpingMwhE = e.wasteHeatMwTh * e.directHours * e.pumpingShare
  const co2 = annualHeat * e.gasTPerMwhTh - pumpingMwhE * e.gridLbPerMwhE * LB_TO_T
  return [
    ['Data center size', `${e.itMw} MW IT load`],
    ['Waste heat available', `~${e.wasteHeatMwTh} MWth`],
    ['Recoverable hours per year', `~${fmt.n(e.directHours, 0)} (${fmt.pct((100 * e.directHours) / 8760)} of the year, at or above ${fmt.c(30, 0)})`],
    ['Distribution distance', '0.5–2 km (0.3–1.2 mi), typical urban'],
    ['Heat exchanger efficiency', fmt.pct(100 * e.hxEfficiency)],
    ['Delivered heat at peak', `~${fmt.n(deliveredMw, 1)} MWth (${fmt.n(deliveredMw, 1)} MWhth every hour)`],
    ['Heat delivered per year', `~${fmt.n(Math.round(annualHeat / 100) * 100, 0)} MWhth`],
    ['Estimated CO₂ displaced per year', `~${fmt.n(Math.round(co2 / 100) * 100, 0)} metric tons`],
  ]
}

// --- Diagram geometry --------------------------------------------------------
const JUNCTION_X = 945 // where the distribution main splits to the end uses
const W = 1200
const H = 520
const box = {
  dc: { x: 20, y: 150, w: 240, h: 250 },
  iq: { x: 340, y: 24, w: 260, h: 230 },
  hx: { x: 680, y: 150, w: 240, h: 250 },
  use: [
    { x: 990, y: 40, w: 190, h: 120 },
    { x: 990, y: 205, w: 190, h: 120 },
    { x: 990, y: 370, w: 190, h: 120 },
  ],
}

export default function SystemPage() {
  useUnits() // labels with temperatures follow the °C/°F toggle
  const rows = exampleRows(EXAMPLE)

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">System overview</h1>
        <p className="text-sm text-ink-muted">
          The full chain from waste heat to end use, and where HeatIQ fits: it doesn’t move heat, it tells you how
          to recover it, what to build, and what it’s worth.
        </p>
      </div>

      <Card title="Thermal recovery system" subtitle="Heat flows left to right; data flows through HeatIQ">
        {/* Scrolls sideways on narrow screens rather than shrinking text below 14px. */}
        <div className="overflow-x-auto">
          <svg viewBox={`0 0 ${W} ${H}`} className="min-w-[900px]" role="img"
            aria-label="Thermal recovery system: data center, HeatIQ analytics, heat exchanger and distribution, and three end uses">
            <defs>
              <marker id="arrow-heat" viewBox="0 0 10 10" refX="8" refY="5" markerUnits="userSpaceOnUse" markerWidth="16" markerHeight="16" orient="auto">
                <path d="M0,0 L10,5 L0,10 z" fill="var(--color-heat)" />
              </marker>
              <marker id="arrow-data" viewBox="0 0 10 10" refX="8" refY="5" markerUnits="userSpaceOnUse" markerWidth="12" markerHeight="12" orient="auto">
                <path d="M0,0 L10,5 L0,10 z" fill="var(--color-model)" />
              </marker>
              <filter id="here-glow" x="-20%" y="-20%" width="140%" height="140%">
                <feGaussianBlur stdDeviation="8" />
              </filter>
            </defs>

            {/* ---- Flows (drawn first, so the boxes sit on top) ---- */}
            <g fill="none" strokeLinecap="round">
              {/* Heat: data center -> heat exchanger, under HeatIQ */}
              <path className="flow-line" d={`M ${box.dc.x + box.dc.w} 320 L ${box.hx.x - 6} 320`}
                stroke="var(--color-heat)" strokeWidth="5" markerEnd="url(#arrow-heat)" />
              {/* Heat: distribution -> each end use */}
              <path className="flow-line" d={`M ${box.hx.x + box.hx.w} 275 L ${JUNCTION_X} 275`}
                stroke="var(--color-heat)" strokeWidth="4" />
              {box.use.map((u) => (
                <path key={u.y} className="flow-line"
                  d={`M ${JUNCTION_X} 275 C ${JUNCTION_X + 25} 275, ${u.x - 30} ${u.y + u.h / 2}, ${u.x - 8} ${u.y + u.h / 2}`}
                  stroke="var(--color-heat)" strokeWidth="4" markerEnd="url(#arrow-heat)" />
              ))}
              {/* Data: telemetry into HeatIQ */}
              <path className="flow-line flow-line-data"
                d={`M ${box.dc.x + box.dc.w} 200 C 300 200, 300 140, ${box.iq.x - 6} 140`}
                stroke="var(--color-model)" strokeWidth="3" markerEnd="url(#arrow-data)" />
              {/* Data: decisions out to the plant design */}
              <path className="flow-line flow-line-data"
                d={`M ${box.iq.x + box.iq.w} 140 C 650 140, 650 200, ${box.hx.x - 6} 200`}
                stroke="var(--color-model)" strokeWidth="3" markerEnd="url(#arrow-data)" />
            </g>

            <circle cx={JUNCTION_X} cy="275" r="6" fill="var(--color-heat)" />

            {/* Flow labels: placed in the gaps between boxes, never under one */}
            <g fontSize="14" fill="var(--color-ink-muted)">
              <text x={(box.dc.x + box.dc.w + box.hx.x) / 2} y="350" textAnchor="middle">
                {`Waste heat in warm water (~${fmt.c(31, 0)})`}
              </text>
              <text x={box.iq.x - 14} y="118" textAnchor="end">Telemetry</text>
              <text x={box.iq.x + box.iq.w + 14} y="118">Sizing &amp;</text>
              <text x={box.iq.x + box.iq.w + 14} y="136">decisions</text>
            </g>

            {/* ---- Nodes ---- */}
            <Node b={box.dc} title="Data center" subtitle="Heat source" accent="var(--color-heat)"
              items={[[Server, 'Servers'], [Fan, 'Cooling towers'], [Waves, 'Cooling loop']]} />

            {/* HeatIQ: highlighted as "you are here" */}
            <rect x={box.iq.x} y={box.iq.y} width={box.iq.w} height={box.iq.h} rx="18"
              fill="var(--color-model)" opacity="0.35" filter="url(#here-glow)" />
            <Node b={box.iq} title="HeatIQ platform" subtitle="Analytics layer" accent="var(--color-model)" highlight
              items={[[Gauge, 'Readiness scorecard'], [BrainCircuit, 'ML forecast + SHAP'], [CircleDollarSign, 'Business case']]} />
            <g transform={`translate(${box.iq.x + box.iq.w / 2}, ${box.iq.y + box.iq.h + 22})`}>
              <rect x="-62" y="-15" width="124" height="28" rx="14" fill="var(--color-model)" />
              <text y="5" textAnchor="middle" fontSize="14" fontWeight="600" fill="white">You are here</text>
            </g>

            <Node b={box.hx} title="Heat exchanger" subtitle="& distribution" accent="var(--color-heat)"
              items={[[Container, 'Heat exchanger'], [Route, 'Pipe network'], [Gauge, 'Pumping station']]} />

            <EndUse b={box.use[0]} Icon={Building2} title="District heating" detail="Residential buildings" />
            <EndUse b={box.use[1]} Icon={Factory} title="Industrial" detail="Process heat" />
            <EndUse b={box.use[2]} Icon={ShowerHead} title="Domestic hot water" detail="Showers, kitchens" />
          </svg>
        </div>
        <div className="mt-3 flex flex-wrap gap-5 text-xs text-ink-muted">
          <span className="flex items-center gap-2"><span className="h-1 w-6 rounded-full bg-heat" />Heat (physical flow)</span>
          <span className="flex items-center gap-2"><span className="h-0.5 w-6 border-t-2 border-dashed border-model" />Data and decisions</span>
        </div>
      </Card>

      <Card title="Example system: a 10 MW data center" subtitle="Illustrative numbers for a typical urban site">
        <table className="w-full text-sm">
          <tbody>
            {rows.map(([label, value]) => (
              <tr key={label} className="border-t border-ink/5 first:border-t-0">
                <td className="py-2 pr-6 text-ink-muted">{label}</td>
                <td className="py-2 text-right font-medium tabular-nums text-ink">{value}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-4 text-xs text-ink-muted">
          Example values based on Frontier HPC facility analysis. Actual results depend on site-specific thermal data.
        </p>
        <p className="mt-1 text-xs text-ink-muted">
          CO₂ method: delivered heat replaces gas heating at {EXAMPLE.gasTPerMwhTh} metric tons per MWhth (EPA natural-gas
          factor, 90% efficient boiler), minus pumping electricity at New England’s 2023 grid rate of {EXAMPLE.gridLbPerMwhE} lb
          CO₂/MWhe (ISO New England air emissions report, generation plus imports). The same method as the Sustainability page.
          {' '}<MethodsLink section="emissions" />
        </p>
      </Card>
    </div>
  )
}

/** A system component: rounded glass box, title, and three icon rows. */
function Node({ b, title, subtitle, items, accent, highlight = false }) {
  return (
    <g>
      <rect x={b.x} y={b.y} width={b.w} height={b.h} rx="18" fill="var(--color-surface)" />
      <rect x={b.x} y={b.y} width={b.w} height={b.h} rx="18" fill="var(--glass-bg)"
        stroke={highlight ? accent : 'var(--glass-border)'} strokeWidth={highlight ? 2.5 : 1} />
      <rect x={b.x} y={b.y + 18} width="4" height="40" rx="2" fill={accent} />
      <text x={b.x + 20} y={b.y + 36} fontSize="17" fontWeight="600" fill="var(--color-ink)">{title}</text>
      <text x={b.x + 20} y={b.y + 56} fontSize="14" fill="var(--color-ink-muted)">{subtitle}</text>
      {items.map(([Icon, label], i) => (
        <g key={label} transform={`translate(${b.x + 20}, ${b.y + 84 + i * 48})`}>
          <rect width="32" height="32" rx="8" fill={accent} fillOpacity="0.14" />
          <Icon x="6" y="6" width="20" height="20" color={accent} strokeWidth={2} />
          <text x="44" y="21" fontSize="14" fill="var(--color-ink)">{label}</text>
        </g>
      ))}
    </g>
  )
}

/** One end-use branch. */
function EndUse({ b, Icon, title, detail }) {
  return (
    <g>
      <rect x={b.x} y={b.y} width={b.w} height={b.h} rx="16" fill="var(--color-surface)" />
      <rect x={b.x} y={b.y} width={b.w} height={b.h} rx="16" fill="var(--glass-bg)" stroke="var(--glass-border)" />
      <rect x={b.x + 16} y={b.y + 18} width="32" height="32" rx="8" fill="var(--color-heat)" fillOpacity="0.14" />
      <Icon x={b.x + 22} y={b.y + 24} width="20" height="20" color="var(--color-heat)" strokeWidth={2} />
      <text x={b.x + 16} y={b.y + 78} fontSize="16" fontWeight="600" fill="var(--color-ink)">{title}</text>
      <text x={b.x + 16} y={b.y + 100} fontSize="14" fill="var(--color-ink-muted)">{detail}</text>
    </g>
  )
}
