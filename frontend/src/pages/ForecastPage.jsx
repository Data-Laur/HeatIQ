import { useState } from 'react'
import { api } from '../api/client'
import { useAsync } from '../hooks/useAsync'
import { useDebounced } from '../hooks/useDebounced'
import { useDataset } from '../context/DatasetContext'
import { Card, ErrorNote, Kpi, Loading, Notice } from '../components/ui'
import ForecastChart from '../components/ForecastChart'
import DatasetWarnings from '../components/DatasetWarnings'
import { ShapImportance, ShapWaterfall } from '../components/ShapCharts'
import { FEATURE_LABELS, fmt } from '../lib/format'
import TimePair from '../components/TimePair'

const HORIZONS = [24, 72, 168]

export default function ForecastPage() {
  const { datasetId, summary } = useDataset()
  const [horizon, setHorizon] = useState(72)
  const [loadScale, setLoadScale] = useState(1)
  const [selected, setSelected] = useState(0)
  const scale = useDebounced(loadScale, 300)

  const canForecast = summary?.capabilities?.forecast
  const fc = useAsync((signal) => api.forecast(datasetId, horizon, scale, signal),
    [datasetId, horizon, scale], { enabled: !!canForecast })

  if (!summary) return <Loading />
  if (summary.error) return <ErrorNote error={summary.error} />
  if (!canForecast)
    return (
      <Notice>
        This dataset can’t be forecast: it’s missing {summary.missing?.join(', ') || 'required columns'}. The scorecard and
        business case still work on the Dashboard.
      </Notice>
    )

  const f = fc.data
  const tz = summary.timezone ?? 'UTC'
  const point = f?.points[Math.min(selected, (f?.points.length ?? 1) - 1)]
  const total = f?.points.reduce((s, p) => s + p.predicted_mw, 0)

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Waste heat forecast</h1>
          <p className="text-sm text-ink-muted">XGBoost prediction with SHAP explanations for every hour</p>
        </div>
        <div className="glass flex flex-wrap items-center gap-4 rounded-2xl px-4 py-2.5">
          <div className="flex gap-1" role="group" aria-label="Forecast horizon">
            {HORIZONS.map((h) => (
              <button key={h} onClick={() => { setHorizon(h); setSelected(0) }} aria-pressed={horizon === h}
                className={`rounded-lg px-2.5 py-1 text-xs ${horizon === h ? 'bg-white/15 text-ink' : 'text-ink-muted hover:text-ink'}`}>
                {h === 168 ? '7 days' : `${h} h`}
              </button>
            ))}
          </div>
          <label className="flex items-center gap-2 text-xs text-ink-muted">
            IT load
            <input type="range" min={0.5} max={2} step={0.05} value={loadScale}
              onChange={(e) => setLoadScale(Number(e.target.value))} className="w-28" />
            <span className="w-10 tabular-nums text-ink">{fmt.pct(loadScale * 100)}</span>
          </label>
        </div>
      </div>

      <DatasetWarnings />
      {!summary.capabilities.flow_measured && (
        <Notice tone="info">
          No loop-flow column (typical for air-cooled sites). The model treats flow as missing, which XGBoost handles natively.
        </Notice>
      )}
      <ErrorNote error={fc.error} />
      {!f ? <Loading label="Running model…" /> : (
        <>
          {f.input_coverage < 0.9 && (
            <Notice>
              Only {fmt.pct(f.input_coverage * 100)} of forecast hours fall inside the conditions the model was trained on.
              Tree models can’t extrapolate, so treat predictions at this load level as rough.
            </Notice>
          )}
          {f.model.scope === 'site' && (
            <Notice tone="info">
              This site is outside the global model’s training range ({fmt.pct(f.global_model_coverage * 100)} overlap),
              so HeatIQ trained a site-specific model on this dataset’s own history.
            </Notice>
          )}

          <div className={`grid grid-cols-2 gap-3 md:grid-cols-4 ${fc.loading ? 'opacity-60' : ''}`}>
            <Kpi label="Forecast energy" value={fmt.mwh(total)} hint={`next ${horizon} h`} tone="model" />
            <Kpi label="Mean forecast" value={fmt.mw(total / f.points.length)} />
            <Kpi label="Model accuracy" value={`R² ${fmt.n(f.model.r2, 3)}`} hint={`MAE ${fmt.mw(f.model.mae_mw, 3)} (holdout)`} />
            <Kpi label="Model" value={f.model.scope === 'site' ? 'Site model' : 'Global model'}
              hint={f.model.training_source} />
          </div>

          <Card title="Forecast" subtitle={`Actuals (cyan) → forecast (violet) with ${f.interval_note}. Click an hour to explain it.`}>
            <ForecastChart history={f.history} points={f.points} selected={selected} onSelect={setSelected} tz={tz} />
            <div className="mt-2 flex flex-wrap gap-4 text-xs text-ink-muted">
              <span className="flex items-center gap-1.5"><span className="h-0.5 w-4 bg-cool" />Actual</span>
              <span className="flex items-center gap-1.5"><span className="h-0.5 w-4 bg-model" />Forecast</span>
              <span className="flex items-center gap-1.5"><span className="h-2 w-4 rounded-sm bg-model/30" />~95% band</span>
            </div>
          </Card>

          <div className="grid gap-6 lg:grid-cols-2">
            <Card title={`Why ${fmt.mw(point.predicted_mw)} in the selected hour?`}
              subtitle={`SHAP waterfall: base value + contributions = prediction. Top driver: ${FEATURE_LABELS[point.top_driver]}.`}>
              <div className="mb-3 rounded-lg bg-white/[0.03] px-3 py-2">
                <TimePair iso={point.t} tz={tz} />
              </div>
              <ShapWaterfall point={point} baseValue={f.base_value_mw} />
              <div className="mt-2 flex gap-4 text-xs text-ink-muted">
                <span className="flex items-center gap-1.5"><span className="h-2 w-3 rounded-sm bg-heat" />Raises waste heat</span>
                <span className="flex items-center gap-1.5"><span className="h-2 w-3 rounded-sm bg-cool" />Lowers waste heat</span>
              </div>
            </Card>
            <Card title="What drives the forecast" subtitle="Mean |SHAP| across the horizon, in MW">
              <ShapImportance importance={f.importance} />
            </Card>
          </div>
        </>
      )}
    </div>
  )
}
