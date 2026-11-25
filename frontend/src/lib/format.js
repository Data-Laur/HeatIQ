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
  // --- Date/time, always with an explicit timezone --------------------------
  // The API sends timestamps in UTC. Every date shown in the app is shown
  // twice: in the facility's timezone and in UTC (see components/TimePair).
  // Intl.DateTimeFormat applies each zone's daylight-saving rules for us;
  // never add/subtract hour offsets by hand.
  date: (iso, tz = 'UTC', opts = {}) =>
    new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: tz, ...opts }),
  datetime: (iso, tz = 'UTC', { zoneName = false } = {}) =>
    new Date(iso).toLocaleString('en-US', {
      year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
      timeZone: tz, ...(zoneName && { timeZoneName: 'short' }),
    }),
  // Short label for chart axes: "Jul 4" or "Jul 4 09:00".
  tick: (iso, tz = 'UTC', withHour = false) =>
    new Date(iso).toLocaleString('en-US', {
      month: 'short', day: 'numeric', timeZone: tz, hour12: false,
      ...(withHour && { hour: '2-digit', minute: '2-digit' }),
    }),
  // Date range, always with years: the facility-time and UTC columns can
  // fall in different years (Dec 31 evening in New York is Jan 1 in UTC).
  range: (a, b, tz = 'UTC') =>
    `${fmt.date(a, tz, { year: 'numeric' })} – ${fmt.date(b, tz, { year: 'numeric' })}`,
}

// Human labels for model features (used by SHAP charts and the PDF).
export const FEATURE_LABELS = {
  compute_power_mw: 'Compute power',
  accessory_power_mw: 'Accessory power',
  supply_temp_c: 'Heat-source temp',
  total_flow_gpm: 'Loop flow',
  month: 'Month',
  hour: 'Hour of day',
  day_of_week: 'Day of week',
}
