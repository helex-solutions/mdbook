// Bibliography: `[@key]` citations resolved against a BibTeX file.
//
//   bibliography: references.bib          # .mdbook/config.yml
//
//   Standards differ [@bender2013; @hl7fhir, sec. 2].
//
// Each page numbers its citations in order of first use and gets a reference
// list appended under a "References" heading. The work happens on the markdown
// while staging, so the result is plain HTML in the page: it is searchable,
// prints, and reaches the PDF export with no client-side code.
//
// One style only (numeric, author–year–title entries). An unknown key is left
// exactly as written and reported at build time, so a typo is visible on the
// page and in the log rather than silently dropped.
import fs from 'node:fs'
import path from 'node:path'
import { mapProse } from './sanitize.mjs'

const esc = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

// LaTeX left in a BibTeX value -> plain text. Braces go entirely, which also
// keeps the value clear of Vue's `{{ }}` interpolation.
function clean(v) {
  return v
    .replace(/\\(["'`^~])\{?([A-Za-z])\}?/g, (m, acc, ch) => {
      const marks = { '"': '̈', "'": '́', '`': '̀', '^': '̂', '~': '̃' }
      return (ch + marks[acc]).normalize('NFC')
    })
    .replace(/\\([&%$#_])/g, '$1')
    .replace(/---/g, '—')
    .replace(/--/g, '–')
    .replace(/\\[A-Za-z]+\s*/g, '')
    .replace(/[{}\\]/g, '')
    .replace(/~/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

// Minimal BibTeX reader: @type{key, field = {value} | "value" | bare, …}.
// Returns Map(key -> { type, key, ...fields }). @comment/@string/@preamble are skipped.
export function parseBibtex(src) {
  const entries = new Map()
  let i = 0
  const n = src.length
  const ws = () => {
    while (i < n && /\s/.test(src[i])) i++
  }
  const balanced = (open, close) => {
    let depth = 0
    const start = i + 1
    for (; i < n; i++) {
      if (src[i] === '\\') i++
      else if (src[i] === open) depth++
      else if (src[i] === close && --depth === 0) return src.slice(start, i++)
    }
    return src.slice(start)
  }
  const quoted = () => {
    const start = ++i
    let depth = 0
    for (; i < n; i++) {
      if (src[i] === '\\') i++
      else if (src[i] === '{') depth++
      else if (src[i] === '}') depth--
      else if (src[i] === '"' && depth === 0) return src.slice(start, i++)
    }
    return src.slice(start)
  }
  while ((i = src.indexOf('@', i)) !== -1) {
    const head = /^@([A-Za-z]+)\s*([{(])/.exec(src.slice(i, i + 40))
    if (!head) {
      i++
      continue
    }
    const type = head[1].toLowerCase()
    i += head[0].length - 1
    if (['comment', 'string', 'preamble'].includes(type)) {
      balanced(src[i], src[i] === '{' ? '}' : ')')
      continue
    }
    const close = src[i] === '{' ? '}' : ')'
    i++
    ws()
    const keyEnd = src.slice(i).search(/[,\s})]/)
    const key = src.slice(i, i + keyEnd).trim()
    i += keyEnd
    const entry = { type, key }
    for (;;) {
      ws()
      if (src[i] === ',') {
        i++
        continue
      }
      if (i >= n || src[i] === close) {
        i++
        break
      }
      const name = /^[A-Za-z][\w-]*/.exec(src.slice(i, i + 60))
      if (!name) {
        i++
        continue
      }
      i += name[0].length
      ws()
      if (src[i] !== '=') continue
      i++
      let value = ''
      for (;;) {
        ws()
        if (src[i] === '{') value += balanced('{', '}')
        else if (src[i] === '"') value += quoted()
        else {
          const bare = /^[^,\s})#]+/.exec(src.slice(i, i + 200))
          if (!bare) break
          value += bare[0]
          i += bare[0].length
        }
        ws()
        if (src[i] !== '#') break
        i++
      }
      entry[name[0].toLowerCase()] = clean(value)
    }
    if (key) entries.set(key, entry)
  }
  return entries
}

// "Last, First Middle" or "First Middle Last" -> "Last, F. M."
function authorName(a) {
  a = a.trim()
  if (!a) return ''
  let last, first
  if (a.includes(',')) [last, first = ''] = a.split(',').map((s) => s.trim())
  else {
    const parts = a.split(/\s+/)
    last = parts.pop()
    first = parts.join(' ')
  }
  const initials = first
    .split(/[\s-]+/)
    .filter(Boolean)
    .map((p) => p[0].toUpperCase() + '.')
    .join(' ')
  return initials ? `${last}, ${initials}` : last
}

function authorList(raw) {
  const names = raw.split(/\s+and\s+/i).map(authorName).filter(Boolean)
  if (names.length > 6) return `${names.slice(0, 6).join('; ')} et al.`
  return names.join('; ')
}

// One reference as inline HTML.
export function formatEntry(e) {
  const parts = []
  const who = e.author ? authorList(e.author) : e.editor ? `${authorList(e.editor)} (ed.)` : e.organization || ''
  const head = [who, e.year ? `(${e.year})` : ''].filter(Boolean).join(' ')
  if (head) parts.push(esc(head))
  const container = e.journal || e.booktitle || ''
  if (e.title) parts.push(container ? esc(e.title) : `<em>${esc(e.title)}</em>`)
  if (container) {
    let c = `<em>${esc(container)}</em>`
    if (e.volume) c += `, ${esc(e.volume)}${e.number ? `(${esc(e.number)})` : ''}`
    if (e.pages) c += `, ${esc(e.pages)}`
    parts.push(c)
  }
  const pub = [e.publisher || e.institution || e.school || e.howpublished, e.address].filter(Boolean).join(', ')
  if (pub) parts.push(esc(pub))
  let html = parts.map((p) => p.replace(/\.$/, '')).join('. ')
  if (html) html += '.'
  const url = e.doi ? `https://doi.org/${e.doi.replace(/^https?:\/\/(dx\.)?doi\.org\//i, '')}` : e.url
  if (url && /^https?:\/\//i.test(url)) {
    html += ` <a href="${esc(url)}" target="_blank" rel="noopener">${esc(e.doi ? `doi:${url.slice(16)}` : url)}</a>`
  }
  return html
}

// Config value -> { file, title } with an absolute, existing file; null if unset.
export function loadBibliography(setting, projectRoot) {
  if (!setting) return null
  const file = typeof setting === 'string' ? setting : setting.file
  if (!file) throw new Error('bibliography: set a BibTeX file, e.g. `bibliography: references.bib`.')
  const found = [path.resolve(projectRoot, file), path.resolve(projectRoot, '.mdbook', file)].find((p) =>
    fs.existsSync(p)
  )
  if (!found) throw new Error(`bibliography: ${file} not found (looked in the project root and .mdbook/).`)
  return {
    file: found,
    title: (typeof setting === 'object' && setting.title) || 'References',
    entries: parseBibtex(fs.readFileSync(found, 'utf8'))
  }
}

const anchor = (key) => 'ref-' + key.replace(/[^A-Za-z0-9_-]/g, '-')

// `[@a]`, `[@a, p. 3]`, `[@a; @b]` — and not the text of a `[…](link)`.
const ITEM = String.raw`@[A-Za-z0-9_][\w:.\/-]*(?:,[^;\]]*)?`
const CITE_RE = new RegExp(String.raw`\[\s*(${ITEM}(?:\s*;\s*${ITEM})*)\s*\](?![(\[])`, 'g')

// Replace citations in one page and append its reference list.
// Returns { text, unknown: [keys] }.
export function applyBibliography(text, bib) {
  if (!bib || !text.includes('[@')) return { text, unknown: [] }
  const order = []
  const unknown = new Set()
  const out = mapProse(text, (prose) =>
    prose.replace(CITE_RE, (whole, body) => {
      const items = body.split(';').map((s) => {
        const m = /^\s*@([^,\s]+)\s*(?:,\s*(.*))?$/s.exec(s)
        return { key: m[1].replace(/[.:]$/, ''), locator: (m[2] || '').trim() }
      })
      const missing = items.filter((it) => !bib.entries.has(it.key))
      if (missing.length) {
        for (const it of missing) unknown.add(it.key)
        return whole
      }
      const cites = items.map((it) => {
        if (!order.includes(it.key)) order.push(it.key)
        const no = order.indexOf(it.key) + 1
        return `<a href="#${anchor(it.key)}">${no}</a>${it.locator ? `, ${esc(it.locator)}` : ''}`
      })
      return `<span class="mdbook-cite">[${cites.join('; ')}]</span>`
    })
  )
  if (!order.length) return { text, unknown: [...unknown] }
  const list = order
    .map((key) => `<li id="${anchor(key)}">${formatEntry(bib.entries.get(key))}</li>`)
    .join('\n')
  const block = `<ol class="mdbook-references">\n${list}\n</ol>`
  // A page that already has a heading with the bibliography's title gets the
  // list under that heading — a second heading of the same name would only
  // repeat it. No explicit id on ours: the page may own `#references` already.
  const title = bib.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const own = new RegExp(`^(#{1,6})[ \\t]+${title}[ \\t]*(\\{[^}\\n]*\\})?[ \\t]*$`, 'im')
  let placed = false
  const body = mapProse(out, (prose) =>
    placed ? prose : prose.replace(own, (heading) => ((placed = true), `${heading}\n\n${block}\n`))
  )
  return {
    text: placed ? body : `${out.trimEnd()}\n\n## ${bib.title}\n\n${block}\n`,
    unknown: [...unknown]
  }
}
