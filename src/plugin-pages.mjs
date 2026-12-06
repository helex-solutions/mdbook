// Pages a plugin adds: a glossary, an index of tags, a page per data record.
//
// A plugin's `pages(ctx)` hook runs at build, once, after the site's own pages
// are read and before any page is staged. It returns a list of
//
//   { path: 'glossary.md', content: '# Glossary\n…', title?, lang?, sidebar? }
//
// `path` is where the page lands in the site, as a site's own page would
// (`lt/glossary.md` for a page in Lithuanian on a multilingual site); its
// language follows from the path, as for the site's own pages.
// `sidebar: true` adds the page at the end of its language's sidebar; without
// it the page is reached by links only. From then on it is a page like any
// other: access rules, search, links, PDF and every plugin's `content` hook
// apply to it. A relative image is found as if the page were a file at `path`
// in the project.
//
// A page that would replace a page of the site, or another plugin's, fails the
// build: one of them would silently disappear.
import path from 'node:path'

// First folder names a page may not use: they are mdbook's or VitePress's own.
const RESERVED = new Set(['public', 'assets', 'node_modules', '_private', '_plugin'])

export function checkPagePath(p) {
  if (typeof p !== 'string' || !p) return 'has no path'
  if (p.includes('\\') || p.startsWith('/') || /^[a-z]+:/i.test(p)) return 'must be a path inside the site, like guide/glossary.md'
  if (!p.endsWith('.md')) return 'must end in .md'
  const parts = p.split('/')
  if (parts.some((s) => s === '' || s === '.' || s === '..')) return 'must not contain empty, "." or ".." parts'
  if (parts[0].startsWith('.') || RESERVED.has(parts[0].toLowerCase())) return `must not be under ${parts[0]}/`
  return null
}

// Run every plugin's `pages` hook and add what they return to `model`.
// Returns the pages added, as { plugin, dest }.
export async function addPluginPages(model, plugins, { base = '/', describe, readFile, warn = () => {} } = {}) {
  const withHook = plugins.filter((p) => typeof p.plugin?.pages === 'function')
  if (!withHook.length) return []
  // Folders are compared without case: on a case-insensitive disk, or a host
  // that lower-cases URLs, Glossary.md and glossary.md are one page.
  const taken = new Map(model.contentFiles.map((f) => [f.dest.toLowerCase(), 'the site']))
  const site = describe ? describe(model.contentFiles) : []
  const added = []
  for (const p of withHook) {
    const list = await p.plugin.pages({
      name: p.name,
      options: p.options || {},
      base,
      pages: site,
      langs: model.langs,
      defaultLang: model.defaultLang,
      readFile,
      warn: (msg) => warn(`plugin ${p.name}: ${msg}`)
    })
    if (list == null) continue
    if (!Array.isArray(list)) throw new Error(`plugin "${p.name}": pages() must return a list of pages.`)
    for (const page of list) {
      const what = `plugin "${p.name}": page ${JSON.stringify(page?.path ?? null)}`
      const bad = checkPagePath(page?.path)
      if (bad) throw new Error(`${what} ${bad}.`)
      if (typeof page.content !== 'string') throw new Error(`${what} has no content.`)
      const lang = langOf(page, model, what)
      const key = page.path.toLowerCase()
      if (taken.has(key)) throw new Error(`${what} is already a page of ${taken.get(key)}; choose another path.`)
      taken.set(key, `plugin "${p.name}"`)
      model.contentFiles.push({ dest: page.path, content: page.content, lang, plugin: p.name, ...(page.title ? { title: String(page.title) } : {}) })
      if (page.sidebar) addToSidebar(model, lang, page, p.name, warn)
      added.push({ plugin: p.name, dest: page.path })
    }
  }
  return added
}

// A page's language is in its path, as for the site's own pages: `lt/x.md` is
// Lithuanian when `lt` is one of the site's languages, anything else is in
// the default one. `lang`, when given, must agree.
function langOf(page, model, what) {
  const first = page.path.split('/')[0]
  const fromPath = model.langs?.includes(first) && first !== model.defaultLang && page.path.includes('/') ? first : model.defaultLang
  if (page.lang && page.lang !== fromPath) {
    throw new Error(
      `${what}: lang "${page.lang}" does not match the path` +
        (model.langs?.includes(page.lang) && page.lang !== model.defaultLang ? ` (a page in "${page.lang}" goes under ${page.lang}/).` : ` (a page there is in "${fromPath}").`)
    )
  }
  return fromPath
}

function addToSidebar(model, lang, page, name, warn) {
  const items = model.sidebars?.[lang]
  const text = page.title || page.content.match(/^#\s+(.+?)\s*$/m)?.[1] || path.posix.basename(page.path, '.md')
  const link = '/' + page.path.replace(/(^|\/)index\.md$/, '$1').replace(/\.md$/, '')
  if (Array.isArray(items)) items.push({ text, link })
  else warn(`plugin ${name}: ${page.path}: this site has no sidebar for "${lang}"; the page is reached by links only`)
}
