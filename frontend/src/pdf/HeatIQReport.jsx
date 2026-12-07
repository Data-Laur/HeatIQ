// The PDF report, built with @react-pdf/renderer.
//
// react-pdf uses React components, but they render to PDF primitives (View,
// Text, Svg), NOT to HTML. Tailwind classes and Recharts don't work here.
// Layout uses StyleSheet objects with a flexbox subset, and "charts" are
// drawn as simple Views. That's a deliberate tradeoff: a crisp, vector,
// selectable-text PDF instead of a blurry screenshot of the dashboard.
//
// This module is only imported via dynamic import() when the user clicks
// "Export PDF", so its ~500 KB never slows down the initial page load.
import { Document, Page, StyleSheet, Text, View } from '@react-pdf/renderer'
import { fmt } from '../lib/format'

const C = { ink: '#111827', muted: '#6b7280', heat: '#b45309', cool: '#0e7490', line: '#e5e7eb', model: '#6d28d9' }

// NOTE: the built-in PDF fonts (Helvetica) only cover Latin-1, so glyphs like
// ≥ or subscript ₂ render as garbage. Use ASCII here, or register a TTF font
// with Font.register() if you need full Unicode.
const s = StyleSheet.create({
  page: { padding: 36, fontSize: 10, color: C.ink, fontFamily: 'Helvetica' },
  brand: { fontSize: 20, fontFamily: 'Helvetica-Bold', color: C.heat },
  h2: { fontSize: 12, fontFamily: 'Helvetica-Bold', marginTop: 18, marginBottom: 6 },
  muted: { color: C.muted },
  row: { flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: C.line, paddingVertical: 4 },
  cellL: { flex: 2 },
  cellR: { flex: 1, textAlign: 'right' },
  kpis: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  kpi: { width: '23.5%', borderWidth: 1, borderColor: C.line, borderRadius: 4, padding: 8 },
  kpiLabel: { fontSize: 8, color: C.muted, textTransform: 'uppercase' },
  kpiValue: { fontSize: 14, fontFamily: 'Helvetica-Bold', marginTop: 2 },
  barTrack: { height: 6, backgroundColor: C.line, borderRadius: 3, flex: 2, marginLeft: 8, marginTop: 2 },
  simulated: { color: C.model, fontFamily: 'Helvetica-Bold', fontSize: 9, marginBottom: 4 },
  timeTable: { marginTop: 8 },
  timeL: { flex: 1 },
  timeC: { flex: 1.4 },
  th: { fontFamily: 'Helvetica-Bold', fontSize: 9 },
  footer: { position: 'absolute', bottom: 24, left: 36, right: 36, fontSize: 8, color: C.muted, flexDirection: 'row', justifyContent: 'space-between' },
})

// The PDF's built-in Helvetica only covers Latin-1, so the subscript unit
// letters used in the app (MWhth, MWhe, CO₂) would print as garbage. Spell
// them out here instead: MWh(t), MWh(e), CO2.
const ascii = (v) =>
  typeof v === 'string' ? v.replace(/ₜ/g, '(t)').replace(/ₑ/g, '(e)').replace(/₂/g, '2') : v

const Kpi = ({ label, value }) => (
  <View style={s.kpi}><Text style={s.kpiLabel}>{ascii(label)}</Text><Text style={s.kpiValue}>{ascii(value)}</Text></View>
)
const Row = ({ l, r }) => (
  <View style={s.row}><Text style={s.cellL}>{ascii(l)}</Text><Text style={s.cellR}>{ascii(r)}</Text></View>
)

