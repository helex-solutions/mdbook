// Prerequisites: what to read before a page. A page names them in its
// frontmatter, by page name (its title, file name or an alias) or by link:
//
//   prerequisites:
//     - Sampling theorem
//     - "[[Aliasing]]"
//     - ../basics/units.md
//
// Resolved when the site is built, in the page's own language and space. Each
// page then carries, in its frontmatter as `prerequisiteLinks`:
//   before  the pages it names, in its own order;
//   path    everything to read first, prerequisites of prerequisites included,
//           in an order that puts each page after what it needs (only when it
//           is longer than `before`);
//   next    the pages that name this one.
//
// Titles follow the rule of "Linked from": a page is named on another only if
// it is public or under exactly the same access rule (see visibleOn). A name
// that matches no page, a page naming itself, and a circle of prerequisites
// are reported; none of them stops the build or loops.
import path from 'node:path'
import yaml from 'js-yaml'
import { resolveHref, visibleOn, linkOf } from './link-index.mjs'
import { raisedInMarkdown } from '../raised.mjs'

export const MAX_PATH = 50
const FM = /^---\r?\n([\s\S]*?)\r?\n---/

// The names listed under `prerequisites:`; `[[Name]]` is read as Name.
export function readPrerequisites(text) {
  const fm = FM.exec(text || '')
  if (!fm || !/^prerequisites\s*:/m.test(fm[1])) return []
  let v
  try {
    v = yaml.load(fm[1])?.prerequisites
  } catch {
    return []
  }
  const list = Array.isArray(v) ? v.flat(2) : v == null ? [] : [v]
  return list
    .map((x) => String(x ?? '').trim().replace(/^\[\[(.*)\]\]$/, '$1').split('|')[0].trim())
    .filter(Boolean)
}

const norm = (s) => String(s).normalize('NFC').toLowerCase().replace(/[\s_-]+/g, ' ').trim()
const looksLikePath = (s) => /\.md(#.*)?$/i.test(s) || s.startsWith('/') || s.startsWith('./') || s.startsWith('../')

// pages: [{ dest, lang, mount, names, aliases, access }] (the build's page list).
// readText(dest): the page's source, frontmatter included.
// Returns { of(dest) -> { before, path?, next } | null, warnings: [] }.
export function buildPrerequisites(pages, { readText, base = '/' } = {}) {
  const warnings = []
  const byDest = new Map(pages.map((p) => [p.dest, p]))
  const wants = new Map()
  for (const p of pages) {
    const list = readPrerequisites(readText(p.dest))
    if (list.length) wants.set(p.dest, list)
  }
  if (!wants.size) return { of: () => null, warnings }

  const dests = new Set(byDest.keys())
  const slugs = new Map()
  for (const p of pages) {
    const key = `${p.lang || ''}\0${path.posix.basename(p.dest, '.md')}`
    if (!slugs.has(key)) slugs.set(key, [])
    slugs.get(key).push(p)
  }
  // Every name and alias, per language.
  const named = new Map()
  for (const p of pages) {
    for (const n of new Set([...(p.names || []), ...(p.aliases || [])].map(norm))) {
      const key = `${p.lang || ''}\0${n}`
      if (!named.has(key)) named.set(key, [])
      named.get(key).push(p)
    }
  }
  const resolve = (raw, from) => {
    if (looksLikePath(raw)) {
      const to = resolveHref(raw, from, { dests, slugs, base })
      return to ? byDest.get(to) : null
    }
    const hits = named.get(`${from.lang || ''}\0${norm(raw)}`) || []
    const same = hits.filter((p) => (p.mount ?? null) === (from.mount ?? null))
    const pick = same.length ? same : hits
    if (pick.length > 1) warnings.push(`${from.dest}: prerequisite "${raw}" names ${pick.length} pages; ${pick[0].dest} is used`)
    return pick[0] || null
  }

  const before = new Map()
  for (const [dest, list] of wants) {
    const from = byDest.get(dest)
    const out = []
    for (const raw of list) {
      const to = resolve(raw, from)
      if (!to) warnings.push(`${dest}: prerequisite "${raw}" matches no page`)
      else if (to.dest === dest) warnings.push(`${dest}: lists itself as a prerequisite`)
      else if (!out.includes(to.dest)) out.push(to.dest)
    }
    if (out.length) before.set(dest, out)
  }

  // A circle is reported once, and broken where it was found.
  const reported = new Set()
  const pathOf = (dest) => {
    const order = []
    const done = new Set()
    const visit = (d, stack) => {
      if (done.has(d) || order.length >= MAX_PATH) return
      if (stack.includes(d)) {
        const ring = [...stack.slice(stack.indexOf(d)), d]
        const key = [...new Set(ring)].sort().join('\0')
        if (!reported.has(key)) {
          reported.add(key)
          warnings.push(`prerequisites go round in a circle: ${ring.join(' → ')}`)
        }
        return
      }
      for (const n of before.get(d) || []) visit(n, [...stack, d])
      done.add(d)
      if (d !== dest) order.push(d)
    }
    visit(dest, [])
    return order
  }

  const next = new Map()
  for (const [dest, list] of before) for (const to of list) (next.get(to) || next.set(to, []).get(to)).push(dest)

  const titleOf = (p) => raisedInMarkdown(p.names?.[0] || '') || path.posix.basename(p.dest, '.md')
  const shown = (page) => (d) => {
    const other = byDest.get(d)
    return other && visibleOn({ access: other.access || 'public' }, { access: page.access || 'public' })
  }
  const entry = (d) => ({ text: titleOf(byDest.get(d)), link: linkOf(d) })

  const cache = new Map()
  const of = (dest) => {
    if (cache.has(dest)) return cache.get(dest)
    const page = byDest.get(dest)
    let result = null
    if (page && (before.has(dest) || next.has(dest))) {
      const ok = shown(page)
      const own = (before.get(dest) || []).filter(ok)
      const all = before.has(dest) ? pathOf(dest).filter(ok) : []
      const after = (next.get(dest) || []).filter(ok).map(entry).sort((a, b) => a.text.localeCompare(b.text))
      result = {
        ...(own.length ? { before: own.map(entry) } : {}),
        ...(all.length > own.length ? { path: all.map(entry) } : {}),
        ...(after.length ? { next: after } : {})
      }
      if (!Object.keys(result).length) result = null
    }
    cache.set(dest, result)
    return result
  }
  // Every circle is found now, so the warnings are complete before any page is written.
  for (const dest of before.keys()) of(dest)
  return { of, warnings }
}
