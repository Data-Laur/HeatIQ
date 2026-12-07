// Plain-language helpers for SHAP explanations. Kept out of component files
// because React Fast Refresh (hot reload) needs those to export only components.
import { FEATURE_LABELS, UNIT, fmt } from './format'

/**
 * The waterfall's arithmetic as one sentence, e.g.
 * "9.04 (average hour) − 0.89 compute power + 0.28 month … = 8.02 MWth".
 * The four biggest pushes are named; the rest are summed as "other inputs".
 */
export function shapArithmetic(point, baseValue) {
  const entries = Object.entries(point.shap).filter(([, v]) => v != null)
    .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
  const top = entries.slice(0, 4)
  const other = entries.slice(4).reduce((s, [, v]) => s + v, 0)
  const total = entries.reduce((s, [, v]) => s + v, 0)
  const term = (v, label) => `${v >= 0 ? '+' : '−'} ${fmt.n(Math.abs(v), 2)} ${label}`
  const parts = top.map(([f, v]) => term(v, (FEATURE_LABELS[f] ?? f).toLowerCase()))
  if (entries.length > 4) parts.push(term(other, 'other inputs'))
  return `${fmt.n(baseValue, 2)} (average hour) ${parts.join(' ')} = ${fmt.n(baseValue + total, 2)} ${UNIT.mwT}`
}
