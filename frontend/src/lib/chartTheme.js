// Shared chart styling. Kept out of component files because React Fast
// Refresh (hot reload) only works for files that export components only.

// Colors are CSS variables, not hex: the light/dark theme swaps their values
// (see index.css) and SVG fill/stroke attributes resolve var() at render time.
// Each theme's palette was validated with a colour-vision-deficiency checker
// against its own surface (#0b1020 dark, #f6f7fb light).
export const COLORS = { heat: 'var(--color-heat)', cool: 'var(--color-cool)', model: 'var(--color-model)', ink: 'var(--color-ink)', muted: 'var(--color-ink-muted)' }

// Chart text size: 14px, the app-wide minimum (see index.css type scale).
export const CHART_FONT = 14

// Recessive axes and grid: the data should be the loudest thing on the chart.
export const axisProps = {
  stroke: 'var(--chart-axis)',
  tick: { fill: 'var(--color-ink-muted)', fontSize: CHART_FONT },
  tickLine: false,
  axisLine: false,
}
export const gridProps = { stroke: 'var(--chart-grid)', vertical: false }
