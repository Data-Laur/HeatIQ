import { useState } from 'react'
import { FileDown, Loader2 } from 'lucide-react'

/**
 * Generates the PDF entirely in the browser: no server round trip, and the
 * user's numbers (incl. slider positions) are exactly what they see.
 */
export default function ExportPdfButton({ dataset, scorecard, businessCase }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  async function exportPdf() {
    setBusy(true)
    setError(null)
    try {
      // Dynamic import = code splitting. Vite emits these as separate files
      // that are only downloaded on first click.
      const [{ pdf }, { default: HeatIQReport }] = await Promise.all([
        import('@react-pdf/renderer'),
        import('../pdf/HeatIQReport'),
      ])
      const blob = await pdf(<HeatIQReport dataset={dataset} scorecard={scorecard} businessCase={businessCase} />).toBlob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `heatiq-${dataset.id}-${new Date().toISOString().slice(0, 10)}.pdf`
      a.click()
      // Free the blob's memory once the download has started.
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex items-center gap-2">
      {error && <span className="text-xs text-red-300">{error}</span>}
      <button onClick={exportPdf} disabled={busy || !scorecard}
        className="glass flex items-center gap-2 rounded-xl px-3.5 py-2 text-sm font-medium text-ink hover:bg-white/10 disabled:opacity-50">
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileDown className="h-4 w-4" />}
        Export PDF
      </button>
    </div>
  )
}
