// Orchestrates a build: ingest -> stage content -> generate VitePress project ->
// run VitePress (build or dev).
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import pc from 'picocolors'
import { loadConfig, applySpaceConfig } from './config.mjs'
import { ingestGitbook } from './ingest/gitbook.mjs'
import { ingestOwliki } from './ingest/owliki.mjs'
import { copyDir, makeExcluder, walkMarkdown } from './ingest/util.mjs'
import { sanitizeOwlikiMarkdown, hardenMarkdown, mapProse } from './ingest/sanitize.mjs'
import { buildDocIndex, relatedFor } from './ingest/related.mjs'
import { fixStagedImages } from './ingest/images.mjs'
import { transformGitbookCards } from './ingest/cards.mjs'
import { transformFileEmbeds } from './ingest/file-embed.mjs'
import { applySeoFrontmatter, deriveDescription } from './ingest/seo.mjs'
import { auditLinks } from './ingest/links.mjs'
import { buildLinkIndex, backlinksFor, graphFor, linkOf } from './ingest/link-index.mjs'
import { loadBibliography, applyBibliography } from './ingest/bibliography.mjs'
import { buildPrerequisites } from './ingest/prerequisites.mjs'
import { copyPageImages, makeFileFinder } from './ingest/page-images.mjs'
import { expandDiagrams, readAttachmentIndex } from './ingest/drawio.mjs'
import { addLocaleFallbacks, addTranslationPairs } from './locale-fallbacks.mjs'
import { versionContext, buildOtherVersions, assertStaticVersion } from './versions.mjs'
import { loadOpenapiSpecs, authFromSchemes } from './ingest/openapi.mjs'
import { expandOpenapi } from './ingest/openapi-render.mjs'
import yaml from 'js-yaml'
import {
  resolveAccess,
  coversAudience,
  readAccessFrontmatter,
  buildAclManifest,
  isSearchable,
  SEARCH_INDEX_PREFIX
} from './auth/acl.mjs'
import { normalizeAccess } from './auth/config.mjs'
import { buildPdfManifest } from './pdf/manifest.mjs'
import { loadPlugins, configSource, themeSource, placeSitePlugins, PRIVATE_DIR } from './plugins.mjs'
import { addPluginPages } from './plugin-pages.mjs'
import { pdfBundle } from './pdf/config.mjs'
import { fetchThemes } from './pdf/client.mjs'

const MDBOOK_SRC = path.dirname(fileURLToPath(import.meta.url)) // .../mdbook/src

const ADAPTERS = { gitbook: ingestGitbook, owliki: ingestOwliki }

function log(msg) {
  console.log(pc.cyan('mdbook'), msg)
}

function ingest(cfg) {
  const format = cfg.source.format
  const adapter = ADAPTERS[format]
  if (!adapter) {
    // One message for every unusable value, listing what IS accepted. A table of
    // superseded spellings mapped to their replacements would read better for the
    // one person upgrading, and would mean carrying those names in the source
    // indefinitely — a retired name that lives on in an error is still a retired
    // name that lives on. The accepted list tells anyone what to write.
    throw new Error(
      `Unknown source.format: ${format}. Accepted: ${Object.keys(ADAPTERS).sort().join(', ')}.`
    )
  }
  return adapter(cfg)
}

// Warn (never fail) about internal links that won't resolve on the static site.
function reportDeadLinks(staging, model) {
  const dead = auditLinks(staging, model)
  if (!dead.length) return
  log(pc.yellow(`${dead.length} internal link(s) may not resolve on the static site:`))
  for (const d of dead.slice(0, 25)) {
    console.log(`  ${pc.dim(path.relative(staging, d.file))}  →  ${d.href}`)
  }
  if (dead.length > 25) console.log(`  … and ${dead.length - 25} more`)
}

// The Helex TX web UI origin, derived from the FHIR server (…/api/fhir or …/fhir).
function webFromTxServer(txServer) {
  return txServer ? txServer.replace(/\/(api\/)?fhir\/?$/i, '') : null
}

