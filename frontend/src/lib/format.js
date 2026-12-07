// Number formatting lives in one place so the UI and the PDF agree.
// Intl.NumberFormat handles thousands separators and compact notation
// ("1.2M") correctly for every locale -- never hand-roll this.

// --- Units -----------------------------------------------------------------
// Temperatures are stored in °C everywhere; only display converts. The unit
// is module state (set by UnitsContext) so every fmt.c call agrees.
let tempUnit = 'C'
export const setTempUnit = (u) => {
  tempUnit = u === 'F' ? 'F' : 'C'
}
export const getTempUnit = () => tempUnit
/** °C value -> the display unit's number (for chart axes and data). */
export const toTempUnit = (c) => (c == null ? c : tempUnit === 'F' ? (c * 9) / 5 + 32 : c)

// Energy units: heat and electricity are different products with different
// prices and carbon, so they're labelled apart, as engineers do:
//   MWhth = megawatt-hours of heat (thermal)   MWhe = of electricity
// Plain letters (not subscripts) so they render in every font and in the PDF.
export const UNIT = { mwT: 'MWth', mwhT: 'MWhth', mwE: 'MWe', mwhE: 'MWhe' }

const compactUSD = new Intl.NumberFormat('en-US', {
  style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 1,
})
const num = (d) => new Intl.NumberFormat('en-US', { maximumFractionDigits: d })

export const fmt = {
  usd: (v) => (v == null ? '--' : compactUSD.format(v)),
  mw: (v, d = 2) => (v == null ? '--' : `${num(d).format(v)} ${UNIT.mwT}`), // heat
  mwE: (v, d = 2) => (v == null ? '--' : `${num(d).format(v)} ${UNIT.mwE}`),
  mwh: (v) => (v == null ? '--' : `${num(0).format(v)} ${UNIT.mwhT}`), // heat
  mwhE: (v) => (v == null ? '--' : `${num(0).format(v)} ${UNIT.mwhE}`),
  usdPerMwhT: (v) => (v == null ? '--' : `$${num(2).format(v)}/${UNIT.mwhT}`),
  c: (v, d = 1) => (v == null ? '--' : `${num(d).format(toTempUnit(v))} °${tempUnit}`),
  // A temperature DIFFERENCE (e.g. "+5 °C" hotter): scales by 9/5 for °F but
  // has no +32 offset. Mixing these up is a classic unit bug.
  dc: (v, d = 1) => (v == null ? '--' : `${num(d).format(tempUnit === 'F' ? (v * 9) / 5 : v)} °${tempUnit}`),
  pct: (v, d = 0) => (v == null ? '--' : `${num(d).format(v)}%`),
  years: (v) => (v == null ? 'never' : `${num(1).format(v)} yr`),
  // 'metric tons' spelled out: in the US a bare 't' or 'tonne' gets misread.
  t: (v) => (v == null ? '--' : `${num(0).format(v)} metric tons CO₂`),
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
