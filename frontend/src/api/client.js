// Thin wrapper around fetch. Every API call goes through here, so error
// handling, base URL and JSON parsing are done ONCE, consistently.
//
// Relative URLs ("/api/...") work in dev (Vite proxies them) and in prod
// (FastAPI serves the app from the same origin).

export class ApiError extends Error {
  // `detail` keeps the server's structured error body (e.g. a schema
  // mismatch listing missing columns) so components can render it richly.
  constructor(status, message, detail = null) {
    super(message)
    this.status = status
    this.detail = detail
  }
}

async function request(path, { method = 'GET', body, signal, isForm = false } = {}) {
  const res = await fetch(path, {
    method,
    signal,
    // For FormData, let the browser set Content-Type: it must add the
    // multipart boundary string, which we can't know in advance.
    headers: body && !isForm ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? (isForm ? body : JSON.stringify(body)) : undefined,
  })
  if (!res.ok) {
    // FastAPI errors look like {"detail": "..."} or, for validation errors,
    // {"detail": [{loc, msg}, ...]}. Turn both into a readable sentence.
    let msg = `${res.status} ${res.statusText}`
    let detail = null
    try {
      const data = await res.json()
      if (typeof data.detail === 'string') msg = data.detail
      else if (data.detail?.message) {
        msg = data.detail.message
        detail = data.detail
      }
      else if (Array.isArray(data.detail))
        msg = data.detail.map((d) => `${d.loc?.slice(1).join('.')}: ${d.msg}`).join('; ')
    } catch {
      /* body wasn't JSON; keep the status text */
    }
    throw new ApiError(res.status, msg, detail)
  }
  return res.json()
}

const qs = (params) => new URLSearchParams(params).toString()

export const api = {
  datasets: () => request('/api/datasets'),
  dataset: (id) => request(`/api/datasets/${encodeURIComponent(id)}`),
  timezones: () => request('/api/timezones'),
  upload: (file, timezone = 'UTC') => {
    const form = new FormData()
    form.append('file', file)
    form.append('timezone', timezone)
    return request('/api/upload', { method: 'POST', body: form, isForm: true })
  },
  scorecard: (datasetId, signal) => request(`/api/scorecard?${qs({ dataset_id: datasetId })}`, { signal }),
  businessCaseDefaults: () => request('/api/business-case/defaults'),
  businessCase: (datasetId, assumptions, signal) =>
    request('/api/business-case', { method: 'POST', body: { dataset_id: datasetId, assumptions }, signal }),
  forecast: (datasetId, horizonHours, loadScale, signal) =>
    request('/api/forecast', {
      method: 'POST',
      body: { dataset_id: datasetId, horizon_hours: horizonHours, load_scale: loadScale },
      signal,
    }),
}
