// wikilinks: [[Page]] links, as notes tools write them.
//
//   [[Status codes]]                 a link to the page of that name
//   [[Status codes|the codes]]       with its own label
//   [[Status codes#Client errors]]   to a heading on it
//   [[#Summary]]                     to a heading on this page
//
// A name matches a page by its file name or its title, ignoring case and the
// difference between spaces, dashes and underscores; `[[folder/name]]` narrows
// it to a folder. Among several pages of one name, the one in the same language
// and nearest folder wins.
//
// Each link is rewritten into an ordinary Markdown link while the site is
// staged — before anything else reads the page. "Linked from" and the link
// graph therefore count it as they count any other link.
//
// The label is what the author wrote, never the target's title: a title is only
// used to FIND a page, so the title of a page a reader may not open is not
// printed on one they may.
//
// A name that matches no page is left as written and reported at build time.
// `![[embeds]]` are not supported and are left as written. Links in code are
// left alone.

const norm = (s) =>
  String(s)
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\.md$/, '')
    .replace(/[\s_-]+/g, '-')
    .replace(/^-+|-+$/g, '')

// A heading's anchor, made exactly the way the site makes heading ids
// (VitePress's slugify): punctuation becomes a dash, and an id never starts
// with a digit.
export const anchorOf = (heading) =>
  String(heading)
    .replace(/`/g, '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u0000-\u001f]/g, '')
    .replace(/[\s~`!@#$%^&*()\-_+=[\]{}|\\;:"'“”‘’<>,.?/]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/^(\d)/, '_$1')
    .toLowerCase()

const dirOf = (dest) => (dest.includes('/') ? dest.slice(0, dest.lastIndexOf('/')) : '')

// How many leading folders two paths share: the tie-break for equal names.
function closeness(a, b) {
  const x = dirOf(a).split('/')
  const y = dirOf(b).split('/')
  let n = 0
  while (n < x.length && n < y.length && x[n] === y[n]) n++
  return n
}

// pages: [{ dest, link, names: [...], lang, mount }] -> lookup function.
export function makeResolver(pages) {
  const byName = new Map()
  for (const p of pages) {
    for (const name of new Set(p.names.map(norm).filter(Boolean))) {
      if (!byName.has(name)) byName.set(name, [])
      byName.get(name).push(p)
    }
  }
  return (target, from) => {
    const parts = String(target).trim().replace(/^\/+/, '').split('/')
    const name = norm(parts.pop())
    const folder = parts.map(norm).join('/')
    let hits = byName.get(name) || []
    if (folder) {
      hits = hits.filter((p) => {
        const dir = dirOf(p.dest).split('/').map(norm).join('/')
        const own = norm(p.dest.split('/').pop()) === 'index' ? dirOf(dir) : dir
        return dir === folder || dir.endsWith('/' + folder) || own === folder || own.endsWith('/' + folder)
      })
    }
    if (!hits.length) return null
    const score = (p) =>
      ((p.lang || '') === (from.lang || '') ? 1000 : 0) +
      ((p.mount ?? null) === (from.mount ?? null) ? 100 : 0) +
      closeness(p.dest, from.dest)
    return [...hits].sort((a, b) => score(b) - score(a) || a.dest.localeCompare(b.dest))[0]
  }
}

// Not preceded by `!` (an embed) or `\`; no brackets or newlines inside.
const WIKI = /(?<![!\\])\[\[([^\[\]\n]+?)\]\]/g
const CODE = /```[\s\S]*?```|~~~[\s\S]*?~~~|``[\s\S]*?``|`[^`\n]*`/g

function mapProse(text, fn) {
  let out = ''
  let last = 0
  for (const m of text.matchAll(CODE)) {
    out += fn(text.slice(last, m.index)) + m[0]
    last = m.index + m[0].length
  }
  return out + fn(text.slice(last))
}

const escLabel = (s) => s.replace(/([\[\]])/g, '\\$1')

// Rewrite one page's wikilinks. Returns the new text; calls warn(name) for
// each name that matches no page.
export function rewrite(text, from, resolve, warn = () => {}) {
  if (!text.includes('[[')) return text
  return mapProse(text, (prose) =>
    prose.replace(WIKI, (whole, inner) => {
      // `\|` is how a pipe is written inside a table cell.
      const cut = inner.search(/\\?\|/)
      const target = (cut === -1 ? inner : inner.slice(0, cut)).trim()
      const label = cut === -1 ? '' : inner.slice(cut).replace(/^\\?\|/, '').trim()
      const hash = target.indexOf('#')
      const name = (hash === -1 ? target : target.slice(0, hash)).trim()
      const heading = hash === -1 ? '' : target.slice(hash + 1).trim()
      const anchor = heading ? `#${anchorOf(heading)}` : ''
      if (!name) {
        if (!heading) return whole
        return `[${escLabel(label || heading)}](${anchor})`
      }
      const page = resolve(name, from)
      if (!page) {
        warn(name)
        return whole
      }
      // Of `folder/name` only the name is shown.
      const bare = name.replace(/^.*\//, '')
      const shown = label || (heading ? `${bare} › ${heading}` : bare)
      return `[${escLabel(shown)}](${page.link}${anchor})`
    })
  )
}

export default {
  name: 'wikilinks',

  // content(text, ctx): the page's Markdown (without frontmatter) at staging.
  content(text, ctx) {
    ctx.shared.resolve ||= makeResolver(ctx.pages)
    return rewrite(text, ctx.page, ctx.shared.resolve, (name) =>
      ctx.warn(`[[${name}]] did not resolve to a page`)
    )
  }
}
