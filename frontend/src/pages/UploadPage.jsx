import { useRef, useState } from 'react'
import { useAsync } from '../hooks/useAsync'
import TimePair from '../components/TimePair'
import { useNavigate } from 'react-router-dom'
import { CheckCircle2, Database, Loader2, UploadCloud } from 'lucide-react'
import { api } from '../api/client'
import { useDataset } from '../context/DatasetContext'
import { Card, ErrorNote, LocationTag, Notice, RealDataBadge, SimulatedBadge } from '../components/ui'
import { formatMB, readCsvHeader } from '../lib/fileChecks'
import { useViewMode } from '../context/ViewModeContext'
import { ApiError } from '../api/client'

// Mirrors REQUIRED_GROUPS / RECOMMENDED in backend/app/data/schema.py.
const COLUMNS = [
  { name: 'timestamp', need: 'required' },
  { name: 'compute_power_mw', need: 'required', note: 'or total_waste_heat_mw' },
  { name: 'supply_temp_c', need: 'required', note: 'coolant or exhaust air' },
  { name: 'accessory_power_mw', need: 'recommended', note: 'cooling + overhead' },
  { name: 'total_waste_heat_mw', need: 'recommended', note: 'estimated if absent' },
  { name: 'total_flow_gpm', need: 'optional', note: 'water-cooled only' },
]

