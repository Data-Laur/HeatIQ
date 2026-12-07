import { Link } from 'react-router-dom'
// Small presentational building blocks shared by every page. Keeping these
// dumb (props in, JSX out, no data fetching) makes them trivial to reuse.
import { AlertTriangle, BadgeCheck, FlaskConical, Loader2, MapPin } from 'lucide-react'

export function Card({ title, subtitle, action, className = '', children }) {
  return (
    <section className={`glass rounded-2xl p-5 ${className}`}>
      {(title || action) && (
        <header className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div>
            {title && <h2 className="text-sm font-semibold tracking-wide text-ink">{title}</h2>}
            {subtitle && <p className="mt-0.5 text-xs text-ink-muted">{subtitle}</p>}
          </div>
          {action}
        </header>
      )}
      {children}
    </section>
  )
}

/** A stat tile. `tone` colors a small marker, never the number itself, so
 *  the value is always readable and meaning never relies on color alone. */
export function Kpi({ label, value, hint, tone }) {
  const dot = { heat: 'bg-heat', cool: 'bg-cool', good: 'bg-good', bad: 'bg-bad', model: 'bg-model' }[tone]
  return (
    <div className="glass rounded-xl px-4 py-3">
      <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-ink-muted">
        {dot && <span className={`h-1.5 w-1.5 rounded-full ${dot}`} aria-hidden />}
        {label}
      </div>
      <div className="mt-1 text-xl font-semibold tabular-nums text-ink">{value}</div>
      {hint && <div className="mt-0.5 text-xs text-ink-muted">{hint}</div>}
    </div>
  )
}

export function Loading({ label = 'Loading…' }) {
  return (
    <div className="flex items-center gap-2 py-10 text-sm text-ink-muted justify-center">
      <Loader2 className="h-4 w-4 animate-spin" /> {label}
    </div>
  )
}

export function ErrorNote({ error, onOpenSample }) {
  if (!error) return null
  if (error.detail?.error === 'schema_mismatch')
    return <SchemaMismatchCard detail={error.detail} onOpenSample={onOpenSample} />
  return (
    <div role="alert" className="flex items-start gap-2 rounded-xl border border-bad/30 bg-bad/10 px-4 py-3 text-sm text-ink">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
      <span>{error.message || String(error)}</span>
    </div>
  )
}

export function Notice({ children, tone = 'warn' }) {
  const cls = tone === 'warn' ? 'border-heat/30 bg-heat/10 text-ink' : 'border-cool/30 bg-cool/10 text-ink'
  return (
    <div className={`flex items-start gap-2 rounded-xl border px-4 py-3 text-sm ${cls}`}>
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
      <div>{children}</div>
    </div>
  )
}

/** Link to a section of the Methods & sources page, for footnotes. */
export function MethodsLink({ section = '', children = 'Methods & sources' }) {
  return (
    <Link to={`/methods${section ? `#${section}` : ''}`}
      className="text-cool underline decoration-cool/40 underline-offset-2 hover:decoration-cool">
      {children}
    </Link>
  )
}

/** Real, measured facility data: the counterpart to SimulatedBadge. */
export function RealDataBadge() {
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-cool/50 bg-cool/15 px-2 py-0.5 text-xs font-medium uppercase tracking-wide text-ink">
      <BadgeCheck className="h-3 w-3" aria-hidden />
      Real facility data
    </span>
  )
}

/** Where a facility is. A quiet tag, so the dataset name stays scannable. */
export function LocationTag({ location, className = '' }) {
  if (!location) return null
  return (
    <span className={`inline-flex items-center gap-1 text-xs text-ink-muted ${className}`}>
      <MapPin className="h-3 w-3" aria-hidden />
      {location}
    </span>
  )
}

/** Label for generated data. Exact wording is deliberate: it must survive
 *  being screenshotted or forwarded without any surrounding context. */
export const SIMULATED_LABEL = 'Simulated dataset for demo purposes'

export function SimulatedBadge() {
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-model/50 bg-model/15 px-2 py-0.5 text-xs font-medium uppercase tracking-wide text-ink">
      <FlaskConical className="h-3 w-3" aria-hidden />
      {SIMULATED_LABEL}
    </span>
  )
}

