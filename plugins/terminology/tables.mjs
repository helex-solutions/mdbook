// Concept tables for `{{csc:…}}` / `{{vsc:…}}` includes, fetched from a FHIR
// terminology server while the site is built.
//
//   {{csc:code|version; properties=display,code; langs=en; limit=10}}
//   {{vsc:code|version; properties=display,code; langs=en; limit=10}}
//
// Standard FHIR, by resource id:
//   vsc -> GET {server}/ValueSet/{code}/$expand?count=N&includeDesignations=true
//          -> expansion.contains[]
//   csc -> GET {server}/CodeSystem/{code}  (its concept[], so content=complete)
//
// An include the server cannot answer is left as written, so the page shows the
// card naming it, and the build says which one and why.
import fs from 'node:fs'

const CSC_RE = /\{\{\s*csc\s*:\s*([^};]+?)\s*(?:;\s*(.*?))?\s*\}\}/g
const VSC_RE = /\{\{\s*vsc\s*:\s*([^};]+?)\s*(?:;\s*(.*?))?\s*\}\}/g

function parseParams(s) {
  const out = {}
  for (const part of (s || '').split(';')) {
    const [k, v] = part.split('=').map((x) => x?.trim())
    if (k) out[k] = v ?? ''
  }
  return out
}

// { data } or { error: why }, for the build log.
async function fetchJson(url, timeoutMs = 20000) {
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetch(url, { headers: { Accept: 'application/fhir+json' }, signal: ctrl.signal })
    if (!res.ok) return { error: `${url} answered ${res.status}` }
    return { data: await res.json() }
  } catch (e) {
    return { error: `${url}: ${e?.name === 'AbortError' ? `no answer in ${timeoutMs / 1000} s` : e?.message || e}` }
  } finally {
    clearTimeout(t)
  }
}

const esc = (s) =>
  String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])

// Value of one property column for a concept/expansion item.
function cellValue(item, prop, langs) {
  if (prop === 'code') return item.code || ''
  const designations = item.designation || []
  const byLang = (ds) => (langs?.length ? ds.filter((d) => langs.includes(d.language)) : ds)
  if (prop === 'display') {
    const disp = byLang(designations.filter((d) => d.use?.code === 'display')).map((d) => d.value)
    return (disp.length ? [...new Set(disp)] : [item.display]).filter(Boolean).join(' / ')
  }
  if (prop === 'definition') return item.definition || ''
  // other property: a designation with that use, else a concept.property
  const dz = byLang(designations.filter((d) => d.use?.code === prop)).map((d) => d.value)
  if (dz.length) return [...new Set(dz)].join(' / ')
  const pv = (item.property || []).find((p) => p.code === prop)
  if (pv) return pv.valueString ?? pv.valueCode ?? pv.valueBoolean ?? pv.valueInteger ?? ''
  return ''
}

function renderTable(kind, code, items, properties, langs) {
  const cols = properties.length ? properties : ['code', 'display']
  const head = cols.map((c) => `<th>${esc(c)}</th>`).join('')
  const rows = items
    .map((it) => `<tr>${cols.map((c) => `<td>${esc(cellValue(it, c, langs))}</td>`).join('')}</tr>`)
    .join('')
  return (
    `<div class="mdbook-concept-matrix" data-kind="${kind}" data-code="${esc(code)}">` +
    `<table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table>` +
    `</div>`
  )
}

// One include: { html } or { error }.
async function expandOne(kind, code, params, server) {
  const limit = Number(params.limit) || 50
  const properties = (params.properties || 'code,display').split(',').map((s) => s.trim())
  const langs = params.langs ? params.langs.split(',').map((s) => s.trim()) : []
  const url =
    kind === 'vsc'
      ? `${server}/ValueSet/${encodeURIComponent(code)}/$expand?count=${limit}&includeDesignations=true`
      : `${server}/CodeSystem/${encodeURIComponent(code)}`
  const { data, error } = await fetchJson(url)
  if (error) return { error }
  const items = (kind === 'vsc' ? data?.expansion?.contains : data?.concept)?.slice(0, limit)
  if (!items?.length) {
    return { error: kind === 'vsc' ? `${url} has no concepts in its expansion` : `${url} lists no concepts (content is not "complete"?)` }
  }
  return { html: renderTable(kind, code, items, properties, langs) }
}

const RULES = [['csc', CSC_RE], ['vsc', VSC_RE]]
const keyOf = (kind, idv, paramStr) => `${kind}:${idv}:${paramStr || ''}`

// Fill the includes of the given Markdown files in place. Only prose is filled: a
// code block or inline code that shows an include is documenting it, and keeps
// it as written. `mapProse(text, fn)` runs fn over the prose of text (it is
// synchronous, so everything is fetched first). `warn(msg)` reports, and `name(file)`
// says how a file is called in a report. Returns how many includes were filled.
export async function fillTables(files, server, { mapProse, warn = () => {}, name = (f) => f }) {
  server = String(server).replace(/\/$/, '')
  const cache = new Map()
  let filled = 0
  for (const file of files) {
    let text = fs.readFileSync(file, 'utf8')
    if (!/\{\{\s*(csc|vsc)\s*:/.test(text)) continue

    const prose = []
    mapProse(text, (s) => (prose.push(s), s))
    for (const [kind, RE] of RULES) {
      for (const [whole, idv, paramStr] of prose.flatMap((s) => [...s.matchAll(RE)])) {
        const key = keyOf(kind, idv, paramStr)
        if (!cache.has(key)) {
          const code = idv.split('|')[0].trim()
          cache.set(key, await expandOne(kind, code, parseParams(paramStr), server))
        }
        const got = cache.get(key)
        if (got.error) warn(`${name(file)}: ${whole} was not filled: ${got.error}`)
      }
    }
    let changed = false
    text = mapProse(text, (s) => {
      for (const [kind, RE] of RULES) {
        s = s.replace(RE, (whole, idv, paramStr) => {
          const html = cache.get(keyOf(kind, idv, paramStr))?.html
          if (!html) return whole
          changed = true
          filled++
          return html
        })
      }
      return s
    })
    if (changed) fs.writeFileSync(file, text)
  }
  return filled
}
