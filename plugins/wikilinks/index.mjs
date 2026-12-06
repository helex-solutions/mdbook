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
// Links in code are left alone.
//
// Aliases. A page may answer to more names, listed in its frontmatter:
//
//   ---
//   aliases: [HTTP verbs, verbs]
//   ---
//
// A page's own name always wins over another page's alias of the same
// spelling; the build reports the clash.
//
// Embeds. `![[Page]]` on a line of its own shows that page's text here, under
// a link to it; `![[Page#Heading]]` shows one section.
//   - The text is copied while the site is built. It is copied only when
//     everyone who may read THIS page may read THAT one; otherwise the line
//     becomes a plain link and the build says so.
//   - Headings of the embedded text become bold lines, so the page's own
//     outline and heading ids stay its own.
//   - Relative links and images in it are re-pointed from this page.
//   - An embed inside an embedded page is followed, three levels deep; a page
//     that would contain itself is not.
//   - `![[…]]` inside a sentence, a table or a list is left as written.
//
// Images. `![[wave.png]]` shows an image, anywhere in a line:
//   ![[wave.png]]               found by its file name anywhere in the project,
//                               the copy nearest the page first
//   ![[img/wave.png]]           or by its path, from the page
//   ![[wave.png|300]]           300 pixels wide (`300x200`: wide and high)
//   ![[wave.png|A sine wave]]   with that text for readers who cannot see it
// It becomes an ordinary Markdown image, which the build copies into the site.
// An image under a stricter access rule than the page is not shown, and the
// build says so.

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