/** Shared tooltip shell so every chart's hover card looks the same. */
export function TooltipShell({ title, rows }) {
  return (
    <div className="glass min-w-[280px] rounded-lg px-3 py-2 text-xs shadow-xl" style={{ background: 'var(--tooltip-bg)' }}>
      {title && <div className="mb-2 border-b border-ink/10 pb-2 font-medium text-ink">{title}</div>}
      {rows.map(([label, value, color]) => (
        <div key={label} className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5 text-ink-muted">
            {color && <span className="h-2 w-2 rounded-full" style={{ background: color }} />}
            {label}
          </span>
          <span className="tabular-nums text-ink">{value}</span>
        </div>
      ))}
    </div>
  )
}

/**
 * Renders the API's structured schema-mismatch error: what's missing, why
 * the near-miss columns don't count, and what would be nice to have.
 * The reader is often a facilities engineer exporting from a BMS, so the
 * goal is "they know exactly what to export next", not "they saw an error".
 */
export function SchemaMismatchCard({ detail, onOpenSample }) {
  const known = detail.known_source
  return (
    <div role="alert" className="space-y-4 rounded-2xl border border-bad/30 bg-bad/[0.07] p-5 text-sm">
      {known && (
        // Recognised raw export: the most useful thing to say is "you don't
        // need to upload this, it's already here".
        <div className="rounded-xl border border-cool/40 bg-cool/10 p-4 text-ink">
          <div className="font-medium">This looks like the {known.name}.</div>
          <div className="mt-1 text-xs text-ink-muted">{known.how}</div>
          {onOpenSample && (
            <button onClick={() => onOpenSample(known.sample_id)}
              className="mt-3 rounded-lg bg-cool px-3 py-1.5 text-xs font-medium text-white hover:brightness-110">
              Open the prepared sample →
            </button>
          )}
        </div>
      )}
      <div className="flex items-start gap-2">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-bad" />
        <div>
          <div className="font-medium text-ink">{detail.message}</div>
          <div className="mt-0.5 text-xs text-ink-muted">
            HeatIQ needs to know how much heat a site produces and how hot it is.
            {detail.missing_required.length > 1 ? ' This file covers neither.' : ' This file is missing one of the two.'}
          </div>
        </div>
      </div>

      <div>
        <div className="mb-1.5 text-xs font-medium uppercase tracking-wider text-ink-muted">Required, missing</div>
        <ul className="space-y-2">
          {detail.missing_required.map((m) => (
            <li key={m.requirement} className="rounded-lg bg-ink/[0.03] px-3 py-2">
              <div className="font-medium capitalize text-ink">{m.requirement}</div>
              <div className="mt-0.5 text-xs text-ink-muted">
                One of: {m.columns.map((c, i) => (
                  <span key={c}>{i > 0 && ' or '}<code className="font-mono text-ink">{c}</code></span>
                ))}
              </div>
              <div className="mt-0.5 text-xs text-ink-muted">{m.help}</div>
            </li>
          ))}
        </ul>
      </div>

      {detail.hints.length > 0 && (
        <div>
          <div className="mb-1.5 text-xs font-medium uppercase tracking-wider text-ink-muted">Columns that look close but don’t qualify</div>
          <ul className="space-y-1 text-xs text-ink-muted">
            {detail.hints.map((h) => <li key={h.column}>{h.hint}</li>)}
          </ul>
        </div>
      )}

      {detail.missing_recommended.length > 0 && (
        <div>
          <div className="mb-1.5 text-xs font-medium uppercase tracking-wider text-ink-muted">Also useful</div>
          <ul className="space-y-1 text-xs text-ink-muted">
            {detail.missing_recommended.map((m) => (
              <li key={m.column}><code className="font-mono text-ink">{m.column}</code>: {m.help}</li>
            ))}
          </ul>
        </div>
      )}

      <details className="text-xs text-ink-muted">
        <summary className="cursor-pointer hover:text-ink">Columns found in this file ({detail.found.length})</summary>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {detail.found.map((c) => <code key={c} className="rounded bg-ink/5 px-1.5 py-0.5 font-mono">{c}</code>)}
        </div>
      </details>
    </div>
  )
}
