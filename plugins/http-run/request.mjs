// Shared by the build side and the browser side of http-run.
// Parse a fence body: request line, headers, blank line, body.
export function parseRequest(text) {
  const lines = String(text).replace(/\r\n?/g, '\n').split('\n')
  while (lines.length && !lines[0].trim()) lines.shift()
  const first = /^([A-Za-z]+)\s+(\S+)(?:\s+HTTP\/[\d.]+)?\s*$/.exec(lines.shift() || '')
  if (!first) return null
  const headers = {}
  while (lines.length && lines[0].trim()) {
    const m = /^([^:\s]+)\s*:\s*(.*)$/.exec(lines.shift())
    if (m) headers[m[1]] = m[2].trim()
  }
  const body = lines.join('\n').trim()
  return { method: first[1].toUpperCase(), url: first[2], headers, body: body || null }
}
