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
      const stub = { dest, lang, redirect: target, fallback: true }
      if (f.mount) stub.mount = f.mount
      files.push(stub)
      added.push(stub)
    }
  }
  return added
}
