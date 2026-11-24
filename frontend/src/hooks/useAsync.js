import { useEffect, useState } from 'react'

/**
 * Run an async function whenever `deps` change, tracking data/error/loading.
 *
 * Two ideas worth understanding here:
 *
 * 1. AbortController. If the user drags a slider, five requests may be in
 *    flight at once and can come back OUT OF ORDER, so a slow old response
 *    could overwrite a newer one (a "race condition"). We abort the previous
 *    request whenever deps change and ignore aborted results.
 *
 * 2. `loading` is DERIVED, not stored. We remember which `key` (serialised
 *    deps) the current data belongs to; if it doesn't match the latest key, a
 *    request is in flight. This avoids calling setState synchronously inside
 *    the effect (an extra render per change). It also means the previous
 *    data stays on screen while new data loads: no flicker when sliders move.
 *
 * (In a larger app you'd reach for TanStack Query, which does this plus
 * caching. Writing it once by hand is how you learn what that library solves.)
 */
export function useAsync(fn, deps, { enabled = true } = {}) {
  const key = JSON.stringify(deps)
  const [state, setState] = useState({ key: null, data: null, error: null })

  useEffect(() => {
    if (!enabled) return
    const ctrl = new AbortController()
    fn(ctrl.signal)
      .then((data) => setState({ key, data, error: null }))
      .catch((error) => {
        if (error.name !== 'AbortError') setState((s) => ({ key, data: s.data, error }))
      })
    return () => ctrl.abort()
    // `fn` is intentionally excluded: callers pass an inline arrow, which is a
    // new function every render and would re-fire the effect forever. `key`
    // captures everything the request depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled])

  const current = state.key === key
  return {
    data: state.data,
    error: current ? state.error : null,
    loading: enabled && !current,
  }
}
