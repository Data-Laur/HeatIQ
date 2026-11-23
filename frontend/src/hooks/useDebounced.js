import { useEffect, useState } from 'react'

/** Returns `value`, but only after it has stopped changing for `ms`.
 *  Used so dragging a slider fires one API call when you pause, not 60/sec. */
export function useDebounced(value, ms = 250) {
  const [v, setV] = useState(value)
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms)
    return () => clearTimeout(t)
  }, [value, ms])
  return v
}
