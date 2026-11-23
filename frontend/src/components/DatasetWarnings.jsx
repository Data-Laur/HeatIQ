import { useDataset } from '../context/DatasetContext'
import { Notice } from './ui'

/**
 * Data-quality warnings raised while normalising the selected dataset (e.g.
 * "readings look randomly generated"). Shown on every analysis page: a
 * number on a dashboard is only as trustworthy as the data behind it.
 */
export default function DatasetWarnings() {
  const { summary } = useDataset()
  const warnings = summary?.normalization?.warnings ?? []
  if (!warnings.length) return null
  return (
    <div className="space-y-2">
      {warnings.map((w) => <Notice key={w}>{w}</Notice>)}
    </div>
  )
}
