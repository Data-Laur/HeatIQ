import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import { api } from '../api/client'
import { useAsync } from '../hooks/useAsync'
import { useUnits } from '../context/UnitsContext'
import { Card, ErrorNote, Loading } from '../components/ui'
import { FEATURE_LABELS, UNIT, fmt } from '../lib/format'

/**
 * Methods & sources: every standard, emission factor, default and method
 * the app uses, with where each comes from.
 *
 * The NUMBERS on this page come from GET /api/methods, which reads them from
 * the backend modules that actually use them. So when a factor changes in
 * the code, this page changes with it; nothing here is a second copy that
 * could go stale. The words around them explain what each one is for.
 *
 * Sections have ids (#standards, #emissions, ...) so footnotes elsewhere in
 * the app can link straight to the relevant part.
 */

const SECTIONS = [
  ['standards', 'Metrics and standards'],
  ['emissions', 'Emission factors'],
  ['costs', 'Cost and engineering assumptions'],
  ['model', 'Forecast model'],
  ['data', 'Data handling'],
  ['units', 'Units'],
]

const ISO_ERF = 'https://committee.iso.org/standard/71717.html?browse=ics'
const ERE_REVIEW = 'https://arxiv.org/pdf/1208.0593'
const NPRO = 'https://www.npro.energy/main/en/help/technology-costs'
const HEAT_LOSS_EXAMPLE = 'https://www.multipipe.co.uk/wp-content/uploads/2021/06/Heat-Loss.pdf'

