// Builds a VitePress user-config object from mdbook's normalized site bundle.
// Called by the generated staging `.vitepress/config.mjs`.
import { fileURLToPath } from 'node:url'
import { applyMarkdown } from './markdown/index.mjs'
import { attrsOptions } from './markdown/attributes.mjs'
import { MDBOOK_ELEMENTS } from './ingest/sanitize.mjs'
import { markdownHooks } from './plugins.mjs'
import { anchorText } from './raised.mjs'
import { searchHtml } from './search.mjs'

const RAISED = fileURLToPath(new URL('./raised.mjs', import.meta.url))

// `openapi.proxy` -> Vite dev-server proxy. Requests from the try-it console
// then leave the browser same-origin and are forwarded by the dev server, so an
// API that sends no CORS headers is still reachable while developing locally.
// `changeOrigin` makes the upstream see its own Host, which virtual-hosted APIs
// (and TLS SNI) require.
function proxyConfig(bundle) {
  const proxy = bundle.openapi?.proxy
  if (!proxy || !Object.keys(proxy).length) return {}
  return {
    proxy: Object.fromEntries(
      Object.entries(proxy).map(([path, target]) => [
        path,
        typeof target === 'string' ? { target, changeOrigin: true, secure: true } : target
      ])
    )
  }
}

// The search index is made from a page's HTML without its tags. VitePress keeps a key
// that starts with `_` out of the browser.
const SEARCH = {
  provider: 'local',
  options: {
    _render: async (src, env, md) => {
      const html = md.render(src, env)
      // A custom renderer replaces VitePress's own check, which keeps a page out.
      return env.frontmatter?.search === false ? '' : searchHtml(html)
    }
  }
}

// Apply this before Vue compiles the theme, including the server build.
// The displayed Ctrl / Cmd comes from CSS. Give K the same treatment and
// expose the shortcuts separately from the translated button name.
function localSearchPlugin() {
  return {
    name: 'mdbook:local-search',
    enforce: 'pre',
    transform(code, id) {
      const match = /\/vitepress\/dist\/client\/theme-default\/components\/(VPNavBarSearchButton|VPLocalSearchBox)\.vue$/.exec(id)
      if (!match) return null
      if (match[1] === 'VPNavBarSearchButton') {
        const key = '<kbd class="DocSearch-Button-Key">K</kbd>'
        if (!code.includes(key)) return null
        return code
          .replace('class="DocSearch DocSearch-Button"', '$& aria-haspopup="dialog" aria-keyshortcuts="Control+k Meta+k /"')
          .replace('class="DocSearch-Button-Keys"', '$& aria-hidden="true"')
          .replace(key, '<kbd class="DocSearch-Button-Key" data-key="K"></kbd>')
          .replace('</style>', '.DocSearch-Button-Key[data-key]::after { content: attr(data-key) }\n</style>')
      }
      // The dialog already traps focus and closes on Escape. Keep the input's
      // own label and list controls, and drop the outer button's attributes.
      const dialog = code.replace(
        /role="button"\s+:aria-owns="[^"]+"\s+aria-expanded="true"\s+aria-haspopup="listbox"\s+aria-labelledby="localsearch-label"(?=\s+class="VPLocalSearchBox")/,
        'role="dialog" aria-modal="true" :aria-label="buttonText"'
      )
      return dialog === code ? null : dialog
    }
  }
}

// VitePress reads the outline from the headings in the page. `null` when its source
// no longer has the line this changes.
const OUTLINE_LINE = 'title: serializeHeader(el)'
export function outlineSource(code) {
  if (!code.includes(OUTLINE_LINE)) return null
  return `import { raisedHeading } from ${JSON.stringify(RAISED)}\n` + code.replace(OUTLINE_LINE, 'title: serializeHeader(raisedHeading(el))')
}

// Without this change an outline shows 10⁹ as 109, which no one would notice. So a
// VitePress that has another file or another line stops the build.
const OUTLINE_CHANGED =
  `mdbook cannot mark raised and lowered numbers in the outline: this version of VitePress has no line "${OUTLINE_LINE}" ` +
  'in dist/client/theme-default/composables/outline.js. Install the VitePress version that mdbook was tested with, ' +
  'or change outlineSource in mdbook\'s src/vitepress.mjs to the new line.'

