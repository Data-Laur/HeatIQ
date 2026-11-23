// Number formatting lives in one place so the UI and the PDF agree.
// Intl.NumberFormat handles thousands separators and compact notation
// ("1.2M") correctly for every locale -- never hand-roll this.

const compactUSD = new Intl.NumberFormat('en-US', {
  style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 1,
})
const num = (d) => new Intl.NumberFormat('en-US', { maximumFractionDigits: d })

export const fmt = {
  usd: (v) => (v == null ? '--' : compactUSD.format(v)),
  mw: (v, d = 2) => (v == null ? '--' : `${num(d).format(v)} MW`),
  mwh: (v) => (v == null ? '--' : `${num(0).format(v)} MWh`),
  c: (v) => (v == null ? '--' : `${num(1).format(v)} °C`),
  pct: (v, d = 0) => (v == null ? '--' : `${num(d).format(v)}%`),
  years: (v) => (v == null ? 'never' : `${num(1).format(v)} yr`),
  t: (v) => (v == null ? '--' : `${num(0).format(v)} tCO₂`),
  n: (v, d = 2) => (v == null ? '--' : num(d).format(v)),
  date: (iso) =>
    new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }),
  // Date range; adds years when the range crosses a year boundary, since
  // "Feb 3–Jul 3" is ambiguous for multi-year data.
  range: (a, b) => {
    const multi = new Date(a).getUTCFullYear() !== new Date(b).getUTCFullYear()
    const o = { month: 'short', day: 'numeric', timeZone: 'UTC', ...(multi && { year: 'numeric' }) }
    return `${new Date(a).toLocaleDateString('en-US', o)} – ${new Date(b).toLocaleDateString('en-US', o)}`
  },
  datetime: (iso) =>
    new Date(iso).toLocaleString('en-US', {
      month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC', hour12: false,
    }) + ' UTC',
}

// Human labels for model features (used by SHAP charts and the PDF).
export const FEATURE_LABELS = {
  compute_power_mw: 'Compute power',
  accessory_power_mw: 'Accessory power',
  supply_temp_c: 'Supply temp',
  total_flow_gpm: 'Loop flow',
  month: 'Month',
  hour: 'Hour of day',
  day_of_week: 'Day of week',
}
