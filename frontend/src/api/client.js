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

/**
 * Upload with a progress callback.
 *
 * fetch() can't report UPLOAD progress (only download), so this one call uses
 * the older XMLHttpRequest API, whose `upload.onprogress` event fires as bytes
 * leave the browser. Errors are turned into the same ApiError as request().
 */
function uploadWithProgress(file, timezone, onProgress) {
  return new Promise((resolve, reject) => {
    const form = new FormData()
    form.append('file', file)
    form.append('timezone', timezone)
    const xhr = new XMLHttpRequest()
    xhr.open('POST', '/api/upload')
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total)
    xhr.onload = () => {
      let data = null
      try {
        data = JSON.parse(xhr.responseText)
      } catch {
        /* not JSON */
      }
      if (xhr.status >= 200 && xhr.status < 300) return resolve(data)
      const d = data?.detail
      const msg = typeof d === 'string' ? d : d?.message || `${xhr.status} ${xhr.statusText}`
      reject(new ApiError(xhr.status, msg, typeof d === 'object' ? d : null))
    }
    xhr.onerror = () => reject(new ApiError(0, 'Network error during upload. Check your connection and try again.'))
    xhr.send(form)
  })
}

const qs = (params) => new URLSearchParams(params).toString()

export const api = {
  datasets: () => request('/api/datasets'),
  dataset: (id) => request(`/api/datasets/${encodeURIComponent(id)}`),
  timezones: () => request('/api/timezones'),
  config: () => request('/api/config'),
  methods: () => request('/api/methods'),
  sustainabilityDefaults: () => request('/api/sustainability/defaults'),
  retrofit: (datasetId, assumptions, signal) =>
    request('/api/retrofit', { method: 'POST', body: { dataset_id: datasetId, assumptions }, signal }),
  sustainability: (datasetId, assumptions, signal) =>
    request('/api/sustainability', { method: 'POST', body: { dataset_id: datasetId, assumptions }, signal }),
  checkColumns: (columns) => request('/api/check-columns', { method: 'POST', body: { columns } }),
  upload: (file, timezone = 'UTC', onProgress) => uploadWithProgress(file, timezone, onProgress),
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