// pages: [{ dest, link, names: [...], aliases?: [...], lang, mount }] -> lookup
// function. `clash(alias, owner, page)` is called for an alias that is also
// another page's name.
export function makeResolver(pages, clash = () => {}) {
  const index = (key) => {
    const map = new Map()
    for (const p of pages) {
      for (const name of new Set((p[key] || []).map(norm).filter(Boolean))) {
        if (!map.has(name)) map.set(name, [])
        map.get(name).push(p)
      }
    }
    return map
  }
  const byName = index('names')
  const byAlias = index('aliases')
  for (const [alias, owners] of byAlias) {
    const named = (byName.get(alias) || []).filter((p) => !owners.includes(p))
    if (named.length) clash(alias, owners[0], named[0])
  }
  return (target, from) => {
    const parts = String(target).trim().replace(/^\/+/, '').split('/')
    const name = norm(parts.pop())
    const folder = parts.map(norm).join('/')
    // A page's own name first; an alias only where no page is called that.
    let hits = byName.get(name) || byAlias.get(name) || []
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

const IMAGE_EMBED = /!\[\[([^\[\]\n|#]+?\.(?:png|jpe?g|gif|svg|webp|avif|bmp|ico))(?:\|([^\[\]\n]*))?\]\]/gi
const SIZE = /^(\d{1,5})(?:x(\d{1,5}))?$/

// `![[wave.png|…]]` -> `![alt](./img/wave.png){width=…}`, seen from page `from`.
export function embedImages(text, from, io) {
  if (!text.includes('![[') || !io.findFile) return text
  return mapProse(text, (prose) =>
    prose.replace(IMAGE_EMBED, (written, name, opts = '') => {
      let alt = ''
      let size = null
      for (const part of opts.split('|').map((x) => x.trim()).filter(Boolean)) {
        const m = SIZE.exec(part)
        if (m) size = m
        else alt = part
      }
      const shown = (alt || name.replace(/^.*\//, '')).replace(/[[\]*_`]/g, '')
      const file = io.findFile(name.trim(), from.dest)
      if (!file) {
        io.warn(`${written} did not resolve to a file`)
        return `*${shown}*`
      }
      if (!file.allowed) {
        io.warn(`${written} is under a stricter access rule than this page; it is not shown`)
        return `*${shown}*`
      }
      const attrs = size ? `{width=${size[1]}${size[2] ? ` height=${size[2]}` : ''}}` : ''
      return `![${alt.replace(/[[\]]/g, '')}](${file.url})${attrs}`
    })
  )
}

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

// ------------------------------------------------------------------ embeds ---

export const EMBED_DEPTH = 3
const EMBED_LINE = /^\s*!\[\[([^\[\]\n]+?)\]\]\s*$/
const FENCE = /^ {0,3}(`{3,}|~{3,})/
const HEADING = /^ {0,3}(#{1,6})\s+(.*?)\s*(?:\{[^}]*\})?\s*#*\s*$/

// Lines of a text with, for each, whether it is inside a code fence.
function scan(text) {
  let open = null
  return text.split('\n').map((line) => {
    const m = FENCE.exec(line)
    if (m && !open) {
      open = m[1]
      return { line, code: true }
    }
    if (m && open && m[1][0] === open[0] && m[1].length >= open.length && !line.replace(FENCE, '').trim()) {
      open = null
      return { line, code: true }
    }
    return { line, code: Boolean(open) }
  })
}

// One section of a page: from its heading to the next of the same or a higher
// level. null when the page has no such heading.
export function sectionOf(body, heading) {
  const want = anchorOf(heading)
  const lines = scan(body)
  let start = -1
  let level = 0
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].code) continue
    const m = HEADING.exec(lines[i].line)
    if (!m) continue
    if (start === -1) {
      if (anchorOf(m[2]) === want) {
        start = i
        level = m[1].length
      }
    } else if (m[1].length <= level) {
      return lines.slice(start + 1, i).map((l) => l.line).join('\n')
    }
  }
  return start === -1 ? null : lines.slice(start + 1).map((l) => l.line).join('\n')
}

const dirParts = (dest) => dirOf(dest).split('/').filter(Boolean)
const SKIP_URL = /^([a-z][a-z0-9+.-]*:|\/|#|<)/i

// A relative address written on `target`, as it must read on `from`.
function rebase(url, target, from) {
  if (SKIP_URL.test(url)) return url
  const a = dirParts(from.dest)
  const parts = [...dirParts(target.dest)]
  const cut = url.search(/[?#]/)
  const pathPart = cut === -1 ? url : url.slice(0, cut)
  const tail = cut === -1 ? '' : url.slice(cut)
  for (const seg of pathPart.split('/')) {
    if (seg === '..') parts.pop()
    else if (seg && seg !== '.') parts.push(seg)
  }
  let same = 0
  while (same < a.length && same < parts.length - 1 && a[same] === parts[same]) same++
  const rel = [...a.slice(same).map(() => '..'), ...parts.slice(same)].join('/')
  return (rel.startsWith('.') ? rel : './' + rel) + tail
}

// Embedded text, made fit to sit inside another page.
function fit(body, target, from) {
  return scan(body)
    .map(({ line, code }) => {
      if (code) return line
      const h = HEADING.exec(line)
      if (h) return `**${h[2]}**`
      return mapProse(line, (prose) =>
        prose.replace(/(!?\[[^\]\n]*\]\()\s*([^)\s]+)((?:\s+"[^"]*")?\s*\))/g, (whole, open, url, close) =>
          url.startsWith('#') ? `${open}${target.link}${url}${close}` : `${open}${rebase(url, target, from)}${close}`
        )
      )
    })
    .join('\n')
}

function splitTarget(inner) {
  const cut = inner.search(/\\?\|/)
  const target = (cut === -1 ? inner : inner.slice(0, cut)).trim()
  const label = cut === -1 ? '' : inner.slice(cut).replace(/^\\?\|/, '').trim()
  const hash = target.indexOf('#')
  return { name: (hash === -1 ? target : target.slice(0, hash)).trim(), heading: hash === -1 ? '' : target.slice(hash + 1).trim(), label }
}

// Replace each `![[Page]]` line of a page by that page's text. `io` is
// { resolve, bodyOf, mayInclude, warn }; `host` is the page being built, whose
// readers decide what may be copied; `from` is the page the text was written
// on, which decides how names resolve.
export function embed(text, from, io, host = from, stack = [from.dest]) {
  if (!text.includes('![[')) return text
  return scan(text)
    .map(({ line, code }) => {
      const m = code ? null : EMBED_LINE.exec(line)
      if (!m) return line
      const { name, heading, label } = splitTarget(m[1])
      const written = `![[${m[1]}]]`
      if (!name) return line
      const page = io.resolve(name, from)
      if (!page) {
        io.warn(`${written} did not resolve to a page`)
        return line
      }
      const bare = name.replace(/^.*\//, '')
      const shown = escLabel(label || (heading ? `${bare} › ${heading}` : bare))
      const link = `[${shown}](${page.link}${heading ? `#${anchorOf(heading)}` : ''})`
      const refuse = (why) => {
        io.warn(`${written} is shown as a link: ${why}`)
        return link
      }
      if (stack.includes(page.dest)) return refuse('the page would contain itself')
      if (stack.length > EMBED_DEPTH) return refuse(`embeds go ${EMBED_DEPTH} levels deep`)
      if (!io.mayInclude(page.dest)) return refuse('its page is open to fewer readers than this one')
      let body = io.bodyOf(page.dest)
      if (body == null) return refuse('its text could not be read')
      if (heading) {
        body = sectionOf(body, heading)
        if (body == null) return refuse(`the page has no heading "${heading}"`)
      } else {
        // The page's own title is the link above the text.
        body = body.replace(/^\s*#\s+.*(?:\n|$)/, '')
      }
      body = embedImages(body, page, io)
      body = embed(body, page, io, host, [...stack, page.dest])
      body = rewrite(body, page, io.resolve, (n) => io.warn(`[[${n}]] (in the embedded ${page.dest}) did not resolve to a page`))
      // Re-pointed one level at a time: an inner embed was already made to fit this page's text.
      body = fit(body, page, from).trim()
      return `<div class="mdbook-embed">\n\n${link}\n\n${body}\n\n</div>`
    })
    .join('\n')
}

export default {
  name: 'wikilinks',

  // content(text, ctx): the page's Markdown (without frontmatter) at staging.
  content(text, ctx) {
    ctx.shared.resolve ||= makeResolver(ctx.pages, (alias, owner, page) =>
      ctx.warn(`alias "${alias}" of ${owner.dest} is also the name of ${page.dest}; the name wins`)
    )
    const resolve = ctx.shared.resolve
    const io = { resolve, bodyOf: ctx.bodyOf, mayInclude: ctx.mayInclude, findFile: ctx.findFile, warn: ctx.warn }
    // Images first: an image on a line of its own is not a page to embed.
    const withImages = embedImages(text, ctx.page, io)
    const withEmbeds = ctx.bodyOf ? embed(withImages, ctx.page, io) : withImages
    return rewrite(withEmbeds, ctx.page, resolve, (name) => ctx.warn(`[[${name}]] did not resolve to a page`))
  },

  theme: './theme.mjs'
}