export default function MethodsPage() {
  useUnits() // temperatures on this page follow the °C/°F toggle
  const m = useAsync(() => api.methods(), [])
  const { hash } = useLocation()

  // React Router doesn't scroll to #anchors by itself: do it once the
  // content (and so the target section) has rendered.
  useEffect(() => {
    if (!m.data || !hash) return
    document.getElementById(hash.slice(1))?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [m.data, hash])

  if (m.error) return <ErrorNote error={m.error} />
  if (!m.data) return <Loading label="Loading methods…" />
  const d = m.data
  const ef = d.emission_factors
  const bc = d.business_case_defaults
  const rf = d.retrofit
  const md = d.model

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Methods and sources</h1>
        <p className="text-sm text-ink-muted">
          How every number in HeatIQ is calculated, which standards it follows, and where each factor comes from.
          Values on this page are read live from the app’s own code.
        </p>
        <nav aria-label="On this page" className="mt-3 flex flex-wrap gap-2">
          {SECTIONS.map(([id, label]) => (
            <a key={id} href={`#${id}`}
              className="rounded-full border border-ink/10 px-3 py-1 text-xs text-ink-muted hover:bg-ink/5 hover:text-ink">
              {label}
            </a>
          ))}
        </nav>
      </div>

      <Section id="standards" title="Metrics and standards" subtitle="Industry-standard metrics, and HeatIQ’s own readiness score">
        <Table head={['Metric', 'Definition', 'Standard']} rows={[
          ['PUE (Power Usage Effectiveness)', 'Total facility energy ÷ IT energy. 1.0 = no overhead. Unaffected by heat reuse.', 'ISO/IEC 30134-2'],
          ['ERF (Energy Reuse Factor)', 'Reused energy ÷ total facility energy. 0 = none reused, 1 = all.', <Ext key="erf" href={ISO_ERF}>ISO/IEC 30134-6:2021</Ext>],
          ['ERE (Energy Reuse Effectiveness)', '(Total − reused energy) ÷ IT energy = (1 − ERF) × PUE. Like PUE, with credit for reuse; can drop below 1.0.', <Ext key="ere" href={ERE_REVIEW}>The Green Grid (summary)</Ext>],
          ['Readiness score', `Weighted 0–100 score: ${Object.entries(d.scorecard_weights).map(([k, w]) => `${k.replace('_', ' ')} ${Math.round(w * 100)}%`).join(', ')}. Grades: A ≥ 85, B ≥ 70, C ≥ 55, D ≥ 40.`, 'HeatIQ’s own screening method'],
          ['Direct-reuse threshold', `${fmt.c(d.threshold_c, 0)}: above it, heat can be used through a heat exchanger alone; below it, a heat pump lifts it.`, 'Screening rule of thumb; configurable'],
        ]} />
      </Section>

      <Section id="emissions" title="Emission factors" subtitle="Two factors, for two different things: the heating that recovered heat replaces, and the electricity used">
        <Table head={['Factor', 'Value', 'Used for', 'Source']} rows={[
          ['Natural gas heating (displaced)',
            `${ef.natural_gas.t_co2_per_mwh_th} metric tons CO₂ per ${UNIT.mwhT} (${ef.natural_gas.kg_co2_per_mmbtu} kg CO₂/MMBtu ÷ ${fmt.pct(ef.natural_gas.boiler_efficiency * 100)} boiler efficiency)`,
            'CO₂ avoided by recovered heat, on the Dashboard, Sustainability and System pages',
            <Ext key="epa" href={ef.natural_gas.source.url}>{ef.natural_gas.source.name}</Ext>],
          ['Electricity grid (by location)',
            ef.grid_presets.map((g) => `${g.label} ${g.g_per_kwh} g/kWh`).join(' · '),
            'Emissions from the facility’s and the recovery system’s electricity. Picked from the facility’s timezone (US → United States; Oslo → Norway; otherwise world average); editable on each page',
            <Ext key="grid" href={ef.grid_source.url}>{ef.grid_source.name}</Ext>],
          ['New England grid (example)',
            `${ef.iso_ne.lb_per_mwh} lb CO₂/MWh = ${ef.iso_ne.t_per_mwh} metric tons per ${UNIT.mwhE} (2023, generation + imports)`,
            'The 10 MW Boston-area example on the System page',
            <Ext key="isone" href={ef.iso_ne.source.url}>{ef.iso_ne.source.name}</Ext>],
        ]} />
        <p className="mt-3 text-xs text-ink-muted">
          CO₂ avoided = heat delivered × gas factor − recovery electricity × grid factor. The Dashboard and the
          Sustainability page use the same factors, so they report the same figure.
        </p>
      </Section>

      <Section id="costs" title="Cost and engineering assumptions" subtitle="Defaults are illustrative starting points, not sourced prices: replace them with your site’s figures">
        <Table head={['Assumption', 'Default', 'Notes']} rows={[
          ['Heat sale price', `$${bc.heat_price_usd_per_mwh}/${UNIT.mwhT}`, 'Illustrative; depends on the buyer and local heat market'],
          ['Electricity price', `$${bc.electricity_price_usd_per_mwh}/${UNIT.mwhE}`, 'Illustrative; use the site’s tariff'],
          ['Recovery capex', `$${bc.capex_usd_per_kw}/kW of capacity`, 'Capacity sized on the 95th-percentile hour, not the single peak'],
          ['O&M', `${fmt.pct(bc.opex_pct_of_capex * 100)} of capex per year`, 'Illustrative'],
          ['Discount rate, project life', `${fmt.pct(bc.discount_rate * 100)}, ${bc.lifetime_years} years`, 'Used for NPV and the levelized cost of heat'],
          ['Heat captured', fmt.pct(bc.capture_fraction * 100), 'Share of waste heat a recovery system can collect'],
          ['Heat-pump COP (business case)', String(bc.heat_pump_cop), 'Heat delivered per unit of compressor electricity'],
          ['Pumping energy', `${fmt.pct(bc.aux_power_fraction * 100)} of heat moved`, 'Circulation pumps; separate from COP. Both count in electricity used'],
          ['Heat-pump COP (Retrofit page)', `${rf.carnot_efficiency} × Carnot COP, from the actual temperature lift`, `Heat-exchanger approach ${fmt.dc(rf.hx_approach_k, 0)}; refrigerant approach ${fmt.dc(rf.hp_approach_k, 0)}; capped at 8`],
          ['Pipe cost', `€/m = a × DN + b (urban a=${rf.pipe_cost_eur_per_m.urban[0]}, b=${rf.pipe_cost_eur_per_m.urban[1]}); €1 = $${rf.eur_to_usd.toFixed(2)}`,
            <span key="pipe">European benchmark (2023–24): <Ext href={NPRO}>npro.energy heat-network costs</Ext>. US downtown costs are often higher; replace with a local quote</span>],
          ['Pipe heat loss', `${rf.pipe_loss_w_per_mk} W per metre per °C, per pipe; ground at ${fmt.c(rf.ground_c, 0)}`,
            <span key="loss">Based on a <Ext href={HEAT_LOSS_EXAMPLE}>manufacturer’s example</Ext> (0.243 W/m·K)</span>],
          ['Pipe sizing and pumping', `${rf.pipe_velocity_m_s} m/s design velocity; ${rf.pressure_drop_pa_per_m} Pa/m pressure drop; ${fmt.pct(rf.pump_efficiency * 100)} pump efficiency`, 'Engineering rules of thumb'],
          ['Pipe life', `${rf.pipe_life_years} years`, 'For the yearly cost of the pipe investment'],
          ['Heat per home', '10 MWhth per year', 'Assumption for the “homes heated” comparison only; editable on the Sustainability page'],
        ]} />
      </Section>

      <Section id="model" title="Forecast model" subtitle="The only part of HeatIQ that uses machine learning">
        <Table head={['Aspect', 'How it works']} rows={[
          ['Model', `XGBoost gradient-boosted trees, predicting waste heat (${UNIT.mwT}) from ${md.features.length} inputs: ${md.features.map((f) => FEATURE_LABELS[f] ?? f).join(', ')}`],
          ['Training data', `${trainingSource(md.training_source)}; ${fmt.n(md.n_train, 0)} hours for training, ${fmt.n(md.n_valid, 0)} held out`],
          ['Testing', `Time-based: trained on the earlier 80% of the year, tested on the last 20%, which it never saw. A random split would leak neighbouring hours and inflate accuracy`],
          ['Accuracy on unseen data', `R² ${fmt.n(md.r2, 3)}; typical error (MAE) ${fmt.mw(md.mae_mw, 2)}. Shown as “High” at R² ≥ 0.8, “Moderate” at ≥ 0.5, “Low” below`],
          ['Settings', `Depth ${md.params.max_depth}, learning rate ${md.params.learning_rate}, up to ${md.max_rounds} trees, stopping early after ${md.early_stopping_rounds} rounds without improvement`],
          ['Other sites', `If under ${fmt.pct(md.site_model_min_coverage * 100)} of a site’s hours fall in the range the model was trained on (1st–99th percentile), HeatIQ trains a model on that site’s own history`],
          ['Future inputs', `Median of the same hour of the week over the last ${md.profile_weeks} weeks (not machine learning)`],
          ['Likely range', '±1.96 × the typical test error (approximate 95% band)'],
          ['Explanations (SHAP)', 'Exact TreeSHAP values from XGBoost: the average hour plus every input’s push adds up to the forecast'],
          ['Optional inputs', `${md.optional_features.map((f) => FEATURE_LABELS[f] ?? f).join(', ')} may be missing (e.g. air-cooled sites); XGBoost handles gaps natively`],
        ]} />
      </Section>

      <Section id="data" title="Data handling" subtitle="What happens to uploaded data before any number is calculated">
        <Table head={['Step', 'What HeatIQ does']} rows={[
          ['Minimum columns', 'A timestamp, heat quantity (IT power or metered heat) and a heat-source temperature. Files without them are rejected with a list of what’s missing'],
          ['Resampling', 'Any reading interval is averaged to hourly values. Gaps of up to 3 hours are filled by interpolation; longer gaps stay empty'],
          ['Sanity checks', `Impossible values (negative power, temperatures outside ${fmt.c(-10, 0)} to ${fmt.c(100, 0)}) are treated as missing, and reported`],
          ['Time zones', 'Stored in UTC. Timestamps without a UTC offset are read in the facility’s timezone (daylight-saving handled). Dates show in facility time and UTC'],
          ['Unmetered heat', 'Estimated as IT + facility power: an upper bound, flagged on the page'],
          ['Data quality flags', `Readings with almost no continuity hour to hour (autocorrelation below ${d.data.min_autocorrelation}) are flagged as possibly generated or shuffled`],
          ['Simulated datasets', 'Labelled “Simulated dataset for demo purposes” everywhere, including PDFs'],
        ]} />
      </Section>

      <Section id="units" title="Units" subtitle="Heat and electricity are labelled apart because they’re different products">
        <Table head={['Unit', 'Meaning']} rows={[
          [`${UNIT.mwT}, ${UNIT.mwhT}`, 'Thermal: megawatts and megawatt-hours of heat'],
          [`${UNIT.mwE}, ${UNIT.mwhE}`, 'Electrical: megawatts and megawatt-hours of electricity'],
          ['Metric tons CO₂', '1,000 kg. Not US short tons (907 kg)'],
          ['°C / °F', 'Data is stored in °C; the toggle in the top bar converts every display. Temperature differences convert without the 32° offset'],
        ]} />
      </Section>
    </div>
  )
}

/** 'file:frontier.csv' -> words a reader recognises. */
function trainingSource(src) {
  if (src?.startsWith('file:frontier')) return 'Frontier (ORNL) 2023 cooling telemetry'
  return src?.replace(/^file:/, '') ?? 'unknown'
}

function Section({ id, title, subtitle, children }) {
  return (
    // scroll-mt: leave room for the sticky top bar when jumping to an anchor
    <section id={id} className="scroll-mt-28">
      <Card title={title} subtitle={subtitle}>{children}</Card>
    </section>
  )
}

function Table({ head, rows }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] text-sm">
        <thead className="text-left text-xs text-ink-muted">
          <tr>{head.map((h) => <th key={h} className="pb-2 pr-4 font-medium">{h}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={typeof r[0] === 'string' ? r[0] : r.join()} className="border-t border-ink/5 align-top">
              {r.map((c, i) => (
                <td key={i} className={`py-2.5 pr-4 ${i === 0 ? 'font-medium text-ink' : 'text-ink-muted'}`}>{c}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function Ext({ href, children }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="text-cool underline decoration-cool/40 underline-offset-2 hover:decoration-cool">
      {children}
    </a>
  )
}