export function outlinePlugin() {
  let building = false
  let done = false
  return {
    name: 'mdbook:outline',
    enforce: 'pre',
    configResolved(config) {
      building = config.command === 'build'
    },
    transform(code, id) {
      if (!/\/theme-default\/composables\/outline\.js/.test(id)) return null
      const changed = outlineSource(code)
      if (changed === null) this.error(OUTLINE_CHANGED)
      done = true
      return changed
    },
    // The browser and the server are built at the same time, and share this plugin.
    buildEnd(error) {
      if (building && !error && !done) this.error(OUTLINE_CHANGED)
    }
  }
}

// Merge the auto-generated sidebar with user overrides/extensions from .mdbook.
// `generated` is a sidebar array (from SUMMARY.md) or a multi-sidebar object
// (auto-derived from the folder tree, keyed by section path).
function resolveSidebar(generated, userSidebar, userExtra) {
  if (userSidebar) return userSidebar // full override
  if (generated && !Array.isArray(generated)) {
    if (!userExtra?.length) return generated
    const out = {}
    for (const [k, v] of Object.entries(generated)) out[k] = [...v, ...userExtra]
    return out
  }
  return [...(generated || []), ...(userExtra || [])]
}

function resolveNav(generated, userNav) {
  return [...(generated || []), ...(userNav || [])]
}

// Prefix an internal link with the locale (/build -> /lt/build, / -> /lt/), so a
// shared menu points at the current locale instead of the default one. External
// links, anchors and already-prefixed links are left untouched.
function localizeLink(link, lang) {
  if (typeof link !== 'string' || !link.startsWith('/')) return link
  if (link === `/${lang}` || link.startsWith(`/${lang}/`)) return link
  return link === '/' ? `/${lang}/` : `/${lang}${link}`
}

function localizeMenu(items, lang) {
  if (!Array.isArray(items)) return items
  return items.map((item) => {
    const out = { ...item }
    if (out.link) out.link = localizeLink(out.link, lang)
    if (Array.isArray(out.items)) out.items = localizeMenu(out.items, lang)
    return out
  })
}

function themeConfigFor(bundle, lang) {
  const isDefault = lang === bundle.defaultLang
  const loc = (bundle.userLocales && bundle.userLocales[lang]) || {}
  // Per-locale menu: an explicit override wins; otherwise the shared config is
  // reused, with its internal links localized to this locale (so a shared nav on
  // /<lang>/ pages links within that locale, not back to the default language).
  const userNav = loc.nav != null ? loc.nav : isDefault ? bundle.userNav : localizeMenu(bundle.userNav, lang)
  const userSidebar = loc.sidebar != null ? loc.sidebar : bundle.userSidebar
  const userSidebarExtra =
    loc.sidebarExtra != null
      ? loc.sidebarExtra
      : isDefault
        ? bundle.userSidebarExtra
        : localizeMenu(bundle.userSidebarExtra, lang)
  return {
    nav: resolveNav(bundle.navs?.[lang], userNav),
    sidebar: resolveSidebar(bundle.sidebars?.[lang], userSidebar, userSidebarExtra),
    ...(bundle.search ? { search: SEARCH } : {}),
    ...(bundle.logo ? { logo: bundle.logo } : {}),
    ...(bundle.comments ? { comments: bundle.comments } : {}),
    ...(bundle.footer ? { footer: bundle.footer } : {}),
    ...(bundle.openapi ? { openapi: bundle.openapi } : {}),
    ...(bundle.auth ? { auth: bundle.auth } : {}),
    ...(bundle.pdf ? { pdf: bundle.pdf } : {}),
    ...(bundle.versions ? { versions: bundle.versions } : {}),
    outline: bundle.outline || [2, 3]
  }
}

// The route path for a page (base-less), matching VitePress' own sitemap logic.
export function routeFor(relativePath, cleanUrls) {
  return (relativePath || '')
    .replace(/(^|\/)index\.md$/, '$1')
    .replace(/\.md$/, cleanUrls ? '' : '.html')
}

// sitemap.xml without the redirect stubs, as entries or as another language's link.
// An older version of a versioned site (src/versions.mjs): kept out of search
// engines, so a search finds the current version's page rather than v1's.
export const isOlderVersion = (bundle) => !!bundle.versions && bundle.versions.name !== bundle.versions.current

export function sitemapConfig(bundle) {
  const skip = new Set((bundle.redirectPages || []).map((d) => routeFor(d, bundle.cleanUrls ?? true)))
  return {
    hostname: bundle.siteUrl,
    transformItems: (items) =>
      items
        .filter((i) => !skip.has(i.url))
        .map((i) => (i.links ? { ...i, links: i.links.filter((l) => !skip.has(l.url)) } : i))
  }
}