// Build the JSON bundle handed to createMdbookConfig at VitePress config time.
function makeBundle(cfg, model) {
  // cs:/vs:/concept: link base — explicit site.web wins, else the tx-server's
  // own web UI (so links follow the configured server), else the space's web.
  const web = cfg.site.web || webFromTxServer(cfg.txServer) || model.web || null
  // Slugs of pages that exist in this build (for resolving page: links locally).
  const pageSlugs = [
    ...new Set(
      model.contentFiles
        .filter((f) => f.dest.endsWith('.md'))
        .map((f) => path.basename(f.dest, '.md'))
        .filter((s) => s !== 'index')
    )
  ]
  return {
    title: cfg.site.title || model.title,
    description: cfg.site.description,
    base: cfg.site.base,
    siteUrl: cfg.site.url || null,
    // Redirect stubs (a translation under another slug, or no translation): kept
    // out of sitemap.xml, as they are not pages of their own.
    redirectPages: model.contentFiles.filter((f) => f.redirect).map((f) => f.dest),
    image: cfg.site.image || cfg.site.logo || null, // social/OG image
    defaultLang: model.defaultLang,
    langs: model.langs,
    spaceNames: model.spaceNames,
    sidebars: model.sidebars,
    navs: model.navs,
    userNav: cfg.nav,
    userSidebar: cfg.sidebar,
    userSidebarExtra: cfg.sidebarExtra,
    userLocales: cfg.locales, // per-locale menu overrides: { <lang>: { label, nav, sidebar, sidebarExtra } }
    search: cfg.search,
    comments: cfg.comments || null,
    footer: cfg.footer || null,
    wide: cfg.theme.wide ?? false, // full-width layout (wide tables / reference docs)
    openapi: cfg.openapi
      ? {
          tryIt: cfg.openapi.tryIt,
          auth: cfg.openapi.auth,
          specs: cfg.openapi.resolved || {},
          proxy: cfg.openapi.proxy || null
        }
      : null,
    web,
    // Client hint only — the md2pdf URL and token never enter the bundle; the
    // browser talks to `mdbook serve`, never to the renderer.
    pdf: pdfBundle(cfg.pdf),
    // Client hint only — issuer/client/secrets never enter the bundle; the
    // theme talks to the serve endpoints (/auth/session) and acl.json.
    auth: cfg.auth ? { enabled: true } : null,
    txServer: cfg.txServer,
    spaceCode: model.spaceCode || null,
    pageSlugs,
    // Portal (multi-space) context for the markdown layer: which mounts exist,
    // each mount's own slugs, and space-code -> mount for page:space/slug links.
    portal: model.portal || false,
    spaceMounts: model.spaceMounts || null,
    spaceSlugs: model.spaceSlugs || null,
    spaceLangSlugs: model.spaceLangSlugs || null,
    // The version switcher: every version's address, and which one this is.
    versions: cfg.versionOf || (cfg.versions ? versionContext(cfg.versions, cfg.site.base) : null),
    logo: cfg.site.logo,
    mdbookDir: path.resolve(MDBOOK_SRC, '..'),
    outDir: cfg.build.out,
    cleanUrls: cfg.build.cleanUrls,
    assetBase: '/attachments',
    plantumlServer: cfg.diagrams?.plantumlServer || null,
    breaks: cfg.source.format === 'owliki' // the wiki renders single newlines as <br>
  }
}

// Ancestor trail for a staged page: [{ text, link? }] from the site root down to
// (but not including) the page itself. A folder with no index page contributes a
// label without a link, so a crumb never points at a 404.
function breadcrumbsFor(dest, folderLabels, destSet, base = '/') {
  const dir = dest.split('/').slice(0, -1)
  if (!dir.length) return [] // root-level page: nothing to trace
  const prettify = (n) => n.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
  const crumbs = [{ text: 'Home', link: base }]
  let acc = ''
  for (const seg of dir) {
    acc = acc ? `${acc}/${seg}` : seg
    const crumb = { text: folderLabels?.[acc] || prettify(seg) }
    if (destSet.has(`${acc}/index.md`)) crumb.link = `${base}${acc}/`.replace(/\/{2,}/g, '/')
    crumbs.push(crumb)
  }
  return crumbs
}

// The node_modules folder that holds mdbook's dependencies. In a checkout that
// is mdbook's own; installed as a package (`npx github:…`, `npm i`) npm hoists
// the dependencies BESIDE mdbook, so its own node_modules does not exist and
// the staged site could not resolve `vue`. Ask the resolver where vue really is.
export function dependencyRoot() {
  try {
    const vue = createRequire(import.meta.url).resolve('vue/package.json')
    return path.resolve(path.dirname(vue), '..')
  } catch {
    return path.resolve(MDBOOK_SRC, '..', 'node_modules')
  }
}

// `aliases:` of a page's frontmatter: a list, or one name.
export function readAliases(text) {
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text || '')
  if (!fm || !/^aliases\s*:/m.test(fm[1])) return []
  try {
    const v = yaml.load(fm[1])?.aliases
    return (Array.isArray(v) ? v : v == null ? [] : [v]).map((a) => String(a).trim()).filter(Boolean)
  } catch {
    return []
  }
}

// What plugins kept for the server (ctx.keep): one file per plugin, in a folder
// of the built site that `mdbook serve` refuses to serve. A static host would
// serve it like any file, so a plugin keeps there only what is useless without
// the server — and says so in its own documentation.
export function writePluginPrivate(out, kept = {}) {
  const dir = path.join(out, PRIVATE_DIR)
  fs.rmSync(dir, { recursive: true, force: true })
  const names = Object.keys(kept).filter((n) => Object.keys(kept[n]).length)
  if (!names.length) return
  fs.mkdirSync(dir, { recursive: true })
  for (const n of names) fs.writeFileSync(path.join(dir, `${n}.json`), JSON.stringify(kept[n]))
}