export default function UploadPage() {
  const { datasets, setDatasetId, refresh } = useDataset()
  const navigate = useNavigate()
  const inputRef = useRef(null)
  const [dragging, setDragging] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [result, setResult] = useState(null)
  const [checking, setChecking] = useState(null)
  // Options come from the API (single source of truth with server-side
  // validation); the fallback keeps the form usable if that call fails.
  const config = useAsync(() => api.config(), [])
  const [timezone, setTimezone] = useState('UTC')
  // null when idle; 'checking' | number 0..1 (uploading) | 'analysing'
  const [phase, setPhase] = useState(null)
  const { showData } = useViewMode()
  const maxMB = config.data?.max_upload_mb ?? 50

  async function handleFile(file) {
    if (!file) return
    setBusy(true)
    setError(null)
    setResult(null)
    try {
      // 1. Columns first: the most specific, most useful error. Reads only
      //    the header row, so it's instant even for a 135 MB file.
      setPhase('checking')
      const header = await readCsvHeader(file)
      if (header) await api.checkColumns(header)

      // 2. Size: fail instantly instead of after a long upload.
      if (file.size > maxMB * 1024 * 1024) {
        throw new ApiError(413,
          `This file is ${formatMB(file.size)}; the limit is ${maxMB} MB. Try a gzipped CSV (.csv.gz) or ` +
          'Parquet, which are typically 3–10× smaller, or export hourly instead of minute-level data.')
      }

      // 3. Upload with progress, then the server normalizes and analyses.
      setPhase(0)
      const summary = await api.upload(file, timezone, (p) => setPhase(p < 1 ? p : 'analysing'))
      setResult(summary)
      setDatasetId(summary.id)
      refresh()
    } catch (e) {
      setError(e)
    } finally {
      setBusy(false)
      setPhase(null)
    }
  }

  const phaseLabel =
    phase === 'checking' ? 'Checking columns…'
      : phase === 'analysing' ? 'Analysing…'
        : typeof phase === 'number' ? `Uploading… ${Math.round(phase * 100)}%`
          : 'Analysing…'

  // Validate a sample before opening it. The schema-mismatch demo fails here
  // and shows the structured error inline, instead of opening an empty dashboard.
  async function use(id) {
    setError(null)
    setResult(null)
    setChecking(id)
    try {
      await api.dataset(id)
      setDatasetId(id)
      navigate('/dashboard')
    } catch (e) {
      setError(e)
      window.scrollTo({ top: 0, behavior: 'smooth' })
    } finally {
      setChecking(null)
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[1.3fr_1fr]">
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Turn data center heat into revenue</h1>
          <p className="mt-1 text-sm text-ink-muted">
            Upload cooling-loop telemetry to score recovery readiness, model the business case and forecast heat supply.
          </p>
        </div>

        <div className="glass flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl px-4 py-3">
          <label htmlFor="facility-tz" className="text-sm font-medium">Facility timezone</label>
          <select id="facility-tz" value={timezone} onChange={(e) => setTimezone(e.target.value)}
            className="select rounded-lg border border-white/10 bg-surface/80 py-1.5 pl-3 text-sm text-ink">
            {(config.data?.timezones ?? ['UTC']).map((tz) => <option key={tz} value={tz}>{tz}</option>)}
          </select>
          <p className="basis-full text-xs text-ink-muted sm:basis-auto sm:flex-1">
            Timestamps without a UTC offset are read in this timezone. Dates are shown in facility time and UTC.
          </p>
        </div>

        {/* A <button> drop zone is keyboard-accessible; a bare <div> isn't. */}
        <button type="button" onClick={() => inputRef.current?.click()}
          onDragOver={(e) => { e.preventDefault(); setDragging(true) }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => { e.preventDefault(); setDragging(false); handleFile(e.dataTransfer.files?.[0]) }}
          className={`glass flex w-full flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-14 text-center transition-colors ${dragging ? 'border-heat/70 bg-heat/10' : 'border-white/15 hover:border-white/30'}`}>
          {busy ? <Loader2 className="h-9 w-9 animate-spin text-heat" /> : <UploadCloud className="h-9 w-9 text-heat" />}
          <div className="mt-3 font-medium">{busy ? phaseLabel : 'Drop a CSV or Parquet file, or click to browse'}</div>
          {typeof phase === 'number' ? (
            <div className="mt-3 h-1.5 w-64 max-w-full overflow-hidden rounded-full bg-white/10" role="progressbar"
              aria-valuenow={Math.round(phase * 100)} aria-valuemin={0} aria-valuemax={100}>
              <div className="h-full rounded-full bg-heat transition-[width]" style={{ width: `${phase * 100}%` }} />
            </div>
          ) : (
            <div className="mt-1 text-xs text-ink-muted">Any sample rate; resampled to hourly. Max {maxMB} MB.</div>
          )}
          <input ref={inputRef} type="file" accept=".csv,.gz,.parquet" className="hidden"
            onChange={(e) => handleFile(e.target.files?.[0])} />
        </button>

        <ErrorNote error={error} onOpenSample={use} />

        {result && (
          <Card title={`Loaded ${result.name}`} subtitle={`${result.rows.toLocaleString()} hourly rows · ${result.timezone}`}
            action={<button onClick={() => navigate('/dashboard')} className="rounded-lg bg-heat px-3 py-1.5 text-sm font-medium text-white hover:brightness-110">Open dashboard →</button>}>
            <div className="mb-4">
              <TimePair iso={result.start} end={result.end} tz={result.timezone} range />
            </div>
            <ul className="space-y-1 text-sm">
              {Object.entries(result.capabilities).map(([k, ok]) => (
                <li key={k} className="flex items-center gap-2">
                  <CheckCircle2 className={`h-4 w-4 ${ok ? 'text-good' : 'text-ink-muted/40'}`} />
                  <span className={ok ? '' : 'text-ink-muted line-through'}>{k.replace('_', ' ')}</span>
                </li>
              ))}
            </ul>
            {result.missing.length > 0 && (
              <p className="mt-3 text-xs text-ink-muted">Missing for forecasting: {result.missing.join(', ')}</p>
            )}
            {/* Show what we did to the user's data. Transparency builds trust.
                Data view only: business users don't need resampling details. */}
            {showData && <div className="mt-3 space-y-1 text-xs text-ink-muted">
              {result.normalization.resampled_from && <div>Resampled from {result.normalization.resampled_from} to 1 h.</div>}
              {result.normalization.localized_from && <div>Timestamps had no UTC offset; read as {result.normalization.localized_from} local time.</div>}
              {Object.entries(result.normalization.renamed).map(([a, b]) => <div key={a}>Renamed “{a}” → {b}</div>)}
              {Object.entries(result.normalization.converted).map(([a, b]) => <div key={a}>Converted {a} → {b}</div>)}
            </div>}
            {result.normalization.warnings.map((w) => <div key={w} className="mt-3"><Notice>{w}</Notice></div>)}
          </Card>
        )}

        <Card title="Expected columns" subtitle="Common aliases and kW/°F units are recognised automatically.">
          <ul className="grid gap-x-6 gap-y-1.5 text-xs sm:grid-cols-2">
            {COLUMNS.map((c) => (
              <li key={c.name} className="flex flex-wrap items-baseline gap-x-2">
                <code className="font-mono text-ink">{c.name}</code>
                <span className={c.need === 'required' ? 'text-heat' : 'text-ink-muted'}>{c.need}</span>
                {c.note && <span className="text-ink-muted">· {c.note}</span>}
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <Card title="Sample datasets" subtitle="Explore without uploading anything.">
        <ul className="space-y-3">
          {datasets.filter((d) => d.kind === 'sample').map((d) => (
            <li key={d.id} className="rounded-xl border border-white/10 bg-white/[0.02] p-3">
              <div className="flex items-start justify-between gap-3">
                <div className="flex gap-3">
                  <Database className="mt-0.5 h-4 w-4 shrink-0 text-cool" />
                  <div>
                    <div className="flex flex-wrap items-center gap-2 text-sm font-medium">
                      {d.name}
                      {d.simulated && <SimulatedBadge />}
                      {!d.simulated && d.role === 'demo' && <RealDataBadge />}
                      {d.role === 'mismatch' && (
                        <span className="rounded-full border border-bad/40 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-red-200">
                          Schema mismatch demo
                        </span>
                      )}
                    </div>
                    <LocationTag location={d.location} className="mt-1" />
                    <div className="mt-0.5 text-xs text-ink-muted">{d.description}</div>
                    {!d.available && (
                      <div className="mt-1 text-xs text-amber-200/80">Not installed. See data/samples/README.md for setup.</div>
                    )}
                  </div>
                </div>
                <button disabled={!d.available || checking === d.id} onClick={() => use(d.id)}
                  className="flex shrink-0 items-center gap-1 rounded-lg bg-white/10 px-3 py-1.5 text-xs font-medium hover:bg-white/15 disabled:opacity-40">
                  {checking === d.id && <Loader2 className="h-3 w-3 animate-spin" />}
                  {d.role === 'mismatch' ? 'Check schema' : 'Use'}
                </button>
              </div>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  )
}