// Resolve an image path/URL to an absolute URL (needs the site URL for
// site-relative paths). Returns null if it can't be made absolute.
export function absImage(image, siteUrl) {
  if (!image) return null
  if (/^https?:\/\//i.test(image)) return image
  return siteUrl ? new URL(String(image).replace(/^\//, ''), siteUrl).toString() : null
}

// Per-page Open Graph / Twitter / canonical / JSON-LD tags. Runs as a VitePress
// build hook so each page carries its own title, description, image and (when the
// canonical site URL is known) absolute URL.
function seoHead(bundle) {
  const { siteUrl, title: siteName, description: siteDesc, cleanUrls, defaultLang } = bundle
  const imageUrl = absImage(bundle.image, siteUrl)
  return (ctx) => {
    const pd = ctx.pageData || {}
    // A redirect stub is not a page: keep it out of search engines.
    if (pd.frontmatter?.redirect) return [['meta', { name: 'robots', content: 'noindex' }]]
    const older = isOlderVersion(bundle) ? [['meta', { name: 'robots', content: 'noindex, follow' }]] : []
    const title = pd.title || ctx.title || siteName
    const description = pd.description || ctx.description || siteDesc || ''
    const isHome = (pd.relativePath || '').replace(/(^|\/)index\.md$/, '$1') === ''
    const url = siteUrl ? new URL(routeFor(pd.relativePath, cleanUrls ?? true), siteUrl).toString() : null
    const tags = [
      ['meta', { property: 'og:type', content: isHome ? 'website' : 'article' }],
      ['meta', { property: 'og:title', content: title }],
      ['meta', { property: 'og:site_name', content: siteName }],
      ['meta', { name: 'twitter:card', content: imageUrl ? 'summary_large_image' : 'summary' }],
      ['meta', { name: 'twitter:title', content: title }]
    ]
    if (description) {
      tags.push(['meta', { property: 'og:description', content: description }])
      tags.push(['meta', { name: 'twitter:description', content: description }])
    }
    // Authored keywords (from the Owliki export) -> <meta name="keywords">.
    const keywords = pd.frontmatter?.keywords
    const keywordsContent = Array.isArray(keywords) ? keywords.join(', ') : keywords
    if (keywordsContent) tags.push(['meta', { name: 'keywords', content: keywordsContent }])
    if (imageUrl) {
      tags.push(['meta', { property: 'og:image', content: imageUrl }])
      tags.push(['meta', { name: 'twitter:image', content: imageUrl }])
    }
    if (url) {
      tags.push(['meta', { property: 'og:url', content: url }])
      tags.push(['link', { rel: 'canonical', href: url }])
    }
    // Stable wiki identifiers (space + page code) for downstream tooling. The
    // earlier spelling of these two tags is no longer emitted: anything outside
    // this repo reading it stops finding it, which is the point of retiring a
    // name rather than carrying it. Giscus threading is unaffected — it reads
    // the frontmatter code, not the tag, and the discussion TERM is the code
    // either way.
    if (bundle.spaceCode) {
      tags.push(['meta', { name: 'owliki:space', content: bundle.spaceCode }])
    }
    // Per-page PDF layout directives (README "PDF export"). Carried into the
    // built HTML as a meta tag because that is the only channel the export has:
    // it reads `dist/**.html`, not the staged markdown, so frontmatter that
    // stays in pageData alone is invisible to it.
    const pdfDirectives = pd.frontmatter?.pdf
    if (pdfDirectives && typeof pdfDirectives === 'object') {
      tags.push(['meta', { name: 'mdbook-pdf', content: JSON.stringify(pdfDirectives) }])
    }
    if (pd.frontmatter?.owlikiPage) {
      tags.push(['meta', { name: 'owliki:page', content: pd.frontmatter.owlikiPage }])
    }
    // JSON-LD structured data (WebSite on the home page, TechArticle elsewhere).
    const lang = pd.frontmatter?.lang || defaultLang || 'en'
    const ld = isHome
      ? { '@context': 'https://schema.org', '@type': 'WebSite', name: siteName, inLanguage: lang, ...(siteUrl ? { url: siteUrl } : {}), ...(siteDesc ? { description: siteDesc } : {}) }
      : {
          '@context': 'https://schema.org',
          '@type': 'TechArticle',
          headline: title,
          inLanguage: lang,
          ...(description ? { description } : {}),
          ...(url ? { url } : {}),
          ...(imageUrl ? { image: imageUrl } : {}),
          isPartOf: { '@type': 'WebSite', name: siteName, ...(siteUrl ? { url: siteUrl } : {}) }
        }
    tags.push(['script', { type: 'application/ld+json' }, JSON.stringify(ld)])
    return [...older, ...tags]
  }
}

export function createMdbookConfig(bundle, { plugins = [] } = {}) {
  const { defaultLang, langs = [defaultLang], spaceNames = {} } = bundle

  const markdown = {
    // Owliki renders single newlines as <br> (markdown-it breaks:true).
    breaks: bundle.breaks ?? false,
    // VitePress loads markdown-it-attrs itself, before `config` below runs.
    attrs: attrsOptions,
    anchor: { getTokensText: anchorText },
    config: (md) =>
      applyMarkdown(md, {
        web: bundle.web,
        txServer: bundle.txServer,
        spaceCode: bundle.spaceCode,
        pageSlugs: bundle.pageSlugs,
        // Portal context (multi-space builds): page/asset links resolve within
        // the page's own mount, derived from env.relativePath at render time.
        portal: bundle.portal || false,
        spaceMounts: bundle.spaceMounts || null,
        spaceSlugs: bundle.spaceSlugs || null,
        spaceLangSlugs: bundle.spaceLangSlugs || null,
        langs: bundle.langs || [],
        assetBase: bundle.assetBase || '/attachments',
        // Unset -> ```plantuml renders as a code block and nothing is fetched.
        plantumlServer: bundle.plantumlServer || null,
        // Enabled plugins' markdown rules run last, so they see every fence first.
        extraPlugins: markdownHooks(plugins, bundle.base || '/')
        // langPrefix is applied per-locale below via separate md instances is not
        // possible in VitePress (single md), so page: links resolve to root-relative;
        // acceptable because slugs are unique per space.
      }),
    lineNumbers: bundle.lineNumbers ?? false
  }

  const base = {
    title: bundle.title,
    description: bundle.description || '',
    base: bundle.base || '/',
    ...(bundle.outDir ? { outDir: bundle.outDir } : {}),
    cleanUrls: bundle.cleanUrls ?? true,
    ignoreDeadLinks: true,
    lastUpdated: true,
    // SEO: sitemap.xml (when the canonical URL is known) + per-page OG tags.
    ...(bundle.siteUrl && !isOlderVersion(bundle) ? { sitemap: sitemapConfig(bundle) } : {}),
    // Wide layout is a class on <html> rather than a body class so the stylesheet
    // can widen the fixed nav/sidebar too. Set from <head>, before first paint,
    // so a wide page never flashes at the default (narrow) measure.
    ...(bundle.wide
      ? { head: [['script', {}, "document.documentElement.classList.add('mdbook-wide')"]] }
      : {}),
    transformHead: seoHead(bundle),
    markdown,
    vue: { template: { compilerOptions: { isCustomElement: (tag) => MDBOOK_ELEMENTS.has(tag) } } },
    vite: {
      plugins: bundle.search ? [outlinePlugin(), localSearchPlugin()] : [outlinePlugin()],
      // Don't watch mdbook's own source as config deps — editing the tool while a
      // project dev server runs would otherwise restart it (Shiki-dispose race).
      server: {
        ...(bundle.mdbookDir ? { watch: { ignored: [`${bundle.mdbookDir}/**`] } } : {}),
        ...proxyConfig(bundle)
      }
    }
  }

  // Single language: flat config. Multiple: VitePress `locales`.
  if (langs.length <= 1) {
    return {
      ...base,
      lang: defaultLang,
      themeConfig: themeConfigFor(bundle, defaultLang)
    }
  }

  const locales = {}
  for (const lang of langs) {
    const isDefault = lang === defaultLang
    const label = bundle.userLocales?.[lang]?.label || spaceNames[lang] || lang.toUpperCase()
    locales[isDefault ? 'root' : lang] = {
      label,
      lang,
      ...(isDefault ? {} : { link: `/${lang}/` }),
      themeConfig: themeConfigFor(bundle, lang)
    }
  }
  // Top-level themeConfig carries locale-independent settings (search index is
  // built once, across all locales).
  const themeConfig = bundle.search ? { search: SEARCH } : {}
  return { ...base, themeConfig, locales }
}
