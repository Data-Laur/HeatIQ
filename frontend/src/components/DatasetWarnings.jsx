import { useDataset } from '../context/DatasetContext'
import { FlaskConical } from 'lucide-react'
import { Notice, SIMULATED_LABEL } from './ui'
import { useViewMode } from '../context/ViewModeContext'

/**
 * Data-quality warnings raised while normalising the selected dataset (e.g.
 * "readings look randomly generated"). Shown on every analysis page: a
 * number on a dashboard is only as trustworthy as the data behind it.
 */
export default function DatasetWarnings() {
  const { summary } = useDataset()
  // Data-quality warnings (autocorrelation, unit conversions...) are for the
  // data audience. The "simulated" label is shown to everyone, always.
  const { showData } = useViewMode()
  const warnings = showData ? (summary?.normalization?.warnings ?? []) : []
  const simulated = summary?.simulated
  if (!warnings.length && !simulated) return null
  return (
    <div className="space-y-2">
      {simulated && (
        <div className="flex items-start gap-2 rounded-xl border border-model/40 bg-model/10 px-4 py-3 text-sm text-violet-100">
          <FlaskConical className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <div>
            <span className="font-semibold">{SIMULATED_LABEL}.</span> Not real facility data: use it to explore
            how HeatIQ works, not to draw conclusions about a site.
          </div>
        </div>
      )}
      {warnings.map((w) => <Notice key={w}>{w}</Notice>)}
    </div>
  )
}
