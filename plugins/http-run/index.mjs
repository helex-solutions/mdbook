// http-run: a request the reader can run.
//
//   ```http run
//   GET https://hapi.fhir.org/baseR4/Patient?_count=1
//   Accept: application/fhir+json
//   ```
//
// The fence is shown as highlighted HTTP with a Run button; the response
// (status, time, headers, body) appears beneath it. Without `run` in the info
// string the fence is an ordinary code block.
//
// A title turns the block into a collapsible row — method, title, path — whose
// title is a real heading, so it appears in the page outline and in search:
//
//   ```http run title="Create a patient"
//
// Titled requests start collapsed (`collapsed: false` in the options opens them
// all); `open` or `collapsed` after the title settles one block either way.
//
// The request leaves the READER's browser, without cookies, so the target must
// allow cross-origin calls. For one that does not, a site running `mdbook
// serve` can name origins the server may call on the reader's behalf:
//
//   plugins:
//     http-run:
//       proxy: [https://api.example.org]
//
// Only those exact origins are ever contacted by the server, and only with GET
// and HEAD unless the site widens it:
//
//       proxyMethods: [GET, POST]
//
// Listing an origin lets anyone who can reach the site's pages have the SERVER
// send such a request to it — the caller chooses path, headers and body. List an
// origin only if that is acceptable for everything reachable on it.
import { parseRequest } from './request.mjs'

export { parseRequest }

export const RUN_INFO = /^http\s+run\b/i