// Every page as plugins see it: { dest, link, lang, mount, aliases, access, names }.
// `access` is resolved as staging resolves it, so a plugin can keep a gated
// page's title off a page a wider audience reads.
export function pageDescriber(cfg) {
  const aclOpts = cfg.auth ? { rules: cfg.auth.rules, siteDefault: cfg.auth.access } : null
  const rawText = (f) => f.content ?? (f.src?.endsWith('.md') ? fs.readFileSync(f.src, 'utf8') : '')
  const accessOfFile = (f, text = rawText(f)) =>
    aclOpts
      ? resolveAccess(f.dest, { pageAccess: normalizeAccess(f.access) || readAccessFrontmatter(text), ...aclOpts })
      : 'public'
  const describe = (files) =>
    files
      .filter((f) => f.dest?.endsWith('.md') && !f.redirect && !f.pdf)
      .map((f) => {
        const text = rawText(f)
        const body = text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '')
        const h1 = body.match(/^#\s+(.+?)\s*(?:\{[^}]*\})?\s*$/m)?.[1]
        const stem = path.posix.basename(f.dest, '.md')
        return {
          dest: f.dest,
          link: linkOf(f.dest),
          lang: f.lang || null,
          mount: f.mount ?? null,
          // Other names the page answers to, from `aliases:` in its frontmatter.
          aliases: readAliases(text),
          // Who may read it: 'public', 'authenticated' or a list of roles.
          access: accessOfFile(f, text),
          names: [
            f.title,
            h1?.replace(/[*_`]/g, ''),
            stem === 'index' ? path.posix.basename(path.posix.dirname(f.dest)) : stem,
            f.src ? path.basename(f.src, '.md') : null
          ].filter((n) => n && !/^(index|readme|\.)$/i.test(n))
        }
      })
  return { describe, accessOfFile }
}

// The JS chunks VitePress wrote for protected pages, as acl asset entries:
// [{ prefix: '/assets/staff_marking-guide.md.BocxZyr6.js', access }], one for
// the chunk and one for its `.lean.js` twin. VitePress names a page's chunk
// after its path with `/` as `_`, and lists it in hashmap.json in lower case.
export function pageChunkAssets(entries, dist, assetsDir = 'assets') {
  const protectedEntries = entries.filter((e) => e.access && e.access !== 'public')
  if (!protectedEntries.length) return []
  let hashmap = {}
  try {
    hashmap = JSON.parse(fs.readFileSync(path.join(dist, 'hashmap.json'), 'utf8'))
  } catch {
    return []
  }
  const files = new Map()
  let names = []
  try {
    names = fs.readdirSync(path.join(dist, assetsDir))
  } catch {
    return []
  }
  for (const name of names) {
    if (!name.endsWith('.js')) continue
    const m = /^(.+)\.([A-Za-z0-9_-]+)$/.exec(name.replace(/(\.lean)?\.js$/, ''))
    if (!m || hashmap[m[1].toLowerCase()] !== m[2]) continue
    const key = m[1].toLowerCase()
    files.set(key, [...(files.get(key) || []), name])
  }
  const out = []
  for (const e of protectedEntries) {
    const key = String(e.dest).replace(/\\/g, '/').replace(/\//g, '_').toLowerCase()
    for (const name of files.get(key) || []) out.push({ prefix: `/${assetsDir}/${name}`, access: e.access })
  }
  return out
}

// Exported for tests: staging is where a page's access is resolved and where the
// search-index decision is made, so the rule is exercised without a full build.
export function stageContent(cfg, model, openapiSpecs = {}, plugins = []) {
  const staging = cfg.build.staging
  fs.rmSync(staging, { recursive: true, force: true })
  fs.mkdirSync(staging, { recursive: true })

  // Make mdbook's dependencies (vue, vitepress, markdown-it plugins) resolvable
  // from the staging root, which otherwise has no node_modules on its path.
  const mdbookModules = dependencyRoot()
  const link = path.join(staging, 'node_modules')
  try {
    fs.symlinkSync(mdbookModules, link, 'junction')
  } catch (e) {
    if (e.code !== 'EEXIST') throw e
  }

  // Copy content files, running markdown through the transform pipeline.
  const isOwliki = cfg.source.format === 'owliki'
  const isSearchExcluded = makeExcluder(cfg.searchExclude || [])
  // Site authentication: resolve each page's effective access (frontmatter /
  // pages.json override -> config rule -> site default) while staging, so the
  // manifest, the search index and the page agree. See docs/auth-design.md.
  const aclEntries = []
  const aclAssets = []
  const sameAudience = (a, b) => JSON.stringify(Array.isArray(a) ? [...a].sort() : a) === JSON.stringify(Array.isArray(b) ? [...b].sort() : b)
  const aclOpts = cfg.auth
    ? { rules: cfg.auth.rules, siteDefault: cfg.auth.access }
    : null
  const isProtected = (a) => a && a !== 'public'
  const docIndex = buildDocIndex(model.contentFiles)
  // Which staged folders actually have an index page — a breadcrumb for a folder
  // without one is shown as plain text rather than a link to a 404.
  const destSet = new Set(model.contentFiles.map((f) => f.dest))
  // Exported attachment folders, read once. `{{drawio:name}}` resolves against
  // this (src/ingest/drawio.mjs) while the page is staged, which is before the
  // tree is copied under public/ further down — hence the source dirs, not the
  // staged ones. A portal keeps one index per mount, as it keeps one attachment
  // namespace per mount.
  const attachmentSources = model.attachmentDirs || [
    { mount: null, srcDir: path.join(cfg.projectRoot, cfg.source.meta || '__source', 'attachments') }
  ]
  const attachmentIndex = new Map(
    attachmentSources.map((a) => [a.mount ?? null, readAttachmentIndex(a.srcDir)])
  )
  const diagramWarnings = []
  // `[@key]` citations: the BibTeX file is read once; a missing file fails here.
  const bib = loadBibliography(cfg.bibliography, cfg.projectRoot)
  const unknownCitations = []
  // Who links to whom, over the whole site, before any page is written — a
  // page's "Linked from" depends on every other page. Access is resolved the
  // same way as below, so a gated page's title never reaches a wider audience.
  // Plugins with a `content` hook rewrite a page's Markdown before anything
  // else reads it — the link index included, so a link a plugin writes counts
  // like any other. The hook gets the body without frontmatter, and a plain
  // description of every page (see src/plugins.mjs).
  const contentHooks = plugins.filter((p) => typeof p.plugin?.content === 'function')
  const pluginWarnings = []
  const pluginPrivate = (cfg.pluginPrivate = {})
  const rawText = (f) => f.content ?? (f.src?.endsWith('.md') ? fs.readFileSync(f.src, 'utf8') : '')
  let pluginPages = null
  const { describe, accessOfFile } = pageDescriber(cfg)
  const describePages = () => describe(model.contentFiles)
  const fileByDest = new Map(model.contentFiles.map((f) => [f.dest, f]))
  const bodyOf = (dest) => {
    const f = fileByDest.get(dest)
    return f ? rawText(f).replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '') : null
  }
  // A file beside the page (or under the project), for a plugin that draws
  // something from a data file. Never outside the project folder.
  // Files by the name an Obsidian embed gives them (`![[wave.png]]`), and who
  // may see one: an image is a file of the site, gated by its path's rule.
  const findFile = makeFileFinder(cfg.projectRoot, { isExcluded: makeExcluder(cfg.source?.exclude || []) })
  const accessOfPath = (rel) => (aclOpts ? resolveAccess(rel, { pageAccess: null, ...aclOpts }) : 'public')
  const srcRelOf = (f) => (f?.src ? path.relative(cfg.projectRoot, f.src).split(path.sep).join('/') : f?.dest || '')
  const imageWarnings = []
  const readBeside = (f, rel) => {
    const from = f.src ? path.dirname(f.src) : cfg.projectRoot
    const abs = String(rel).startsWith('/') ? path.join(cfg.projectRoot, String(rel)) : path.resolve(from, String(rel))
    const root = path.resolve(cfg.projectRoot) + path.sep
    if (!abs.startsWith(root)) throw new Error(`${rel} is outside the project folder`)
    return fs.readFileSync(abs, 'utf8')
  }
  const applyContent = (text, f) => {
    if (!contentHooks.length) return text
    pluginPages ||= describePages()
    const fm = text.match(/^(---\r?\n[\s\S]*?\r?\n---\r?\n?)([\s\S]*)$/)
    let body = fm ? fm[2] : text
    for (const p of contentHooks) {
      p.shared ||= {}
      const out = p.plugin.content(body, {
        name: p.name,
        options: p.options || {},
        base: cfg.site.base,
        page: { dest: f.dest, lang: f.lang || null, mount: f.mount ?? null },
        pages: pluginPages,
        shared: p.shared,
        warn: (msg) => {
          const line = `${f.dest}: ${msg}`
          if (!pluginWarnings.includes(line)) pluginWarnings.push(line)
        },
        readFile: (rel) => readBeside(f, rel),
        bodyOf,
        // A file named as an Obsidian embed names it, seen from page `dest`:
        // { url } relative to that page, and whether this page's readers may see it.
        findFile: (name, dest = f.dest) => {
          const from = fileByDest.get(dest) || f
          const rel = findFile(name, srcRelOf(from))
          if (!rel) return null
          const up = path.posix.relative(path.posix.dirname(srcRelOf(from)), rel)
          const url = (up.startsWith('.') ? up : `./${up}`).split('/').map((seg) => (seg === '.' || seg === '..' ? seg : encodeURIComponent(seg))).join('/')
          return { url, path: rel, allowed: coversAudience(accessOfPath(rel), accessOfFile(f, rawText(f))) }
        },
        // True when everyone who may read this page may read that one too.
        mayInclude: (dest) => {
          const t = fileByDest.get(dest)
          return Boolean(t) && coversAudience(accessOfFile(t, rawText(t)), accessOfFile(f, rawText(f)))
        },
        // Data the plugin needs under `mdbook serve` and no reader may fetch:
        // written beside the site, never served (see PRIVATE_DIR).
        keep: (key, value) => {
          const all = (pluginPrivate[p.name] ||= {})
          all[String(key)] = value
        }
      })
      if (typeof out === 'string') body = out
    }
    return fm ? fm[1] + body : body
  }
  // What to read first: from each page's `prerequisites:`, for every page that
  // names some or is named.
  const prerequisites = buildPrerequisites((pluginPages ||= describePages()), {
    readText: (dest) => rawText(fileByDest.get(dest)),
    base: cfg.site.base
  })
  const linkIndex = cfg.links
    ? buildLinkIndex(model.contentFiles, {
        base: cfg.site.base,
        readText: (f) => applyContent(rawText(f), f),
        accessOf: (f, text) =>
          aclOpts
            ? resolveAccess(f.dest, {
                pageAccess: normalizeAccess(f.access) || readAccessFrontmatter(text),
                ...aclOpts
              })
            : 'public'
      })
    : null
  for (const f of model.contentFiles) {
    const dest = path.join(staging, f.dest)
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    // Locale-switch redirect stub: a page that bounces to its real translation
    // (see the redirect handling in src/theme/index.mjs). Excluded from search.
    if (f.redirect) {
      fs.writeFileSync(
        dest,
        `---\nredirect: ${f.redirect}\n${f.fallbackFrom ? `fallbackFrom: ${f.fallbackFrom}\n` : ''}search: false\naside: false\n---\n\nRedirecting to [${f.redirect}](${f.redirect})…\n`
      )
      continue
    }
    if (f.content != null || f.src?.endsWith('.md')) {
      let text = f.content ?? fs.readFileSync(f.src, 'utf8')
      let access = null
      if (aclOpts) {
        const pageAccess = normalizeAccess(f.access) || readAccessFrontmatter(text)
        access = resolveAccess(f.dest, { pageAccess, ...aclOpts })
        if (isProtected(access)) {
          aclEntries.push({ dest: f.dest, access })
          // Attachments referenced by a protected page are protected with it
          // (portal attachments are namespaced per mount).
          const at = f.mount ? `/attachments/${f.mount}` : '/attachments'
          for (const m of text.matchAll(/(?:files|attachments)\/([A-Za-z0-9_-]+)\//g)) {
            aclAssets.push({ prefix: `${at}/${m[1]}/`, access })
          }
          // A generated PDF page and the file it previews are one document: the
          // page is worth gating only if the file behind it is gated too.
          if (f.pdf) aclAssets.push({ prefix: f.pdf, access })
        }
      }
      if (isOwliki) {
        text = sanitizeOwlikiMarkdown(text)
        // {{drawio:name}} -> the newest version of that diagram, as an ordinary
        // `files/<folder>/…` embed the attachment pipeline resolves like any other.
        text = expandDiagrams(text, {
          index: attachmentIndex.get(f.mount ?? null),
          folder: f.attachments,
          warn: (msg) => diagramWarnings.push(`${f.dest}: ${msg}`)
        })
      }
      text = applyContent(text, f)
      // Expand {% openapi %} blocks before hardening, so text pulled out of a
      // spec is sanitized on the same terms as authored prose.
      if (cfg.openapi) text = expandOpenapi(text, openapiSpecs, {
          tryIt: cfg.openapi.tryIt,
          collapsed: cfg.openapi.collapsed,
          sort: cfg.openapi.sort,
          configured: Object.keys(cfg.openapi.specs)
        })
      if (bib) {
        const cited = applyBibliography(text, bib)
        text = cited.text
        for (const key of cited.unknown) unknownCitations.push(`${f.dest}: @${key}`)
      }
      // Harden against VitePress's Vue compiler (stray `<Tag>` / `{{…}}` in prose).
      text = hardenMarkdown(text)
      text = transformGitbookCards(text) // GitBook card tables -> card grid
      text = transformFileEmbeds(text, cfg.site.base) // {% file %} -> PDF/download card
      // Per-page <title>/<meta description>/<meta keywords>: authored description
      // (else a first-paragraph summary), and page tags exported as keywords.
      // `owlikiPage` carries the stable wiki page code (for comment threading etc.).
      const extra = {}
      if (f.code) extra.owlikiPage = f.code
      if (f.tags?.length) extra.keywords = f.tags
      // Keep hand-picked pages out of the search index (they stay published).
      if (isSearchExcluded(f.dest)) extra.search = false
      // A generated PDF page carries none of the PDF's text — its body is the
      // file-embed card and a heading derived from the file name — so indexing
      // it contributes a result whose only searchable words are that file name
      // ("helexemr-for-it-managers.pdf" -> "Helexemr For It Managers"). The page
      // stays published, in the menu and on its breadcrumb trail; it is only
      // absent from search.
      if (f.pdf) extra.search = false
      // A page must never reach a search-index chunk that a reader who cannot
      // open the page is allowed to fetch (see isSearchable in auth/acl.mjs).
      if (aclOpts && !isSearchable(access, aclOpts.siteDefault)) extra.search = false
      // Where am I / what else covers this — resolved at build time so the theme
      // only has to render, and pages carry no extra client-side lookup cost.
      const crumbs = breadcrumbsFor(f.dest, model.folderLabels, destSet, cfg.site.base)
      if (crumbs.length) extra.breadcrumbs = crumbs
      const related = relatedFor(f, docIndex, text, model.folderLabels || {})
      if (related.length) extra.related = related
      const needs = prerequisites.of(f.dest)
      // Beside the author's own `prerequisites:`, which stays as written.
      if (needs) extra.prerequisiteLinks = needs
      if (linkIndex && !f.pdf) {
        if (cfg.links.backlinks) {
          const backlinks = backlinksFor(f.dest, linkIndex)
          if (backlinks.length) extra.backlinks = backlinks
        }
        if (cfg.links.graph) {
          const graph = graphFor(f.dest, linkIndex)
          if (graph) extra.graph = graph
        }
      }
      // Images beside the page that it shows, copied as the page says where they are.
      // A page a plugin added has no file of its own: its images are found as
      // if it were at its path in the project.
      const imageDir = f.src ? path.dirname(f.src) : f.plugin ? path.join(cfg.projectRoot, path.dirname(f.dest)) : null
      if (imageDir) {
        text = copyPageImages(text, {
          srcDir: imageDir,
          stagedDir: path.dirname(dest),
          root: cfg.projectRoot,
          staging,
          allow: (rel) => !aclOpts || coversAudience(accessOfPath(rel), access),
          // Bundled files are open to the whole site: a gated image stays at its path.
          gate: (rel) => {
            if (!aclOpts) return null
            const own = accessOfPath(rel)
            return isProtected(own) && !sameAudience(own, aclOpts.siteDefault) ? own : null
          },
          onGated: (route, own) => {
            if (!aclAssets.some((a) => a.prefix === route)) aclAssets.push({ prefix: route, access: own })
          },
          warn: (msg) => imageWarnings.push(`${f.dest}: ${msg}`)
        })
      }
      text = applySeoFrontmatter(text, {
        title: f.title,
        description: f.description?.trim() || deriveDescription(text),
        extra: Object.keys(extra).length ? extra : null
      })
      fs.writeFileSync(dest, text)
    } else {
      // `asset: true` files are staged copies (a PDF under public/), not routes —
      // their access follows the page that presents them, resolved above.
      if (aclOpts && !f.asset) {
        const access = resolveAccess(f.dest, { pageAccess: normalizeAccess(f.access), ...aclOpts })
        if (isProtected(access)) aclEntries.push({ dest: f.dest, access })
      }
      fs.copyFileSync(f.src, dest)
    }
  }

  // No auth pages are generated. The 403 body and the post-logout landing are
  // rendered by `mdbook serve` itself (src/auth/pages.mjs), because both are
  // shown to someone the ACL is refusing — a reader without the role, or one
  // who has just signed out and is anonymous again. On a gated site the theme
  // bundle is refused to them too, so a built page would reach them unstyled.
  if (cfg.auth) {
    // Pin the search-index chunk at the site default, so its audience is the one
    // the indexing decision above assumed — never widened by an `/assets/` rule.
    const searchAssets = [{ prefix: SEARCH_INDEX_PREFIX, access: cfg.auth.access }]
    // Kept for after the VitePress build, which names each page's JS chunk.
    cfg.aclEntries = aclEntries
    cfg.aclManifest = buildAclManifest({
      entries: aclEntries,
      rules: cfg.auth.rules,
      assets: [...aclAssets, ...searchAssets],
      siteDefault: cfg.auth.access
    })
  }

  // OIDC redirect target. The authorization server will only redirect to a
  // pre-registered URI, so the site needs one real page to land on; the theme
  // finishes the code exchange there and returns the reader to their page.
  if (cfg.openapi?.auth?.redirectUri) {
    const rel = cfg.openapi.auth.redirectUri.replace(/^\//, '').replace(/\/$/, '') || 'oauth2/callback'
    const dest = path.join(staging, `${rel}.md`)
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    fs.writeFileSync(
      dest,
      '---\ntitle: Signing in\noauthCallback: true\nsearch: false\naside: false\n---\n\n' +
        '# Signing in\n\n<div class="mdbook-oauth-callback">Completing sign-in…</div>\n'
    )
  }

  // Copy relative asset directories (e.g. .gitbook/assets) alongside the content
  // so VitePress resolves & bundles relative image refs next to each page. Also
  // mirror them under public/ so raw-HTML/root-relative refs resolve too.
  for (const a of model.assets || []) {
    copyDir(a.srcDir, path.join(staging, a.destDir))
    copyDir(a.srcDir, path.join(staging, 'public', a.destDir))
  }

  // Owliki attachments -> public/attachments (served from site root). A portal
  // namespaces them per mount so page ids from different instances can't collide.
  for (const a of attachmentSources) {
    if (!fs.existsSync(a.srcDir)) continue
    copyDir(a.srcDir, path.join(staging, 'public', 'attachments', a.mount || ''))
  }

  // A diagram macro that resolved to nothing already renders a named placeholder;
  // say so at build time too, so it is not left for a reader to find.
  // The same page is read twice when the link index is on; report each once.
  const uniqueWarnings = [...new Set(pluginWarnings)]
  if (uniqueWarnings.length) {
    log(pc.yellow(`${uniqueWarnings.length} link(s) or reference(s) written for a plugin did not resolve:`))
    for (const w of uniqueWarnings.slice(0, 25)) console.log(`  ${w}`)
    if (uniqueWarnings.length > 25) console.log(`  … and ${uniqueWarnings.length - 25} more`)
  }
  if (diagramWarnings.length) {
    log(pc.yellow(`${diagramWarnings.length} diagram macro(s) did not resolve:`))
    for (const w of diagramWarnings.slice(0, 25)) console.log(`  ${pc.dim(w)}`)
    if (diagramWarnings.length > 25) console.log(`  … and ${diagramWarnings.length - 25} more`)
  }

  if (imageWarnings.length) {
    log(pc.yellow(`${imageWarnings.length} image(s) were not shown:`))
    for (const line of imageWarnings.slice(0, 25)) console.log(`  ${pc.dim(line)}`)
    if (imageWarnings.length > 25) console.log(`  … and ${imageWarnings.length - 25} more`)
  }
  if (prerequisites.warnings.length) {
    const w = prerequisites.warnings
    log(pc.yellow(`${w.length} prerequisite(s) could not be followed:`))
    for (const line of w.slice(0, 25)) console.log(`  ${pc.dim(line)}`)
    if (w.length > 25) console.log(`  … and ${w.length - 25} more`)
  }

  if (unknownCitations.length) {
    log(pc.yellow(`${unknownCitations.length} citation(s) name a key the bibliography does not have:`))
    for (const w of unknownCitations.slice(0, 25)) console.log(`  ${pc.dim(w)}`)
    if (unknownCitations.length > 25) console.log(`  … and ${unknownCitations.length - 25} more`)
  }

  // Resolve/neutralize image references so a missing asset can't fail the build.
  // On a portal, an attachment lives under its space's mount, so the page's mount
  // decides where its `files/…` reference resolves.
  fixStagedImages(
    staging,
    model.portal ? { langs: model.langs || [], mounts: Object.keys(model.spaceSlugs || {}) } : null
  )

  // Carry a custom-domain CNAME into the published output.
  for (const c of ['CNAME', 'public/CNAME', '.gitbook/assets/CNAME']) {
    const src = path.join(cfg.projectRoot, c)
    if (fs.existsSync(src)) {
      fs.mkdirSync(path.join(staging, 'public'), { recursive: true })
      fs.copyFileSync(src, path.join(staging, 'public', 'CNAME'))
      break
    }
  }

  // robots.txt pointing crawlers at the sitemap (only when the site URL is known
  // and the project doesn't ship its own robots.txt).
  const robotsDest = path.join(staging, 'public', 'robots.txt')
  if (cfg.site.url && !fs.existsSync(robotsDest)) {
    fs.mkdirSync(path.dirname(robotsDest), { recursive: true })
    fs.writeFileSync(robotsDest, `User-agent: *\nAllow: /\n\nSitemap: ${cfg.site.url}sitemap.xml\n`)
  }

  return staging
}

async function writeVitepressProject(cfg, model, staging) {
  const vpDir = path.join(staging, '.vitepress')
  fs.mkdirSync(path.join(vpDir, 'theme'), { recursive: true })

  const bundle = makeBundle(cfg, model)
  const factory = path.join(MDBOOK_SRC, 'vitepress.mjs')
  // Enabled plugins are imported by the generated files; with none enabled the
  // two files are exactly what they were before plugins existed.
  const plugins = await loadPlugins(cfg.plugins)
  if (cfg.versionOf) assertStaticVersion(cfg, plugins)
  if (plugins.length) log(`plugins: ${plugins.map((p) => pc.bold(p.name)).join(', ')}`)
  fs.writeFileSync(path.join(vpDir, 'config.mjs'), configSource(factory, bundle, cfg.plugins))

  // Theme entry: mdbook theme + the selected skin stylesheet.
  const skin = cfg.theme.skin || 'default'
  let skinFile = path.join(MDBOOK_SRC, 'theme', 'skins', `${skin}.css`)
  if (!fs.existsSync(skinFile)) {
    log(pc.yellow(`skin "${skin}" not found, using "default"`))
    skinFile = path.join(MDBOOK_SRC, 'theme', 'skins', 'default.css')
  }
  const themeEntry = themeSource(
    path.join(MDBOOK_SRC, 'theme', 'index.mjs'),
    skinFile,
    plugins,
    path.join(MDBOOK_SRC, 'theme', 'plugins.mjs')
  )
  fs.writeFileSync(path.join(vpDir, 'theme', 'index.js'), themeEntry)
}

// Name a misconfigured theme (or a missing logo) while someone is watching a
// build, not when a reader clicks. A service that is simply down is a WARNING:
// a docs build must not start depending on a renderer being up.
async function checkPdfService(cfg) {
  const { pdf } = cfg
  if (pdf.cssPath && pdf.css == null) {
    log(pc.yellow(`pdf: css file not found: ${pdf.cssPath}`))
  }
  if (pdf.logoPath && !pdf.logo) {
    log(pc.yellow(`pdf: logo not found or not an image: ${pdf.logoPath}`))
  }
  try {
    const themes = await fetchThemes(pdf)
    const names = themes.map((t) => t.name)
    if (pdf.theme && !names.includes(pdf.theme)) {
      log(pc.yellow(`pdf: unknown theme "${pdf.theme}" — md2pdf offers: ${names.join(', ')}`))
    } else {
      log(`pdf: ${pc.bold(pdf.server)} theme ${pc.bold(pdf.theme)} scope [${pdf.scope.join(', ')}]`)
    }
  } catch (e) {
    log(pc.yellow(`pdf: could not reach md2pdf at ${pdf.server} (${e?.message || e}) — export will fail until it is up`))
  }
}

async function prepare(projectRoot, overrides = {}) {
  const cfg = loadConfig(projectRoot, overrides)
  log(`project ${pc.dim(cfg.projectRoot)}`)
  log(`format ${pc.bold(cfg.source.format)}  skin ${pc.bold(cfg.theme.skin)}  base ${pc.bold(cfg.site.base)}`)
  // A site's own plugins run from a copy that can reach mdbook's dependencies.
  cfg.plugins = placeSitePlugins(cfg.plugins, path.join(path.dirname(cfg.build.staging), 'plugins'))
  const model = ingest(cfg)
  // Space-level metadata + generator config from the export fill config that wasn't set explicitly
  // (config.yml still wins; CI/CNAME URL detection still wins over the space's siteUrl).
  applySpaceConfig(cfg, model)
  log(
    `ingested ${pc.bold(model.contentFiles.length)} pages, langs [${model.langs.join(', ')}]`
  )
  const openapiSpecs = await loadOpenapiSpecs(cfg, log)
  // Per-spec auth: the document's own securityScheme supplies the endpoints, the
  // config supplies the client-side bits a document cannot know.
  if (cfg.openapi) {
    cfg.openapi.resolved = Object.fromEntries(
      Object.entries(openapiSpecs).map(([name, m]) => [
        name,
        { servers: m.servers?.map((s) => s.url) || [], auth: authFromSchemes(m.securitySchemes) }
      ])
    )
  }
  if (cfg.pdf) await checkPdfService(cfg)
  const plugins = await loadPlugins(cfg.plugins)
  // Pages plugins add join the site's own before anything is staged, so every
  // rule and every other plugin sees them as pages (src/plugin-pages.mjs).
  const root = path.resolve(cfg.projectRoot) + path.sep
  const added = await addPluginPages(model, plugins, {
    base: cfg.site.base,
    describe: pageDescriber(cfg).describe,
    readFile: (rel) => {
      const abs = path.resolve(cfg.projectRoot, String(rel).replace(/^\/+/, ''))
      if (!abs.startsWith(root)) throw new Error(`${rel} is outside the project folder`)
      return fs.readFileSync(abs, 'utf8')
    },
    warn: (msg) => log(pc.yellow(msg))
  })
  if (added.length) log(`plugins added ${pc.bold(added.length)} page(s)`)
  // After plugin pages, so a page a plugin adds in one language is covered too.
  for (const problem of addTranslationPairs(model, { root: cfg.projectRoot })) log(pc.yellow(problem))
  addLocaleFallbacks(model)
  const staging = stageContent(cfg, model, openapiSpecs, plugins)
  await runStagedHooks(cfg, staging, plugins)
  reportDeadLinks(staging, model)
  await writeVitepressProject(cfg, model, staging)
  return { cfg, model, staging }
}

// Plugins' `staged` hooks: async work over the staged pages, after every page is
// in place (plugin pages, embeds) and before VitePress reads them.
async function runStagedHooks(cfg, staging, plugins) {
  const files = walkMarkdown(staging, { exclude: ['node_modules', 'public', '.vitepress'] })
  const nameOf = (file) => path.relative(staging, file).split(path.sep).join('/')
  for (const p of plugins) {
    if (typeof p.plugin.staged !== 'function') continue
    await p.plugin.staged({
      name: p.name,
      options: p.options || {},
      base: cfg.site.base || '/',
      staging,
      files,
      nameOf,
      mapProse,
      txServer: cfg.txServer || null,
      warn: (msg) => log(pc.yellow(`plugin "${p.name}": ${msg}`)),
      log: (msg) => log(msg)
    })
  }
  // Until v1.15, `tx-server` alone filled {{csc:}}/{{vsc:}} tables; now the
  // terminology plugin does. Say so rather than silently showing cards.
  if (cfg.txServer && !plugins.some((p) => p.name === 'terminology')) {
    const withIncludes = files.filter((f) => {
      let found = false
      mapProse(fs.readFileSync(f, 'utf8'), (s) => ((found ||= /\{\{\s*(csc|vsc)\s*:/.test(s)), s))
      return found
    })
    if (withIncludes.length) {
      log(
        pc.yellow(
          `${withIncludes.length} page(s) include concept tables ({{csc:}}/{{vsc:}}), shown as cards: ` +
            `tables come from the terminology plugin now. Add "plugins: { terminology: true }" to fill them from ${cfg.txServer}.`
        )
      )
    }
  }
}

export async function buildSite(projectRoot, overrides = {}) {
  const { cfg, model, staging } = await prepare(projectRoot, overrides)
  const { build } = await import('vitepress')
  log('building…')
  await build(staging)
  // Book-scope export order. Written from the sidebar model, which only the
  // build has — `mdbook serve` sees the dist alone (src/pdf/manifest.mjs).
  if (cfg.pdf) {
    const manifest = buildPdfManifest({
      sidebars: model.sidebars,
      title: cfg.site.title || model.title,
      defaultLang: model.defaultLang
    })
    fs.writeFileSync(path.join(cfg.build.out, 'pdf-manifest.json'), JSON.stringify(manifest, null, 2))
    const n = Object.values(manifest.locales).reduce((a, l) => a + l.pages.length, 0)
    log(`pdf: manifest written (${n} page(s) across ${Object.keys(manifest.locales).length} locale(s))`)
  }
  writePluginPrivate(cfg.build.out, cfg.pluginPrivate)
  if (cfg.auth && cfg.aclManifest) {
    // A page's content is also in its JS chunk under /assets/, which client-side
    // navigation fetches. Each protected page's chunk is held to the page's own
    // access, or any reader of the site could fetch the page's text by name.
    const chunks = pageChunkAssets(cfg.aclEntries || [], cfg.build.out)
    cfg.aclManifest.assets = [...chunks, ...cfg.aclManifest.assets]
    fs.writeFileSync(path.join(cfg.build.out, 'acl.json'), JSON.stringify(cfg.aclManifest, null, 2))
    const n = Object.keys(cfg.aclManifest.pages).length
    log(`auth: acl.json written (${n} protected page(s), ${cfg.aclManifest.rules.length} rule(s))`)
  }
  // The current version is built; the others go into folders of its output.
  if (cfg.versions) await buildOtherVersions(cfg, log)
  log(pc.green(`done -> ${cfg.build.out}`))
  return cfg.build.out
}

export async function devSite(projectRoot, overrides = {}) {
  const { staging } = await prepare(projectRoot, overrides)
  const { createServer } = await import('vitepress')
  const serverOpts = { port: overrides.port || 5173 }
  if (overrides.host !== undefined) serverOpts.host = overrides.host // expose on the LAN
  const server = await createServer(staging, serverOpts)
  await server.listen()
  server.printUrls()
  return server
}

export { loadConfig }
