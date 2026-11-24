import { createContext, useCallback, useContext, useState } from 'react'

/**
 * Business view / Data view / Both.
 *
 * The same numbers serve two audiences. A CFO wants "how much heat, how much
 * money, how confident are we"; a data scientist wants R², MAE and SHAP.
 * Rather than build two apps, components ask `showData` / `showBusiness`
 * and render the right level of detail. Defaults to Business: first-time
 * visitors get the simple version, and specialists switch with one click.
 */
const ViewModeContext = createContext(null)
const KEY = 'heatiq.viewMode'
export const VIEW_MODES = [
  { id: 'business', label: 'Business' },
  { id: 'data', label: 'Data' },
  { id: 'both', label: 'Both' },
]

export function ViewModeProvider({ children }) {
  const [mode, setModeState] = useState(() => {
    try {
      return localStorage.getItem(KEY) || 'business'
    } catch {
      return 'business'
    }
  })
  const setMode = useCallback((m) => {
    setModeState(m)
    try {
      localStorage.setItem(KEY, m)
    } catch {
      /* ignore */
    }
  }, [])
  const value = { mode, setMode, showBusiness: mode !== 'data', showData: mode !== 'business' }
  return <ViewModeContext.Provider value={value}>{children}</ViewModeContext.Provider>
}

export function useViewMode() {
  const ctx = useContext(ViewModeContext)
  if (!ctx) throw new Error('useViewMode must be used inside <ViewModeProvider>')
  return ctx
}
