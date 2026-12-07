// A page with no translation must not send the language switcher to a 404.
//
// VitePress's switcher keeps the path and swaps only the locale prefix: on /booking
// it offers /lt/booking. Owliki ingest already writes a redirect where a page has
// a translation under another slug (/lt/build -> /lt/versijos). This covers the
// rest, for every source format and for portals: where the swapped path is not a
// page, a redirect stub goes there instead, pointing at the nearest page above it
// in that language, a folder's index or the language's home.
//
// The stub is the same one ingest writes (`{ dest, lang, redirect }`), staged as
// a page with `redirect:` front matter that the theme follows (src/theme/index.mjs).

import fs from 'node:fs'
import path from 'node:path'

const prefixFor = (lang, defaultLang) => (lang === defaultLang ? '' : `${lang}/`)

// `guide/start.md` -> `/guide/start`, `guide/index.md` -> `/guide/`, `index.md` -> `/`.
const linkFor = (dest) => '/' + dest.replace(/\.md$/, '').replace(/(^|\/)index$/, '$1')

export function addLocaleFallbacks(model) {
  const langs = model.langs || []
  const defaultLang = model.defaultLang || langs[0]
  if (langs.length < 2) return []
  const files = model.contentFiles || []
  const taken = new Set(files.map((f) => f.dest?.toLowerCase()).filter(Boolean))
  const isPage = (f) => f.dest?.endsWith('.md') && !f.redirect && f.lang
  const pageDests = new Set(files.filter(isPage).map((f) => f.dest.toLowerCase()))
  const added = []

  // The nearest page above `rel` in `lang`: rel's own folders' index pages, then the home.
  const nearest = (lang, rel) => {
    const prefix = prefixFor(lang, defaultLang)
    const parts = rel.split('/').slice(0, -1)
    for (let n = parts.length; n >= 0; n--) {
      const dest = `${prefix}${[...parts.slice(0, n), 'index.md'].join('/')}`
      if (pageDests.has(dest.toLowerCase())) return linkFor(dest)
    }
    return null
  }

  for (const f of files.filter(isPage)) {
    const from = prefixFor(f.lang, defaultLang)
    if (from && !f.dest.startsWith(from)) continue
    const rel = f.dest.slice(from.length)
    for (const lang of langs) {
      if (lang === f.lang) continue
      const dest = prefixFor(lang, defaultLang) + rel
      if (taken.has(dest.toLowerCase())) continue
      // A folder's own index has no page above it in its folder: start one level up.
      const target = nearest(lang, rel.endsWith('/index.md') ? rel.replace(/\/index\.md$/, '.md') : rel)
      if (!target) continue
      taken.add(dest.toLowerCase())
      // fallbackFrom: the page the reader was on, for the note where they land.
      const stub = { dest, lang, redirect: target, fallback: true, fallbackFrom: linkFor(f.dest) }
      if (f.mount) stub.mount = f.mount
      files.push(stub)
      added.push(stub)
    }
  }
  return added
}

// Translation pairs for a site whose languages are folders (gitbook): a page names
// the page it translates in its frontmatter, the way a link would name it.
//
//   ---                                   in lt/gidas/pradzia.md
//   translationOf: ../../guide/start.md   relative to the page, or /guide/start.md
//   ---                                   from the project folder
//
// Pages naming the same original are translations of each other too. For each
// pair, the switcher's swapped path gets a redirect to the translation: /guide/start
// offers /lt/guide/start, which now lands on /lt/gidas/pradzia, and back. Runs
// before addLocaleFallbacks, which then leaves those paths alone. Returns the
// problems found, for the build log.
// The value, quoted or not, without a trailing `# comment` or `#anchor`.
const TRANSLATION_OF = /^translationOf:[ \t]*['"]?([^'"\r\n#]+?)['"]?[ \t]*(?:#.*)?$/m

function frontmatterOf(f) {
  const text = f.content ?? (f.src?.endsWith('.md') && fs.existsSync(f.src) ? fs.readFileSync(f.src, 'utf8') : '')
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)
  return m ? m[1] : ''
}

export function addTranslationPairs(model, { root } = {}) {
  const langs = model.langs || []
  const defaultLang = model.defaultLang || langs[0]
  const problems = []
  if (langs.length < 2) return problems
  const files = model.contentFiles || []
  const pages = files.filter((f) => f.dest?.endsWith('.md') && !f.redirect && f.lang && f.src)
  const bySrc = new Map(pages.map((f) => [path.resolve(f.src), f]))
  const groups = new Map() // the original's dest -> [pages]

  for (const f of pages) {
    const m = TRANSLATION_OF.exec(frontmatterOf(f))
    if (!m) continue
    const ref = m[1].trim().split('#')[0]
    const abs = ref.startsWith('/') && root ? path.join(root, ref) : path.resolve(path.dirname(f.src), ref)
    const original = bySrc.get(abs)
    const where = root ? path.relative(root, f.src).split(path.sep).join('/') : f.dest
    if (!original) {
      problems.push(`${where}: translationOf ${ref} is not a page of this site`)
      continue
    }
    if (original.lang === f.lang) {
      problems.push(`${where}: translationOf ${ref} is a page in the same language (${f.lang})`)
      continue
    }
    const group = groups.get(original.dest) || [original]
    if (group.some((g) => g.lang === f.lang)) {
      problems.push(`${where}: ${ref} already has a ${f.lang} translation (${group.find((g) => g.lang === f.lang).dest})`)
      continue
    }
    group.push(f)
    groups.set(original.dest, group)
  }

  const taken = new Set(files.map((f) => f.dest?.toLowerCase()).filter(Boolean))
  for (const group of groups.values()) {
    for (const a of group) {
      const rel = a.dest.slice(prefixFor(a.lang, defaultLang).length)
      for (const b of group) {
        if (a === b) continue
        const dest = prefixFor(b.lang, defaultLang) + rel
        if (dest === b.dest || taken.has(dest.toLowerCase())) continue
        taken.add(dest.toLowerCase())
        const stub = { dest, lang: b.lang, redirect: linkFor(b.dest) }
        if (b.mount) stub.mount = b.mount
        files.push(stub)
      }
    }
  }
  return problems
}