// The rest of the info string: `title="…"` (or '…'), and the bare words
// `open` / `collapsed`.
export function parseInfo(info) {
  const rest = String(info || '').replace(RUN_INFO, '')
  const title = /\btitle\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(rest)
  const flags = rest.replace(/\btitle\s*=\s*(?:"[^"]*"|'[^']*')/, ' ')
  return {
    title: (title?.[1] ?? title?.[2] ?? '').trim() || null,
    open: /(^|\s)open(\s|$)/i.test(flags) ? true : /(^|\s)collapsed(\s|$)/i.test(flags) ? false : null
  }
}

// Heading id for a title: lower-case words joined by dashes, unique on the page.
export function titleId(title, used) {
  const base =
    'http-' +
    (title
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'request')
  let id = base
  for (let n = 2; used.has(id); n++) id = `${base}-${n}`
  used.add(id)
  return id
}

// What to show of the URL in a collapsed row: its path and query.
function shortTarget(url) {
  try {
    const u = new URL(url, 'http://relative.invalid')
    return decodeURI(u.pathname + u.search)
  } catch {
    return url
  }
}

// `proxy` option -> a list of origins ('https://host[:port]'), bad entries dropped.
export function allowedOrigins(options = {}) {
  const list = Array.isArray(options.proxy) ? options.proxy : options.proxy ? [options.proxy] : []
  const out = []
  for (const entry of list) {
    try {
      const u = new URL(String(entry))
      if (u.protocol === 'https:' || u.protocol === 'http:') out.push(u.origin)
    } catch {}
  }
  return [...new Set(out)]
}

const METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'])

// `proxyMethods` option -> the methods the server may forward. Read-only unless widened.
export function allowedMethods(options = {}) {
  const list = Array.isArray(options.proxyMethods) ? options.proxyMethods : ['GET', 'HEAD']
  return new Set(list.map((m) => String(m).toUpperCase()).filter((m) => METHODS.has(m)))
}
// Never taken from the caller: they describe the hop, or carry a credential.
const DROPPED = new Set(['host', 'cookie', 'content-length', 'connection', 'transfer-encoding', 'origin', 'referer'])
const MAX_RESPONSE = 1024 * 1024
const TIMEOUT_MS = 15000

export default {
  name: 'http-run',

  markdown(md, ctx = {}) {
    const collapsedByDefault = ctx.options?.collapsed !== false
    const esc = md.utils.escapeHtml
    const fence = md.renderer.rules.fence
    md.renderer.rules.fence = (tokens, idx, options, env, self) => {
      const token = tokens[idx]
      if (!RUN_INFO.test(token.info || '')) return fence(tokens, idx, options, env, self)
      const info = parseInfo(token.info)
      token.info = 'http'
      // The request travels url-encoded: no braces or quotes for Vue or HTML to trip on.
      const data = `data-request="${esc(encodeURIComponent(token.content))}"`
      const inner =
        fence(tokens, idx, options, env, self) +
        `<div class="mdbook-http-run-bar" v-pre><button type="button" class="mdbook-http-run-btn">Run</button>` +
        `<span class="mdbook-http-run-status" role="status"></span></div>` +
        `<div class="mdbook-http-run-out" hidden v-pre></div>`
      if (!info.title) return `<div class="mdbook-http-run" ${data}>${inner}</div>`

      // Titled: a collapsible row. The title is a heading one level below the
      // section it sits in (never deeper than h3, the outline's default depth).
      let level = 2
      for (let i = idx - 1; i >= 0; i--) {
        if (tokens[i].type === 'heading_open') {
          level = Math.min(Math.max(Number(tokens[i].tag.slice(1)) + 1, 2), 3)
          break
        }
      }
      env.mdbookHttpRunIds ||= new Set()
      const id = titleId(info.title, env.mdbookHttpRunIds)
      const req = parseRequest(token.content)
      const method = req?.method || 'HTTP'
      const open = info.open ?? !collapsedByDefault
      return (
        `<details class="mdbook-http-run is-titled" ${data}${open ? ' open' : ''}>` +
        `<summary v-pre><h${level} id="${id}" tabindex="-1" class="mdbook-http-run-title">` +
        `<span class="mdbook-http-run-method is-${esc(method.toLowerCase())} ignore-header">${esc(method)}</span>` +
        `<span class="mdbook-http-run-name">${esc(info.title)}</span>` +
        (req ? `<code class="mdbook-http-run-target ignore-header">${esc(shortTarget(req.url))}</code>` : '') +
        `</h${level}></summary>` +
        inner +
        `</details>`
      )
    }
  },

  theme: './theme.mjs',

  // The browser learns which origins to send through the server, nothing else.
  clientOptions: (options) => ({ proxy: allowedOrigins(options), proxyMethods: [...allowedMethods(options)] }),

  // Only the proxy needs `mdbook serve`; without origins it runs in the browser alone.
  needsServer: (options) => allowedOrigins(options).length > 0,

  // POST /_plugin/http-run/proxy  { method, url, headers, body }
  //   -> { status, statusText, headers, body, truncated, ms }
  serve({ options }) {
    const allowed = new Set(allowedOrigins(options))
    if (!allowed.size) return null // no origins named: no route at all
    const methods = allowedMethods(options)
    return async (req, res, { path, json, readBody }) => {
      if (path !== '/proxy' || req.method !== 'POST') return json(404, { error: 'not found' })
      let ask
      try {
        ask = JSON.parse((await readBody()).toString('utf8'))
      } catch (e) {
        return json(e?.status || 400, { error: e?.status ? e.message : 'invalid JSON' })
      }
      let target
      try {
        target = new URL(String(ask.url))
      } catch {
        return json(400, { error: 'invalid url' })
      }
      // The parsed origin decides — never a string prefix, which
      // `https://api.example.org.evil.test` would pass.
      if (!allowed.has(target.origin)) return json(403, { error: `origin not allowed: ${target.origin}` })
      const method = String(ask.method || 'GET').toUpperCase()
      if (!METHODS.has(method)) return json(400, { error: `method not allowed: ${method}` })
      if (!methods.has(method)) return json(403, { error: `the server forwards only ${[...methods].join(', ')}` })
      const headers = {}
      for (const [k, v] of Object.entries(ask.headers || {})) {
        if (!DROPPED.has(k.toLowerCase()) && typeof v === 'string') headers[k] = v
      }
      const started = Date.now()
      let upstream
      try {
        upstream = await fetch(target, {
          method,
          headers,
          body: method === 'GET' || method === 'HEAD' ? undefined : (ask.body ?? undefined),
          // A redirect could lead off the allowed origin; report it, do not follow.
          redirect: 'manual',
          signal: AbortSignal.timeout(TIMEOUT_MS)
        })
      } catch (e) {
        return json(502, { error: e?.name === 'TimeoutError' ? 'upstream timed out' : 'upstream unreachable' })
      }
      const chunks = []
      let size = 0
      let truncated = false
      if (upstream.body) {
        for await (const chunk of upstream.body) {
          if (size + chunk.length > MAX_RESPONSE) {
            chunks.push(chunk.subarray(0, MAX_RESPONSE - size))
            truncated = true
            break
          }
          chunks.push(chunk)
          size += chunk.length
        }
      }
      const out = {}
      upstream.headers.forEach((v, k) => {
        if (k !== 'set-cookie') out[k] = v
      })
      return json(200, {
        status: upstream.status,
        statusText: upstream.statusText,
        headers: out,
        body: Buffer.concat(chunks).toString('utf8'),
        truncated,
        ms: Date.now() - started
      })
    }
  }
}
