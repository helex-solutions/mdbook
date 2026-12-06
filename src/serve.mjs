// `mdbook serve` — the production entry point for a gated site (docs/auth-design.md).
//
// Serves the built dist and enforces acl.json. Two identity modes, mutually
// exclusive:
//   - verify (default): server-side OIDC Authorization Code + PKCE against
//     auth.issuer; the session is a signed HttpOnly cookie. Bearer JWTs from
//     auth.issuers (or the main issuer) are also accepted and verified.
//   - trustProxy: identity read from headers an authenticating gateway sets.
//     Safe only when nothing reaches this process except through that gateway.
//
// Without an `auth:` config this is a plain static server.
import { loadPlugins, serveHandlers, placeSitePlugins, PRIVATE_DIR } from './plugins.mjs'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import pc from 'picocolors'
import { loadConfig } from './config.mjs'
import { requirementFor, isAllowed } from './auth/acl.mjs'
import { deniedPageHtml, signedOutPageHtml } from './auth/pages.mjs'
import { buildDocument } from './pdf/export.mjs'
import { renderPdf } from './pdf/client.mjs'

const log = (msg) => console.log(pc.cyan('mdbook'), msg)

// ---------------------------------------------------------------- session ---

// Compact signed token: b64url(json).b64url(hmacSHA256(json, secret)).
// Small enough for a cookie; tamper-evident; self-expiring via `exp`.
export function createSessionCodec(secret) {
  const key = crypto.createHash('sha256').update(String(secret)).digest()
  const mac = (data) => crypto.createHmac('sha256', key).update(data).digest()
  const b64 = (buf) => Buffer.from(buf).toString('base64url')
  return {
    sign(payload) {
      const body = b64(JSON.stringify(payload))
      return `${body}.${b64(mac(body))}`
    },
    verify(token) {
      if (!token || typeof token !== 'string') return null
      const dot = token.lastIndexOf('.')
      if (dot < 1) return null
      const body = token.slice(0, dot)
      const sig = Buffer.from(token.slice(dot + 1), 'base64url')
      const expect = mac(body)
      if (sig.length !== expect.length || !crypto.timingSafeEqual(sig, expect)) return null
      try {
        const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'))
        if (payload.exp && Date.now() / 1000 > payload.exp) return null
        return payload
      } catch {
        return null
      }
    }
  }
}

// ------------------------------------------------------------------- oidc ---

const discoveryCache = new Map()
async function discover(issuer) {
  if (discoveryCache.has(issuer)) return discoveryCache.get(issuer)
  const url = `${issuer.replace(/\/$/, '')}/.well-known/openid-configuration`
  const res = await fetch(url)
  if (!res.ok) throw new Error(`OIDC discovery failed: ${url} -> HTTP ${res.status}`)
  const doc = await res.json()
  discoveryCache.set(issuer, doc)
  return doc
}

// Dotted claim paths ("realm_access.roles,resource_access.owlexicon.roles"),
// unioned in order; a missing or malformed claim contributes nothing.
export function rolesFromClaims(payloads, roleClaims) {
  const roles = new Set()
  const paths = String(roleClaims || 'roles').split(',').map((p) => p.trim()).filter(Boolean)
  for (const payload of payloads.filter(Boolean)) {
    for (const p of paths) {
      let v = payload
      for (const seg of p.split('.')) v = v?.[seg]
      if (Array.isArray(v)) v.forEach((r) => r && roles.add(String(r)))
      else if (typeof v === 'string') v.split(/[,\s]+/).forEach((r) => r && roles.add(r))
    }
  }
  return [...roles]
}

