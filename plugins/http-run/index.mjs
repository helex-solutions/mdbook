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
export { parseRequest } from './request.mjs'

export const RUN_INFO = /^http\s+run\b/i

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

  markdown(md) {
    const esc = md.utils.escapeHtml
    const fence = md.renderer.rules.fence
    md.renderer.rules.fence = (tokens, idx, options, env, self) => {
      const token = tokens[idx]
      if (!RUN_INFO.test(token.info || '')) return fence(tokens, idx, options, env, self)
      token.info = 'http'
      // The request travels url-encoded: no braces or quotes for Vue or HTML to trip on.
      return (
        `<div class="mdbook-http-run" data-request="${esc(encodeURIComponent(token.content))}">` +
        fence(tokens, idx, options, env, self) +
        `<div class="mdbook-http-run-bar" v-pre><button type="button" class="mdbook-http-run-btn">Run</button>` +
        `<span class="mdbook-http-run-status" role="status"></span></div>` +
        `<div class="mdbook-http-run-out" hidden v-pre></div>` +
        `</div>`
      )
    }
  },

  theme: './theme.mjs',

  // The browser learns which origins to send through the server, nothing else.
  clientOptions: (options) => ({ proxy: allowedOrigins(options), proxyMethods: [...allowedMethods(options)] }),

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
