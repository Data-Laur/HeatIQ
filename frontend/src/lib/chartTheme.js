// Shared chart styling. Kept out of component files because React Fast
// Refresh (hot reload) only works for files that export components only.

// Validated with a colour-vision-deficiency checker against the dark surface
// (#0b1020): all pairs stay distinguishable under deutan/protan/tritan.
export const COLORS = { heat: '#d97706', cool: '#0ea5b7', model: '#8b6cf0', ink: '#e6e9f2', muted: '#94a0b8' }

// Recessive axes and grid: the data should be the loudest thing on the chart.
export const axisProps = {
  stroke: 'rgb(148 160 184 / 0.5)',
  tick: { fill: '#94a0b8', fontSize: 11 },
  tickLine: false,
  axisLine: false,
}
export const gridProps = { stroke: 'rgb(255 255 255 / 0.06)', vertical: false }
