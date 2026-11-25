import { createContext, useCallback, useContext, useState } from 'react'
import { setTempUnit } from '../lib/format'

/**
 * Temperature unit (°C / °F) for the whole app.
 *
 * Data always stays in °C (the API and the model work in metric). Only the
 * DISPLAY converts, in one place: lib/format.js. This context holds the
 * choice, keeps format.js in sync, and re-renders the pages that show
 * temperatures (they call useUnits(), which subscribes them to changes).
 */
const UnitsContext = createContext(null)
const KEY = 'heatiq.tempUnit'

function initial() {
  try {
    const u = localStorage.getItem(KEY)
    return u === 'F' ? 'F' : 'C'
  } catch {
    return 'C'
  }
}

export function UnitsProvider({ children }) {
  const [tempUnit, setState] = useState(() => {
    const u = initial()
    setTempUnit(u) // before the first render, so the first paint is right
    return u
  })
  const toggleTemp = useCallback(() => {
    setState((u) => {
      const next = u === 'C' ? 'F' : 'C'
      setTempUnit(next)
      try {
        localStorage.setItem(KEY, next)
      } catch {
        /* ignore */
      }
      return next
    })
  }, [])
  return <UnitsContext.Provider value={{ tempUnit, toggleTemp }}>{children}</UnitsContext.Provider>
}

export function useUnits() {
  const ctx = useContext(UnitsContext)
  if (!ctx) throw new Error('useUnits must be used inside <UnitsProvider>')
  return ctx
}
