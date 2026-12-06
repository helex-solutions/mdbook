// Browser side of http-run: wires the Run button of each ```http run block.
// Nothing is sent until the reader clicks. Everything from the response is
// written with textContent, never as markup.
import './http-run.css'
import { parseRequest } from './request.mjs'

const MAX_SHOWN = 200 * 1024

function el(tag, cls, text) {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text != null) n.textContent = text
  return n
}

function pretty(body, type) {
  if (/json/i.test(type || '') || /^\s*[[{]/.test(body)) {
    try {
      return JSON.stringify(JSON.parse(body), null, 2)
    } catch {}
  }
  return body
}

// A copy button for the response body, in the style of the code-block one.
// Copies the body as shown (indented JSON, and cut where the display is cut).
function copyButton(text) {
  const btn = el('button', 'mdbook-http-run-copy')
  btn.type = 'button'
  btn.title = 'Copy response'
  btn.setAttribute('aria-label', 'Copy response')
  let timer
  btn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      // No clipboard permission (or an insecure page): fall back to a selection copy.
      const ta = el('textarea')
      ta.value = text
      ta.style.cssText = 'position:fixed;opacity:0'
      document.body.append(ta)
      ta.select()
      document.execCommand('copy')
      ta.remove()
    }
    btn.classList.add('is-copied')
    clearTimeout(timer)
    timer = setTimeout(() => btn.classList.remove('is-copied'), 2000)
  })
  return btn
}

// Through the site's server, for an origin the site allowed. Returns null when
// there is no such route (a static host, or the preview server).
async function viaProxy(req, base) {
  let res
  try {
    res = await fetch(`${base}_plugin/http-run/proxy`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(req)
    })
  } catch {
    return null
  }
  if (!(res.headers.get('content-type') || '').includes('json')) return null
  const data = await res.json().catch(() => null)
  if (!data) return null
  if (res.status === 404 || res.status === 405) return null
  if (!res.ok) throw new Error(data.error || `proxy refused (${res.status})`)
  return { ...data, via: 'server' }
}

async function direct(req) {
  const started = performance.now()
  const res = await fetch(req.url, {
    method: req.method,
    headers: req.headers,
    body: req.method === 'GET' || req.method === 'HEAD' ? undefined : (req.body ?? undefined),
    // The reader's cookies for the target are never sent.
    credentials: 'omit',
    mode: 'cors'
  })
  const body = await res.text()
  const headers = {}
  res.headers.forEach((v, k) => (headers[k] = v))
  return { status: res.status, statusText: res.statusText, headers, body, ms: Math.round(performance.now() - started), via: 'browser' }
}

async function run(block, { options, base }) {
  const btn = block.querySelector('.mdbook-http-run-btn')
  const status = block.querySelector('.mdbook-http-run-status')
  const out = block.querySelector('.mdbook-http-run-out')
  const req = parseRequest(decodeURIComponent(block.dataset.request || ''))
  out.replaceChildren()
  out.hidden = true
  status.className = 'mdbook-http-run-status'
  if (!req) {
    status.textContent = 'Not a request: the first line must be METHOD URL.'
    status.classList.add('is-error')
    return
  }
  let target
  try {
    target = new URL(req.url, location.href)
  } catch {
    status.textContent = 'Invalid URL.'
    status.classList.add('is-error')
    return
  }
  if (!/^https?:$/.test(target.protocol)) {
    status.textContent = 'Only http and https requests can be run.'
    status.classList.add('is-error')
    return
  }
  req.url = target.href
  btn.disabled = true
  status.textContent = 'Running…'
  try {
    // Through the server only for an origin and a method the site allowed there.
    const useProxy =
      (options.proxy || []).includes(target.origin) && (options.proxyMethods || []).includes(req.method)
    const r = (useProxy && (await viaProxy(req, base))) || (await direct(req))
    status.textContent = `${r.status} ${r.statusText || ''}`.trim() + ` · ${r.ms} ms · via ${r.via}`
    status.classList.add(r.status >= 400 ? 'is-error' : r.status >= 300 ? 'is-warn' : 'is-ok')
    const names = Object.keys(r.headers || {}).sort()
    if (names.length) {
      const d = el('details', 'mdbook-http-run-headers')
      d.append(el('summary', null, `Response headers (${names.length})`))
      d.append(el('pre', null, names.map((k) => `${k}: ${r.headers[k]}`).join('\n')))
      out.append(d)
    }
    let body = pretty(r.body || '', r.headers?.['content-type'])
    let note = r.truncated ? 'Response cut at 1 MB by the server.' : ''
    if (body.length > MAX_SHOWN) {
      body = body.slice(0, MAX_SHOWN)
      note = 'Only the first 200 KB are shown.'
    }
    const wrap = el('div', 'mdbook-http-run-response')
    wrap.append(el('pre', 'mdbook-http-run-body', body || '(empty body)'))
    if (body) wrap.append(copyButton(body))
    out.append(wrap)
    if (note) out.append(el('p', 'mdbook-http-run-note', note))
    out.hidden = false
  } catch (e) {
    // A browser reports a refused cross-origin call and an unreachable host the same way.
    status.textContent =
      e instanceof TypeError
        ? 'No response. The server is unreachable, or it does not allow calls from this site (CORS).'
        : String(e?.message || e)
    status.classList.add('is-error')
  } finally {
    btn.disabled = false
  }
}

export default {
  onPage(ctx) {
    document.querySelectorAll('.mdbook-http-run:not([data-ready])').forEach((block) => {
      block.dataset.ready = ''
      block.querySelector('.mdbook-http-run-btn')?.addEventListener('click', () => run(block, ctx))
    })
  }
}
