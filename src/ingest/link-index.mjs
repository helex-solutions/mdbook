// Page-to-page link index: which page links to which, resolved at build time.
//
// Two things are built from it, both opt-in through the `links:` config:
//   - backlinks — "Linked from", the pages whose text links to this one;
//   - graph     — the page's neighbourhood: itself, what it links to, what links
//                 to it, and the links among those neighbours.
//
// Both are written into the page's own frontmatter, so a page carries only its
// neighbourhood (a 2,000-page site never ships one global graph) and the data
// is gated exactly as the page is.
//
// Access: a neighbour's title appears on another page, so it must not appear on
// a page whose readers could not open the neighbour. A neighbour is listed only
// when it is public or carries the very same access rule as the page showing it
// — the conservative reading; a reader may miss a link, never see a gated title.
import path from 'node:path'
import { mapProse } from './sanitize.mjs'
import { raisedInMarkdown } from '../raised.mjs'

// [text](href) but NOT ![alt](src).
const LINK_RE = /(?<!!)\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g
const EXTERNAL = /^([a-z][a-z0-9+.-]*:|#|\/\/)/i
const FM_RE = /^---\s*\n[\s\S]*?\n---\s*\n?/

const isPage = (f) => f.dest?.endsWith('.md') && !f.redirect && !f.pdf

// Clean route for a staged content path ('guide/index.md' -> '/guide/').
export function linkOf(dest) {
  return '/' + dest.replace(/(^|\/)index\.md$/i, '$1').replace(/\.md$/i, '')
}

// A page's label: its own title, else the first H1, else the file name.
function titleOf(f, text) {
  if (f.title) return raisedInMarkdown(f.title)
  const h1 = text.replace(FM_RE, '').match(/^#\s+(.+?)\s*(?:\{[^}]*\})?\s*$/m)
  if (h1) return raisedInMarkdown(h1[1].replace(/[*_`]/g, '')).trim()
  const base = path.posix.basename(f.dest, '.md')
  return base === 'index' ? path.posix.basename(path.posix.dirname(f.dest)) || 'Home' : base
}

// Resolve one href written on page `from` to a staged dest, or null.
export function resolveHref(href, from, { dests, slugs, base }) {
  if (href.startsWith('page:')) {
    const slug = href.slice(5).split(/[?#]/)[0].split('/').pop()
    const hits = slugs.get(`${from.lang || ''}\0${slug}`) || []
    return (hits.find((f) => (f.mount ?? null) === (from.mount ?? null)) || hits[0])?.dest || null
  }
  if (EXTERNAL.test(href)) return null
  let p = decodeURI(href.split(/[?#]/)[0])
  if (!p) return null
  if (p.startsWith('/')) {
    if (base && base !== '/' && p.startsWith(base)) p = p.slice(base.length - 1)
    p = p.slice(1)
  } else {
    p = path.posix.join(path.posix.dirname(from.dest), p)
  }
  p = path.posix.normalize(p).replace(/^\.\/?/, '')
  if (p.startsWith('..')) return null
  const stem = p.replace(/\/$/, '').replace(/\.(md|html)$/i, '')
  const candidates = [
    stem.replace(/(^|\/)(README|index)$/i, '$1index') + '.md',
    `${stem}.md`,
    stem ? `${stem}/index.md` : 'index.md'
  ]
  return candidates.find((c) => dests.has(c)) || null
}

// Build the index. `readText(f)` returns a page's markdown; `accessOf(f, text)`
// its effective access ('public', 'authenticated', or a role list).
export function buildLinkIndex(contentFiles, { readText, accessOf = () => 'public', base = '/' } = {}) {
  const pages = contentFiles.filter(isPage)
  const dests = new Set(pages.map((f) => f.dest))
  const slugs = new Map()
  for (const f of pages) {
    const key = `${f.lang || ''}\0${path.posix.basename(f.dest, '.md')}`
    if (!slugs.has(key)) slugs.set(key, [])
    slugs.get(key).push(f)
  }
  const index = new Map()
  for (const f of pages) {
    const text = readText(f) || ''
    const out = new Set()
    // Links inside code are examples, not references.
    mapProse(text.replace(FM_RE, ''), (prose) => {
      for (const m of prose.matchAll(LINK_RE)) {
        const to = resolveHref(m[1], f, { dests, slugs, base })
        if (to && to !== f.dest) out.add(to)
      }
      return prose
    })
    index.set(f.dest, {
      dest: f.dest,
      title: titleOf(f, text),
      access: accessOf(f, text) || 'public',
      out,
      in: new Set()
    })
  }
  for (const node of index.values()) for (const to of node.out) index.get(to)?.in.add(node.dest)
  return index
}

const sameAccess = (a, b) =>
  JSON.stringify(Array.isArray(a) ? [...a].sort() : a) === JSON.stringify(Array.isArray(b) ? [...b].sort() : b)

// May `other`'s title be shown on `page`?
export function visibleOn(other, page) {
  return other.access === 'public' || sameAccess(other.access, page.access)
}

const byTitle = (a, b) => a.title.localeCompare(b.title)

// "Linked from" for one page: [{ text, link }].
export function backlinksFor(dest, index) {
  const page = index.get(dest)
  if (!page) return []
  return [...page.in]
    .map((d) => index.get(d))
    .filter((n) => n && visibleOn(n, page))
    .sort(byTitle)
    .map((n) => ({ text: n.title, link: linkOf(n.dest) }))
}

// The page's neighbourhood: { nodes: [{ text, link, rel }], edges: [[from, to]],
// more }. Node 0 is the page itself; `rel` is 'self' | 'out' | 'in' | 'both';
// edges are index pairs, directed. `more` counts neighbours left out by `max`.
// Returns null for a page with no visible neighbours.
export function graphFor(dest, index, { max = 24 } = {}) {
  const page = index.get(dest)
  if (!page) return null
  const all = [...new Set([...page.out, ...page.in])]
    .map((d) => index.get(d))
    .filter((n) => n && visibleOn(n, page))
    .sort(byTitle)
  if (!all.length) return null
  const shown = all.slice(0, max)
  const members = [page, ...shown]
  const at = new Map(members.map((n, i) => [n.dest, i]))
  const rel = (n) => (page.out.has(n.dest) ? (page.in.has(n.dest) ? 'both' : 'out') : 'in')
  const edges = []
  for (const n of members) {
    for (const to of n.out) if (at.has(to)) edges.push([at.get(n.dest), at.get(to)])
  }
  return {
    nodes: members.map((n, i) => ({ text: n.title, link: linkOf(n.dest), rel: i ? rel(n) : 'self' })),
    edges,
    ...(all.length > shown.length ? { more: all.length - shown.length } : {})
  }
}
