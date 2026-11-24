import { createContext, useCallback, useContext, useEffect, useState } from 'react'

/**
 * Light / dark theme.
 *
 * The theme is just an attribute on <html> (data-theme="light" | "dark").
 * index.css swaps every color token based on it, so components never branch
 * on the theme themselves. index.html sets the attribute before first paint
 * (no flash); this context reads it, lets the user toggle it, and remembers
 * the choice. Until the user chooses, it follows the operating system.
 */
const ThemeContext = createContext(null)
const KEY = 'heatiq.theme'

export function ThemeProvider({ children }) {
  const [theme, setThemeState] = useState(() => document.documentElement.dataset.theme || 'dark')

  const setTheme = useCallback((t) => {
    document.documentElement.dataset.theme = t
    setThemeState(t)
    try {
      localStorage.setItem(KEY, t)
    } catch {
      /* ignore */
    }
  }, [])

  // Follow OS changes (e.g. automatic dark mode at sunset) only while the
  // user hasn't picked a theme explicitly.
  useEffect(() => {
    let saved = null
    try {
      saved = localStorage.getItem(KEY)
    } catch {
      /* ignore */
    }
    if (saved) return
    const mq = matchMedia('(prefers-color-scheme: light)')
    const onChange = (e) => {
      const t = e.matches ? 'light' : 'dark'
      document.documentElement.dataset.theme = t
      setThemeState(t)
    }
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])

  const toggle = useCallback(() => setTheme(theme === 'dark' ? 'light' : 'dark'), [theme, setTheme])
  return <ThemeContext.Provider value={{ theme, setTheme, toggle }}>{children}</ThemeContext.Provider>
}

export function useTheme() {
  const ctx = useContext(ThemeContext)
  if (!ctx) throw new Error('useTheme must be used inside <ThemeProvider>')
  return ctx
}