// Per-issuer JWKS, lazily created and cached. Verification selects the issuer
// by the token's own `iss`, and never trusts a token from an unknown issuer.
function createBearerVerifier(auth, jose) {
  const entries = []
  if (auth.issuer) entries.push({ issuer: auth.issuer, jwksUrl: null, audience: null })
  for (const v of Object.values(auth.issuers || {})) entries.push(v)
  const jwks = new Map()
  return async function verifyBearer(token) {
    let iss
    try {
      iss = jose.decodeJwt(token).iss?.replace(/\/$/, '')
    } catch {
      return null
    }
    const entry = entries.find((e) => e.issuer === iss)
    if (!entry) return null
    if (!jwks.has(iss)) {
      const url = entry.jwksUrl || (await discover(iss)).jwks_uri
      jwks.set(iss, jose.createRemoteJWKSet(new URL(url)))
    }
    try {
      const { payload } = await jose.jwtVerify(token, jwks.get(iss), {
        issuer: iss,
        ...(entry.audience ? { audience: entry.audience } : {})
      })
      return {
        sub: payload.sub,
        name: payload.preferred_username || payload.name || payload.sub,
        roles: rolesFromClaims([payload], auth.roleClaims)
      }
    } catch {
      return null
    }
  }
}

// ------------------------------------------------------------------ http ----

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml',
  '.pdf': 'application/pdf',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.wasm': 'application/wasm',
  '.map': 'application/json'
}

function parseCookies(req) {
  const out = {}
  for (const part of (req.headers.cookie || '').split(';')) {
    const eq = part.indexOf('=')
    if (eq > 0) out[part.slice(0, eq).trim()] = part.slice(eq + 1).trim()
  }
  return out
}

function setCookie(res, name, value, { maxAge, path = '/', secure = false, clear = false } = {}) {
  const parts = [`${name}=${clear ? '' : value}`, `Path=${path}`, 'HttpOnly', 'SameSite=Lax']
  if (secure) parts.push('Secure')
  if (clear) parts.push('Max-Age=0')
  else if (maxAge) parts.push(`Max-Age=${maxAge}`)
  const prev = res.getHeader('Set-Cookie')
  res.setHeader('Set-Cookie', [...(prev ? [].concat(prev) : []), parts.join('; ')])
}

// The site's public origin: explicit auth.publicUrl, else the proxy's
// X-Forwarded-Proto/Host, else the request Host.
function originFor(req, auth) {
  if (auth?.publicUrl) return auth.publicUrl
  const proto = req.headers['x-forwarded-proto']?.split(',')[0].trim() || 'http'
  const host = req.headers['x-forwarded-host']?.split(',')[0].trim() || req.headers.host
  return `${proto}://${host}`
}

// Only same-site relative paths may be a login return target. The fallback is
// the site's own base, not the server root: on a site mounted under a path
// (`base: /emr/`) a login carrying no returnTo — which is what the "Sign in
// again" link on the signed-out page produces — would otherwise land the reader
// on `/`, i.e. off the documentation entirely and onto whatever else the host
// serves there.
export const safeReturnTo = (v, base = '/') =>
  v && v.startsWith('/') && !v.startsWith('//') ? v : base

function send(res, status, body, type = 'text/plain; charset=utf-8', extra = {}) {
  res.writeHead(status, { 'Content-Type': type, ...extra })
  res.end(body)
}

const b64url = (buf) => Buffer.from(buf).toString('base64url')

/**
 * Content-Disposition with BOTH the ASCII and the RFC 5987 form.
 *
 * mdbook's sites are multilingual, and a Lithuanian or Czech page title reduced
 * to dashes is a file nobody can find again. `filename=` keeps every client
 * working; `filename*=` carries the real name.
 */
