import { useEffect, useState } from 'react'
import { NavLink, Outlet } from 'react-router-dom'
import { Flame, Moon, Sun } from 'lucide-react'
import { useDataset } from '../context/DatasetContext'
import { MethodsLink } from './ui'
import { VIEW_MODES, useViewMode } from '../context/ViewModeContext'
import { useTheme } from '../context/ThemeContext'
import { useUnits } from '../context/UnitsContext'

const links = [
  { to: '/', label: 'Upload' },
  { to: '/dashboard', label: 'Dashboard' },
  { to: '/system', label: 'System' },
  { to: '/forecast', label: 'Forecast' },
  { to: '/sustainability', label: 'Sustainability' },
  { to: '/retrofit', label: 'Retrofit' },
]

export default function Layout() {
  const { datasets, datasetId, setDatasetId } = useDataset()
  // The schema-mismatch demo can't be analysed, so it isn't selectable here;
  // it lives on the Upload page where its error is explained.
  const available = datasets.filter((d) => d.available && d.role !== 'mismatch')
  const { mode, setMode } = useViewMode()
  const { theme, toggle } = useTheme()
  const { tempUnit, toggleTemp } = useUnits()

  // Once the page scrolls, content slides under the sticky bar. A see-through
  // glass bar then shows text behind text, so we make it nearly opaque.
  const [scrolled, setScrolled] = useState(false)
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  return (
    <div className="mx-auto max-w-7xl px-4 pb-16 sm:px-6">
      {/* Sticky top bar. Offset by the safe-area inset so it clears phone notches. */}
      {/* Sticky on tablets and up only: on a phone the wrapped bar would cover a third of the screen. */}
      <header className="relative z-20 sm:sticky -mx-4 mb-6 px-4 pt-4 sm:-mx-6 sm:px-6" style={{ top: 'env(safe-area-inset-top, 0px)' }}>
        <nav className={`glass flex flex-wrap items-center gap-2 rounded-2xl px-3 py-2.5 transition-[background-color,box-shadow] duration-300 ${scrolled ? '!bg-[var(--nav-solid)] shadow-2xl' : ''}`}>
          <div className="mr-2 flex items-center gap-2 font-semibold">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-heat to-cool">
              <Flame className="h-4 w-4 text-white" />
            </span>
            HeatIQ
          </div>
          {/* Scrolls sideways on narrow screens instead of clipping the last links. */}
          <div className="-mx-1 flex max-w-full gap-1 overflow-x-auto whitespace-nowrap px-1">
            {links.map((l) => (
              <NavLink key={l.to} to={l.to} end
                className={({ isActive }) =>
                  `rounded-lg px-2 py-1.5 text-sm transition-colors ${isActive ? 'bg-ink/10 text-ink' : 'text-ink-muted hover:text-ink'}`}>
                {l.label}
              </NavLink>
            ))}
          </div>
          <div className="ml-auto flex flex-wrap items-center gap-2">
          {/* °C / °F toggle. Shows the unit in use; click to switch. */}
          <button onClick={toggleTemp} aria-label={`Temperatures in °${tempUnit}. Switch to °${tempUnit === 'C' ? 'F' : 'C'}`}
            title={`Switch to °${tempUnit === 'C' ? 'F' : 'C'}`}
            className="rounded-lg border border-ink/10 bg-surface/60 px-2 py-1 text-xs font-medium tabular-nums text-ink-muted transition-colors hover:text-ink">
            °{tempUnit}
          </button>
          {/* Light / dark toggle. The icon shows the theme you'll switch TO. */}
          <button onClick={toggle} aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
            title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
            className="rounded-lg border border-ink/10 bg-surface/60 p-1.5 text-ink-muted transition-colors hover:text-ink">
            {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
          {/* Business / Data / Both: a segmented control, one choice at a time. */}
          <div role="radiogroup" aria-label="View" className="flex rounded-lg border border-ink/10 bg-surface/60 p-0.5 text-xs">
            {VIEW_MODES.map((m) => (
              <button key={m.id} role="radio" aria-checked={mode === m.id} onClick={() => setMode(m.id)}
                className={`rounded-md px-2.5 py-1 transition-colors ${mode === m.id ? 'bg-ink/15 text-ink' : 'text-ink-muted hover:text-ink'}`}>
                {m.label}
              </button>
            ))}
          </div>
          <label className="flex items-center gap-2 text-xs text-ink-muted">
            {/* Visible only on very wide screens: at laptop widths it pushed the bar
                onto two rows, and the dropdown's contents make its purpose obvious. */}
            <span className="sr-only 2xl:not-sr-only">Dataset</span>
            <select value={datasetId} onChange={(e) => setDatasetId(e.target.value)}
              className="select max-w-[13rem] rounded-lg border border-ink/10 bg-surface/80 py-1.5 pl-3 text-sm text-ink">
              {available.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}{d.simulated ? ' (simulated)' : ''}
                </option>
              ))}
              {!available.some((d) => d.id === datasetId) && <option value={datasetId}>{datasetId}</option>}
            </select>
          </label>
          </div>
        </nav>
      </header>
      <Outlet />
      <footer className="mt-12 flex flex-wrap items-center justify-between gap-3 border-t border-ink/10 pt-5 text-xs text-ink-muted">
        <span>HeatIQ: screening-level analysis for data center heat recovery.</span>
        <MethodsLink />
      </footer>
    </div>
  )
}
