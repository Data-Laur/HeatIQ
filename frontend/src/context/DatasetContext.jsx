import { createContext, useCallback, useContext, useEffect, useState } from 'react'
import { api } from '../api/client'

// Which dataset is selected is "global" UI state: every page needs it. React
// Context avoids passing it through every component as a prop. We keep the
// context SMALL (id + list); page-specific data stays in the pages.
const DatasetContext = createContext(null)
const STORAGE_KEY = 'heatiq.datasetId'

export function DatasetProvider({ children }) {
  const [datasets, setDatasets] = useState([])
  const [datasetId, setDatasetIdState] = useState(() => {
    // Remember the selection across reloads. try/catch because storage can
    // throw (private browsing, blocked cookies).
    try {
      return localStorage.getItem(STORAGE_KEY) || 'synthetic-small'
    } catch {
      return 'synthetic-small'
    }
  })
  // Summary is stored WITH the id it belongs to, so a stale summary from the
  // previously selected dataset is never shown (derived below).
  const [summaryState, setSummaryState] = useState({ id: null, data: null })
  const summary = summaryState.id === datasetId ? summaryState.data : null

  const refresh = useCallback(() => api.datasets().then(setDatasets).catch(() => {}), [])
  useEffect(() => {
    refresh()
  }, [refresh])

  const setDatasetId = useCallback((id) => {
    setDatasetIdState(id)
    try {
      localStorage.setItem(STORAGE_KEY, id)
    } catch {
      /* ignore */
    }
  }, [])

  // Full summary (incl. capabilities) of the selected dataset.
  useEffect(() => {
    let live = true
    api
      .dataset(datasetId)
      .then((s) => live && setSummaryState({ id: datasetId, data: s }))
      .catch((error) => live && setSummaryState({ id: datasetId, data: { error } }))
    return () => {
      live = false
    }
  }, [datasetId])

  return (
    <DatasetContext.Provider value={{ datasets, datasetId, setDatasetId, summary, refresh }}>
      {children}
    </DatasetContext.Provider>
  )
}

export function useDataset() {
  const ctx = useContext(DatasetContext)
  if (!ctx) throw new Error('useDataset must be used inside <DatasetProvider>')
  return ctx
}