export function contentDisposition(name) {
  const ascii = String(name || 'document')
    .replace(/[\r\n"\\/]+/g, '')
    .replace(/[^\w.\- ]+/g, '-')
    .replace(/[\s-]{2,}/g, '-')
    .replace(/^[-.\s]+/, '')
    .trim() || 'document.pdf'
  const utf8 = String(name || 'document').replace(/[\r\n"\\/]+/g, '').trim() || 'document.pdf'
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(utf8)}`
}

// Resolve a base-relative route to a file in the dist (cleanUrls layout).
function resolveFile(dist, route) {
  const safe = path.normalize(route).replace(/^([/\\.])+/, '')
  const abs = path.join(dist, safe)
  if (!abs.startsWith(dist)) return null
  const candidates = route.endsWith('/')
    ? [path.join(abs, 'index.html')]
    : path.extname(abs)
      ? [abs]
      : [`${abs}.html`, path.join(abs, 'index.html'), abs]
  for (const c of candidates) {
    if (fs.existsSync(c) && fs.statSync(c).isFile()) return c
  }
  return null
}

// True for a route that leads into the folder plugins keep server-only data in.
export function isPrivatePath(dist, route) {
  const safe = path.normalize(String(route)).replace(/^([/\\.])+/, '')
  const first = path.relative(dist, path.join(dist, safe)).split(path.sep)[0]
  return first.toLowerCase() === PRIVATE_DIR
}

// Every address under which the access rules know the page a route resolves to.
// A folder's index page answers at `/folder` as well as `/folder/`, but a rule
// such as `folder/**` (and the manifest's own key for the page) matches only
// the form with the slash. Access is therefore checked for both, or the shorter
// address would hand a gated section's landing page to anyone signed in.
export function accessRoutes(dist, route) {
  if (route === '/' || route.endsWith('/') || path.extname(route)) return [route]
  const file = resolveFile(dist, route)
  if (file && path.basename(file) === 'index.html' && path.resolve(file) === path.resolve(dist, '.' + route, 'index.html')) {
    return [route, route + '/']
  }
  return [route]
}

export const PLUGIN_PREFIX = '/_plugin/'
const PLUGIN_BODY_LIMIT = 1024 * 1024

// Exported for tests: builds the request handler from resolved pieces.
export function createHandler({ dist, base = '/', acl = null, auth = null, codec = null, quiet = false, siteTitle = 'Documentation', pdf = null, mdbookDir = null, plugins = {} }) {
  const trust = auth?.trustProxy || null
  let verifyBearer = null // lazy — jose is only imported when needed

  const identityOf = async (req) => {
    if (trust) {
      const user = req.headers[trust.userHeader.toLowerCase()]
      if (!user) return null
      const roles = String(req.headers[trust.rolesHeader.toLowerCase()] || '')
        .split(/[,\s]+/)
        .filter(Boolean)
      return { sub: user, name: user, roles }
    }
    const cookie = parseCookies(req)['mdbook-session']
    if (cookie && codec) {
      const s = codec.verify(cookie)
      if (s) return s
    }
    const m = /^Bearer\s+(.+)$/i.exec(req.headers.authorization || '')
    if (m && auth?.issuer) {
      if (!verifyBearer) {
        const jose = await import('jose')
        verifyBearer = createBearerVerifier(auth, jose)
      }
      return verifyBearer(m[1])
    }
    return null
  }

  const access = (req, res, status, user, note = '') => {
    if (quiet) return
    const ip = req.headers['x-forwarded-for']?.split(',')[0].trim() || req.socket.remoteAddress
    console.log(`${ip} ${user || '-'} ${req.method} ${req.url} ${status}${note ? ` ${note}` : ''}`)
  }

  // Paths handled here rather than resolved against the dist. `signed-out` is
  // among them because it is rendered, not built (auth/pages.mjs); the prefix
  // as a whole is deliberately not intercepted, so anything else under /auth/
  // still resolves as a file.
  const AUTH_ENDPOINTS = new Set(['/auth/session', '/auth/login', '/auth/callback', '/auth/logout', '/auth/signed-out'])

  // ---- OIDC endpoints (verify mode) ----
  async function handleAuth(req, res, url, session) {
    const secure = originFor(req, auth).startsWith('https://')
    if (url.pathname === '/auth/session') {
      if (!session) return send(res, 401, JSON.stringify({ error: 'unauthenticated' }), MIME['.json'])
      return send(
        res,
        200,
        JSON.stringify({ user: { sub: session.sub, name: session.name }, roles: session.roles || [] }),
        MIME['.json'],
        { 'Cache-Control': 'no-store' }
      )
    }
    // Rendered here, not built: whoever lands on it has just signed out, so on
    // a gated site the theme bundle is refused to them and a built page would
    // arrive unstyled. Same reasoning as the 403 body — see auth/pages.mjs.
    if (url.pathname === '/auth/signed-out') {
      access(req, res, 200, null, 'signed-out-landing')
      return send(res, 200, signedOutPageHtml({ siteTitle, base }), 'text/html; charset=utf-8', {
        'Cache-Control': 'no-store'
      })
    }

    if (trust) return send(res, 404, 'not found') // gateway owns login/logout
    if (!auth?.issuer || !auth?.clientId) {
      return send(res, 500, 'auth.issuer / auth.clientId not configured')
    }
    // A local sign-out is pure cookie work, so it must still succeed when the
    // provider is unreachable — that is exactly when a reader wants out.
    const doc = auth.logout === 'local' && url.pathname === '/auth/logout' ? {} : await discover(auth.issuer)
    const origin = originFor(req, auth)
    const redirectUri = `${origin}${base}auth/callback`.replace(/([^:])\/\//g, '$1/')

    if (url.pathname === '/auth/login') {
      const state = b64url(crypto.randomBytes(16))
      const verifier = b64url(crypto.randomBytes(48))
      const challenge = b64url(crypto.createHash('sha256').update(verifier).digest())
      const returnTo = safeReturnTo(url.searchParams.get('returnTo'), base)
      setCookie(res, 'mdbook-pkce', codec.sign({ state, verifier, returnTo, exp: Date.now() / 1000 + 600 }), {
        path: `${base}auth`,
        secure
      })
      const q = new URLSearchParams({
        response_type: 'code',
        client_id: auth.clientId,
        redirect_uri: redirectUri,
        scope: auth.scopes.join(' '),
        state,
        code_challenge: challenge,
        code_challenge_method: 'S256'
      })
      // Only after a deliberate sign-out. Arriving with a live SSO session from
      // another application still signs the reader straight in, which is the
      // point of sharing the realm.
      if (parseCookies(req)['mdbook-reauth']) {
        q.set('prompt', 'login')
        setCookie(res, 'mdbook-reauth', '', { path: base, clear: true })
      }
      return send(res, 302, '', 'text/plain', { Location: `${doc.authorization_endpoint}?${q}` })
    }

    if (url.pathname === '/auth/callback') {
      const pkce = codec.verify(parseCookies(req)['mdbook-pkce'])
      const code = url.searchParams.get('code')
      if (!pkce || !code || url.searchParams.get('state') !== pkce.state) {
        return send(res, 400, 'sign-in failed: state mismatch (retry from the page you came from)')
      }
      const body = new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri,
        client_id: auth.clientId,
        code_verifier: pkce.verifier
      })
      if (auth.clientSecret) body.set('client_secret', auth.clientSecret)
      const tokenRes = await fetch(doc.token_endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body
      })
      if (!tokenRes.ok) {
        access(req, res, 502, null, 'token-exchange-failed')
        return send(res, 502, `sign-in failed: token endpoint returned HTTP ${tokenRes.status}`)
      }
      const tokens = await tokenRes.json()
      const jose = await import('jose')
      // The id_token is verified against the issuer's keys (defense in depth —
      // it already arrived over the TLS channel we opened to the token
      // endpoint). Roles may live in either token; both are decoded.
      let idClaims = null
      try {
        const jwks = jose.createRemoteJWKSet(new URL(doc.jwks_uri))
        idClaims = (
          await jose.jwtVerify(tokens.id_token, jwks, { issuer: doc.issuer, audience: auth.clientId })
        ).payload
      } catch (e) {
        access(req, res, 502, null, 'id-token-verify-failed')
        return send(res, 502, `sign-in failed: id_token verification (${e?.message || e})`)
      }
      let accessClaims = null
      try {
        accessClaims = jose.decodeJwt(tokens.access_token)
      } catch {
        /* opaque access token — roles must come from the id_token */
      }
      const session = {
        sub: idClaims.sub,
        name: idClaims.preferred_username || idClaims.name || idClaims.email || idClaims.sub,
        roles: rolesFromClaims([idClaims, accessClaims], auth.roleClaims),
        exp: Math.floor(Date.now() / 1000) + auth.session.maxAge
      }
      setCookie(res, 'mdbook-pkce', '', { path: `${base}auth`, clear: true })
      setCookie(res, 'mdbook-session', codec.sign(session), { path: base, maxAge: auth.session.maxAge, secure })
      access(req, res, 302, session.name, 'signed-in')
      return send(res, 302, '', 'text/plain', { Location: safeReturnTo(pkce.returnTo, base) })
    }

    if (url.pathname === '/auth/logout') {
      setCookie(res, 'mdbook-session', '', { path: base, clear: true })
      // A local sign-out leaves the realm session alone, so the next login
      // would complete silently as the same person — signing out and back in
      // to switch accounts would be impossible. Remember that this sign-out was
      // deliberate and ask the provider for a fresh login next time.
      if (auth.logout === 'local' && auth.reauthAfterLogout) {
        setCookie(res, 'mdbook-reauth', '1', { path: base, maxAge: 900, secure })
      }
      const landing = `${origin}${base}auth/signed-out`.replace(/([^:])\/\//g, '$1/')
      // Global by default: end the realm session, so signing out of the docs
      // signs the reader out of every application sharing that realm — what
      // "sign out" is normally taken to mean. logout: local keeps it to this
      // site when sibling applications must not be disturbed.
      const location =
        auth.logout === 'idp' && doc.end_session_endpoint
          ? `${doc.end_session_endpoint}?${new URLSearchParams({ client_id: auth.clientId, post_logout_redirect_uri: landing })}`
          : landing
      access(req, res, 302, session?.name, `signed-out (${auth.logout})`)
      return send(res, 302, '', 'text/plain', { Location: location })
    }

    return send(res, 404, 'not found')
  }

  // ---- PDF export ----
  async function handlePdf(req, res, route, url, session) {
    // The theme asks this before showing a button, so a site built with `pdf:`
    // and then published statically hides the control instead of offering one
    // that cannot work.
    if (route === '/pdf/status') {
      return send(res, 200, JSON.stringify(pdf ? { enabled: true, scope: pdf.scope } : { enabled: false }), MIME['.json'], {
        'Cache-Control': 'no-store'
      })
    }
    if (!pdf) {
      access(req, res, 404, session?.name, 'pdf-not-configured')
      return send(res, 404, 'PDF export is not configured for this site')
    }

    // An unknown scope is the single page, never an error: the narrowest
    // document is the safe reading of a request this build does not understand.
    const asked = url.searchParams.get('scope')
    const scope = ['page', 'subpages', 'book'].includes(asked) ? asked : 'page'
    if (!pdf.scope.includes(scope)) {
      return send(res, 400, `scope "${scope}" is not enabled for this site`)
    }
    // Only ever a path on this site. The document is read off disk from the
    // dist, so the browser supplies a route and nothing else.
    let target = url.searchParams.get('path') || '/'
    if (!target.startsWith('/') || target.startsWith('//')) target = '/'
    if (base !== '/' && target.startsWith(base)) target = '/' + target.slice(base.length)

    let doc
    try {
      doc = buildDocument({
        dist,
        base,
        route: target,
        scope,
        pdf,
        acl: auth ? acl : null,
        session,
        siteTitle,
        mdbookDir
      })
    } catch (e) {
      const status = e?.status || 500
      access(req, res, status, session?.name, `pdf-${scope}`)
      if (status === 403 && !session) {
        const returnTo = encodeURIComponent(url.pathname + url.search)
        return send(res, 302, '', 'text/plain', { Location: `${base}auth/login?returnTo=${returnTo}` })
      }
      return send(res, status, String(e?.message || e))
    }

    try {
      const bytes = await renderPdf(pdf, {
        html: doc.html,
        filename: doc.filename,
        title: doc.title,
        site: siteTitle,
        options: doc.options
      })
      access(req, res, 200, session?.name, `pdf-${scope} ${bytes.length}B`)
      res.writeHead(200, {
        'Content-Type': 'application/pdf',
        'Content-Length': bytes.length,
        'Content-Disposition': contentDisposition(doc.filename),
        'Cache-Control': 'no-store'
      })
      return res.end(bytes)
    } catch (e) {
      const status = e?.status || 502
      console.error(`pdf: ${e?.message || e}`)
      access(req, res, status, session?.name, `pdf-${scope}-failed`)
      return send(res, status, String(e?.message || e))
    }
  }

  const serveFile = (res, file, status = 200) => {
    const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream'
    const p = file.replace(/\\/g, '/')
    const cache = /\/assets\//.test(p)
      ? 'public, max-age=31536000, immutable'
      : /\/auth\//.test(p)
        ? 'no-store'
        : 'no-cache'
    res.writeHead(status, { 'Content-Type': type, 'Cache-Control': cache })
    fs.createReadStream(file).pipe(res)
  }

  // /_plugin/<name>/… — a route an enabled plugin registered (src/plugins.mjs).
  // Never a file, and held to three rules the plugin cannot loosen:
  //   - the reader must satisfy the site's default access, as for any page;
  //   - a request that changes something (not GET/HEAD) must come from this
  //     site's own pages — its Origin has to be the host being asked;
  //   - a body is read up to a fixed size.
  async function handlePlugin(req, res, route, url, session) {
    const json = (status, obj) => send(res, status, JSON.stringify(obj), MIME['.json'], { 'Cache-Control': 'no-store' })
    const [name, ...rest] = route.slice(PLUGIN_PREFIX.length).split('/')
    const handle = Object.hasOwn(plugins, name) ? plugins[name] : null
    if (!handle) {
      access(req, res, 404, session?.name, 'plugin-unknown')
      return json(404, { error: 'no such plugin route' })
    }
    if (auth && !isAllowed(acl?.default ?? auth.access, session)) {
      access(req, res, session ? 403 : 401, session?.name, `plugin-${name}`)
      return json(session ? 403 : 401, { error: session ? 'forbidden' : 'unauthenticated' })
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      // The site's own host, found the way the sign-in callback finds it: the
      // configured public URL, else what the reverse proxy forwarded, else Host.
      let host = null
      let from = null
      try {
        host = new URL(originFor(req, auth)).host
      } catch {}
      try {
        from = new URL(req.headers.origin).host
      } catch {}
      if (!from || !host || from !== host) {
        access(req, res, 403, session?.name, `plugin-${name}-cross-origin`)
        return json(403, { error: 'cross-origin request refused' })
      }
    }
    const readBody = async (limit = PLUGIN_BODY_LIMIT) => {
      const chunks = []
      let size = 0
      for await (const c of req) {
        size += c.length
        if (size > limit) throw Object.assign(new Error('body too large'), { status: 413 })
        chunks.push(c)
      }
      return Buffer.concat(chunks)
    }
    // A page named by the browser -> its canonical route, or null when it is
    // not a page of the built site or this reader may not open it. A plugin
    // that keeps anything per page must go through this: the site-wide check
    // above admits a reader to the site, not to every page on it.
    const canRead = (page) => {
      let r = typeof page === 'string' ? page : ''
      if (!r.startsWith('/') || r.length > 512 || r.includes('\\') || r.includes('\0') || /(^|\/)\.\.?(\/|$)/.test(r)) return null
      r = r.replace(/\.html$/i, '').replace(/\/index$/, '/')
      if (r.length > 1) r = r.replace(/\/+$/, '')
      const file = resolveFile(dist, r)
      if (!file || !file.endsWith('.html')) return null
      if (auth && !accessRoutes(dist, r).every((x) => isAllowed(requirementFor(acl, x), session))) return null
      return r
    }
    try {
      await handle(req, res, { path: '/' + rest.join('/'), url, session, json, readBody, canRead })
      access(req, res, res.statusCode, session?.name, `plugin-${name}`)
    } catch (err) {
      if (!err?.status) console.error(err)
      if (!res.headersSent) json(err?.status || 500, { error: err?.status ? err.message : 'plugin error' })
    }
  }

  return async function handler(req, res) {
    try {
      const url = new URL(req.url, 'http://internal')
      let route = decodeURIComponent(url.pathname)
      // Strip the site base so ACL routes and dist paths are base-relative.
      if (base !== '/' && route.startsWith(base)) route = '/' + route.slice(base.length)
      if (base !== '/' && (route + '/') === base) route = '/'

      // Plugin routes are the only ones that accept anything but GET/HEAD.
      const isPluginRoute = route.startsWith(PLUGIN_PREFIX)
      if (!isPluginRoute && req.method !== 'GET' && req.method !== 'HEAD') {
        return send(res, 405, 'method not allowed')
      }

      const session = auth ? await identityOf(req) : null

      if (isPluginRoute) return await handlePlugin(req, res, route, url, session)

      // What plugins kept for the server at build time is never a file to fetch.
      // Judged by the file the route resolves to, so no spelling of the path
      // (case, doubled slashes, dot segments) gets around it.
      if (isPrivatePath(dist, route)) {
        access(req, res, 404, session?.name, 'private')
        return send(res, 404, 'not found')
      }

      if (auth && AUTH_ENDPOINTS.has(route.replace(/\/$/, ''))) {
        return await handleAuth(req, res, new URL(route.replace(/\/$/, '') + url.search, 'http://internal'), session)
      }

      // PDF export (docs/pdf-design.md). Handled here rather than resolved
      // against the dist: the document is assembled from built pages, and the
      // ACL check below is what stops a reader exporting a page they may not
      // read — so it must not be reachable as a file.
      if (route === '/pdf' || route === '/pdf/status') {
        return await handlePdf(req, res, route, url, session)
      }

      // The strictest requirement among the addresses this page answers to.
      const requirements = auth ? accessRoutes(dist, route).map((r) => requirementFor(acl, r)) : ['public']
      const requirement = requirements.find((r) => !isAllowed(r, session)) ?? requirements[0]
      if (!isAllowed(requirement, session)) {
        if (!session) {
          // Anonymous: browsers are sent to sign in; API-style callers get 401.
          if ((req.headers.accept || '').includes('application/json')) {
            access(req, res, 401, null)
            return send(res, 401, JSON.stringify({ error: 'unauthenticated' }), MIME['.json'])
          }
          access(req, res, 302, null, 'login-redirect')
          const returnTo = encodeURIComponent(url.pathname + url.search)
          return send(res, 302, '', 'text/plain', { Location: `${base}auth/login?returnTo=${returnTo}` })
        }
        access(req, res, 403, session.name)
        // Self-contained by necessity: this reader is denied the theme bundle
        // too, so a page built from it would arrive unstyled. See denied-page.mjs.
        return send(
          res,
          403,
          deniedPageHtml({
            siteTitle,
            base,
            user: session.name,
            roles: session.roles || [],
            required: requirement,
            // Offer "back to the site" only if the site root is somewhere this
            // reader can actually land. On a wholly gated site it is not, and
            // the link would come straight back to this page.
            homeAllowed: isAllowed(requirementFor(acl, '/'), session)
          }),
          'text/html; charset=utf-8',
          { 'Cache-Control': 'no-store' }
        )
      }

      const file = resolveFile(dist, route)
      if (!file) {
        access(req, res, 404, session?.name)
        const nf = resolveFile(dist, '/404')
        if (nf) return serveFile(res, nf, 404)
        return send(res, 404, 'not found')
      }
      access(req, res, 200, session?.name)
      return serveFile(res, file)
    } catch (err) {
      console.error(err)
      return send(res, 500, 'internal error')
    }
  }
}

// ------------------------------------------------------------------ entry ---

export async function serveSite(projectRoot, overrides = {}) {
  const cfg = loadConfig(projectRoot, overrides)
  const dist = cfg.build.out
  if (!fs.existsSync(path.join(dist, 'index.html'))) {
    throw new Error(`no built site at ${dist} — run \`mdbook build\` first (or pass --build)`)
  }

  const auth = cfg.auth
  let acl = null
  let codec = null
  if (auth) {
    const aclPath = path.join(dist, 'acl.json')
    acl = fs.existsSync(aclPath) ? JSON.parse(fs.readFileSync(aclPath, 'utf8')) : null
    if (!acl) {
      throw new Error(`auth is configured but ${aclPath} is missing — rebuild with this mdbook version`)
    }
    if (!auth.trustProxy && (!auth.issuer || !auth.clientId)) {
      throw new Error('auth requires issuer + clientId (or trustProxy) — set them in config or env (AUTH_OIDC_AUTHORITY, AUTH_OIDC_CLIENT_ID)')
    }
    let secret = auth.session.secret
    if (!secret) {
      secret = crypto.randomBytes(32).toString('hex')
      log(pc.yellow('auth: no session secret configured (AUTH_SESSION_SECRET) — using an ephemeral one; sessions reset on restart'))
    }
    codec = createSessionCodec(secret)
    log(
      auth.trustProxy
        ? `auth: trust-proxy mode (${auth.trustProxy.userHeader} / ${auth.trustProxy.rolesHeader})`
        : `auth: OIDC verify mode against ${auth.issuer} (client ${auth.clientId})`
    )
    log(`auth: default access "${Array.isArray(auth.access) ? auth.access.join(',') : auth.access}", ${Object.keys(acl.pages).length} protected page(s), ${acl.rules.length} rule(s)`)
  }

  if (cfg.pdf) {
    log(`pdf: export via ${pc.dim(cfg.pdf.server)} (theme ${cfg.pdf.theme}, scope [${cfg.pdf.scope.join(', ')}])`)
  }
  // A site's own plugins run from a copy that can reach mdbook's dependencies;
  // the project folder may be read-only, so the copy goes to the temp folder.
  const placed = cfg.plugins.some((p) => p.local)
    ? placeSitePlugins(cfg.plugins, fs.mkdtempSync(path.join(os.tmpdir(), 'mdbook-plugins-')))
    : cfg.plugins
  const plugins = await serveHandlers(await loadPlugins(placed), {
    base: cfg.site.base,
    log,
    dataDir: cfg.data,
    dist,
    auth: Boolean(auth)
  })
  if (Object.keys(plugins).length) log(`plugins: routes for ${Object.keys(plugins).join(', ')} under ${PLUGIN_PREFIX}`)
  const handler = createHandler({
    plugins,
    dist,
    base: cfg.site.base,
    acl,
    auth,
    codec,
    siteTitle: cfg.site.title,
    pdf: cfg.pdf,
    mdbookDir: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  })
  const server = http.createServer(handler)
  const port = overrides.port || 8080
  const host = overrides.host === true ? '0.0.0.0' : overrides.host || '127.0.0.1'
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, host, resolve)
  })
  log(pc.green(`serving ${dist} at http://${host}:${port}${cfg.site.base}`))
  return server
}
