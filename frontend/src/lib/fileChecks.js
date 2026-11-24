// Checks that run in the browser BEFORE a file is uploaded.
//
// A 135 MB file can take minutes to upload over a home connection. If it was
// going to be rejected anyway (wrong columns, too big), the user should find
// out in under a second, not after the upload.

/** Read just the header row of a CSV without loading the whole file.
 *  `File.slice` reads only the first 64 KB from disk. Returns null for
 *  formats we can't peek into cheaply (.parquet, .gz): those skip the check. */
export async function readCsvHeader(file) {
  const name = file.name.toLowerCase()
  if (!name.endsWith('.csv') && !name.endsWith('.txt')) return null
  const text = await file.slice(0, 64 * 1024).text()
  const firstLine = text.split(/\r?\n/, 1)[0]
  return parseCsvLine(firstLine.replace(/^\uFEFF/, '')) // strip Excel's BOM
}

/** Split one CSV line, respecting "quoted, fields". */
function parseCsvLine(line) {
  const out = []
  let cur = ''
  let quoted = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === '"') {
      if (quoted && line[i + 1] === '"') {
        cur += '"'
        i++
      } else quoted = !quoted
    } else if (ch === ',' && !quoted) {
      out.push(cur.trim())
      cur = ''
    } else cur += ch
  }
  out.push(cur.trim())
  return out.filter((c) => c !== '')
}

export const formatMB = (bytes) => `${(bytes / 1024 / 1024).toFixed(bytes > 10 * 1024 * 1024 ? 0 : 1)} MB`