export default function HeatIQReport({ dataset, scorecard, businessCase }) {
  const k = scorecard.kpis
  const tz = dataset.timezone ?? 'UTC'
  const generated = new Date().toISOString()
  const a = businessCase?.assumptions
  return (
    <Document title={`HeatIQ: ${dataset.name}`} author="HeatIQ">
      <Page size="LETTER" style={s.page}>
        <Text style={s.brand}>HeatIQ</Text>
        <Text style={s.muted}>Waste heat recovery assessment</Text>

        <Text style={s.h2}>{dataset.name}</Text>
        {dataset.location && <Text style={s.muted}>{dataset.location}</Text>}
        {dataset.simulated && (
          // Reports get forwarded without the app around them, so the label
          // has to live in the document itself.
          <Text style={s.simulated}>
            SIMULATED DATASET FOR DEMO PURPOSES. Not real facility data.
          </Text>
        )}
        <Text style={s.muted}>
          {dataset.rows.toLocaleString()} hourly rows · {dataset.source || dataset.kind}
        </Text>

        {/* Every date in the report is given in facility time AND UTC. */}
        <View style={s.timeTable}>
          <View style={[s.row, { borderBottomColor: C.ink }]}>
            <Text style={s.timeL} />
            <Text style={[s.timeC, s.th]}>Facility Time ({tz})</Text>
            <Text style={[s.timeC, s.th]}>UTC</Text>
          </View>
          {[['Data start', dataset.start], ['Data end', dataset.end], ['Report generated', generated]].map(([label, iso]) => (
            <View key={label} style={s.row}>
              <Text style={[s.timeL, s.muted]}>{label}</Text>
              <Text style={s.timeC}>{fmt.datetime(iso, tz, { zoneName: true })}</Text>
              <Text style={s.timeC}>{fmt.datetime(iso, 'UTC')}</Text>
            </View>
          ))}
        </View>

        <Text style={s.h2}>Readiness: grade {scorecard.grade} ({scorecard.overall}/100)</Text>
        {scorecard.axes.map((ax) => (
          <View key={ax.key} style={[s.row, { alignItems: 'center' }]}>
            <Text style={{ flex: 1.2 }}>{ax.label}</Text>
            <View style={s.barTrack}>
              <View style={{ width: `${ax.score}%`, height: 6, backgroundColor: C.heat, borderRadius: 3 }} />
            </View>
            <Text style={{ width: 40, textAlign: 'right' }}>{ax.score}</Text>
          </View>
        ))}

        <Text style={s.h2}>Thermal profile</Text>
        <View style={s.kpis}>
          <Kpi label="Mean waste heat" value={fmt.mw(k.mean_waste_heat_mw)} />
          <Kpi label="Mean heat-source temp" value={fmt.c(k.mean_supply_temp_c)} />
          <Kpi label={`Hours >= ${fmt.c(scorecard.threshold_c, 0)}`} value={fmt.pct(k.pct_hours_above_threshold, 1)} />
          <Kpi label="Indicative PUE" value={fmt.n(k.indicative_pue, 3)} />
        </View>

        {businessCase && (
          <>
            <Text style={s.h2}>Business case</Text>
            <View style={s.kpis}>
              <Kpi label="NPV" value={fmt.usd(businessCase.npv_usd)} />
              <Kpi label="Simple payback" value={fmt.years(businessCase.simple_payback_years)} />
              <Kpi label="Net / year" value={fmt.usd(businessCase.annual_net_usd)} />
              <Kpi label="CO2 avoided / yr" value={fmt.t(businessCase.annual_co2_avoided_t)} />
            </View>
            <View style={{ flexDirection: 'row', gap: 24, marginTop: 10 }}>
              <View style={{ flex: 1 }}>
                <Text style={[s.muted, { marginBottom: 4 }]}>Results (annual)</Text>
                <Row l="Heat delivered" r={fmt.mwh(businessCase.annual_heat_delivered_mwh)} />
                <Row l="Electricity used" r={fmt.mwhE(businessCase.annual_electricity_mwh)} />
                <Row l="Cost of heat" r={fmt.usdPerMwhT(businessCase.lcoh_usd_per_mwh_t)} />
                <Row l="Revenue" r={fmt.usd(businessCase.annual_revenue_usd)} />
                <Row l="Energy cost" r={fmt.usd(businessCase.annual_energy_cost_usd)} />
                <Row l="O&M cost" r={fmt.usd(businessCase.annual_om_cost_usd)} />
                <Row l="Capex" r={fmt.usd(businessCase.capex_usd)} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[s.muted, { marginBottom: 4 }]}>Assumptions</Text>
                <Row l="Heat capture" r={fmt.pct(a.capture_fraction * 100)} />
                <Row l="Heat price" r={`$${a.heat_price_usd_per_mwh}/MWh(t)`} />
                <Row l="Electricity price" r={`$${a.electricity_price_usd_per_mwh}/MWh(e)`} />
                <Row l="Heat-pump COP" r={fmt.n(a.heat_pump_cop, 1)} />
                <Row l="Capex" r={`$${a.capex_usd_per_kw}/kW`} />
                <Row l="Discount rate / life" r={`${fmt.pct(a.discount_rate * 100, 1)} / ${a.lifetime_years} yr`} />
              </View>
            </View>
            {businessCase.annualization_factor > 1.2 && (
              <Text style={[s.muted, { marginTop: 8 }]}>
                Note: results are annualized from a partial year of data and may carry seasonal bias.
              </Text>
            )}
          </>
        )}

        <View style={s.footer} fixed>
          <Text>
            {dataset.simulated ? 'Simulated dataset for demo purposes. ' : ''}HeatIQ: indicative screening
            analysis, not an engineering design.
          </Text>
          <Text render={({ pageNumber, totalPages }) => `${pageNumber} / ${totalPages}`} />
        </View>
      </Page>
    </Document>
  )
}
