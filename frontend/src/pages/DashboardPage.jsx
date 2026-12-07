import { useCallback, useState } from 'react'
import { Link } from 'react-router-dom'
import { Leaf } from 'lucide-react'
import { api } from '../api/client'
import { useAsync } from '../hooks/useAsync'
import { useDataset } from '../context/DatasetContext'
import { Card, ErrorNote, Kpi, Loading } from '../components/ui'
import ThresholdChart from '../components/ThresholdChart'
import HeatChart from '../components/HeatChart'
import ScorecardRadar from '../components/ScorecardRadar'
import BusinessCasePanel from '../components/BusinessCasePanel'
import ExportPdfButton from '../components/ExportPdfButton'
import DatasetWarnings from '../components/DatasetWarnings'
import { fmt } from '../lib/format'
import TimePair from '../components/TimePair'
import { useViewMode } from '../context/ViewModeContext'
import { useUnits } from '../context/UnitsContext'
import { LocationTag } from '../components/ui'

export default function DashboardPage() {
  const { datasetId } = useDataset()
  const sc = useAsync((signal) => api.scorecard(datasetId, signal), [datasetId])
  const [bizCase, setBizCase] = useState(null)
  // useCallback gives a stable function identity, so the child's effect that
  // calls onResult doesn't re-run on every parent render.
  const onBizResult = useCallback((r) => setBizCase(r), [])
  const { showData } = useViewMode()
  useUnits() // re-render when °C/°F changes
  // Headline sustainability numbers, woven into the dashboard. Default
  // assumptions: the Sustainability page is where they get tuned.
  const sus = useAsync((signal) => api.sustainability(datasetId, {}, signal), [datasetId])

  if (sc.loading && !sc.data) return <Loading label="Scoring dataset…" />
  if (sc.error) return <ErrorNote error={sc.error} />
  const d = sc.data
  const k = d.kpis
  const hasTemp = d.timeseries.some((p) => p.supply_temp_c != null)
  const tz = d.dataset.timezone ?? 'UTC'

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{d.dataset.name}</h1>
          <LocationTag location={d.dataset.location} />
          <div className="mt-2 max-w-xl">
            <TimePair iso={d.dataset.start} end={d.dataset.end} tz={tz} range />
          </div>
          <p className="mt-1 text-xs text-ink-muted">{k.hours.toLocaleString()} hourly readings</p>
        </div>
        <ExportPdfButton dataset={d.dataset} scorecard={d} businessCase={bizCase} />
      </div>

      <DatasetWarnings />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Kpi label="Mean waste heat" value={fmt.mw(k.mean_waste_heat_mw)} hint={`peak ${fmt.mw(k.peak_waste_heat_mw)}`} tone="heat" />
        {/* "Heat-source" rather than "supply": at liquid-cooled sites like Frontier
            this is the HOT return coolant, and "supply" there means the cold side. */}
        <Kpi label="Mean heat-source temp" value={fmt.c(k.mean_supply_temp_c)} hint={`hot coolant · threshold ${fmt.c(d.threshold_c, 0)}`} />
        <Kpi label={`Hours ≥ ${fmt.c(d.threshold_c, 0)}`} value={fmt.pct(k.pct_hours_above_threshold, 1)} hint="direct-reuse ready" tone="heat" />
        <Kpi label="Indicative PUE" value={fmt.n(k.indicative_pue, 3)} hint={`capture ratio ${fmt.n(k.capture_ratio)}`} />
      </div>

      {sus.data && (
        <Link to="/sustainability"
          className="glass flex flex-wrap items-center gap-x-6 gap-y-1 rounded-xl px-4 py-2.5 text-sm transition-colors hover:bg-ink/[0.07]">
          <span className="flex items-center gap-2 font-medium text-ink"><Leaf className="h-4 w-4 text-cool" aria-hidden />Sustainability</span>
          <span className="text-ink-muted"><span className="tabular-nums text-ink">{fmt.pct(sus.data.energy.erf * 100)}</span> of facility energy reused</span>
          <span className="text-ink-muted"><span className="tabular-nums text-ink">{fmt.n(sus.data.carbon.net_avoided_t, 0)} metric tons</span> CO₂ avoided per year</span>
          <span className="text-ink-muted">≈ <span className="tabular-nums text-ink">{fmt.n(sus.data.carbon.homes_heated, 0)}</span> homes heated</span>
          <span className="ml-auto text-xs text-ink-muted">Details →</span>
        </Link>
      )}

      <div className="grid gap-6 lg:grid-cols-[1.6fr_1fr]">
        <Card title="Heat-source temperature vs direct-reuse threshold"
          subtitle="Above the line, heat can go straight to a heat network. Below it needs a heat pump.">
          {hasTemp ? <ThresholdChart data={d.timeseries} threshold={d.threshold_c} tz={tz} />
            : <p className="py-16 text-center text-sm text-ink-muted">This dataset has no heat-source temperature column.</p>}
          <div className="mt-5 text-xs font-medium text-ink-muted">Recoverable waste heat (MWth)</div>
          <HeatChart data={d.timeseries} tz={tz} />
        </Card>

        <Card title="Recovery readiness" subtitle="Weighted 0–100 score across five factors">
          <ScorecardRadar axes={d.axes} overall={d.overall} grade={d.grade} />
          {/* Table view of the same numbers, with weights: Data view only. */}
          {showData && <table className="mt-2 w-full text-xs">
            <tbody>
              {d.axes.map((a) => (
                <tr key={a.key} className="border-t border-ink/5">
                  <td className="py-1.5 text-ink-muted">{a.label}</td>
                  <td className="py-1.5 text-right tabular-nums">{a.score}</td>
                  <td className="py-1.5 pl-3 text-right text-ink-muted tabular-nums">×{a.weight}</td>
                </tr>
              ))}
            </tbody>
          </table>}
        </Card>
      </div>

      <Card title="Business case" subtitle="Drag the sliders. Results update live from the API.">
        <BusinessCasePanel datasetId={datasetId} onResult={onBizResult} />
      </Card>
    </div>
  )
}
