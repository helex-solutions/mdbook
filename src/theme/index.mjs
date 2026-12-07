// mdbook default theme — extends VitePress's default theme and layers on
// skin palettes, smart-text styles, and client-side Mermaid rendering. The
// active skin's CSS is imported by the generated staging theme file.
import DefaultTheme from 'vitepress/theme'
import { useRoute, useRouter, useData, withBase } from 'vitepress'
import { h, onMounted, watch, nextTick } from 'vue'
import Comments from './comments.mjs'
import Present from './present.mjs'
import Footer from './footer.mjs'
import Breadcrumbs from './breadcrumbs.mjs'
import Related from './related.mjs'
import { PrerequisitesBefore, PrerequisitesNext } from './prerequisites.mjs'
import Links from './links.mjs'
import Zoom from './zoom.mjs'
import Pdf from './pdf.mjs'
import OpenApi from './openapi.mjs'
import Auth from './auth.mjs'
import Untranslated, { rememberFallback } from './untranslated.mjs'
import { VersionSwitch, OlderVersionNote } from './versions.mjs'
import { renderMermaid } from './mermaid.mjs'
import { pluginSlot, pluginsOnPage } from './plugins.mjs'
import './styles/base.css'
import './styles/smart-text.css'
import './styles/print.css'

// Mark the .links-list row whose link points at the current page as current.
function markCurrentLink() {
  if (typeof document === 'undefined') return
  const here = location.pathname.replace(/index\.html$/, '').replace(/\.html$/, '').replace(/\/$/, '')
  document.querySelectorAll('.vp-doc ul.links-list > li').forEach((li) => {
    const a = li.querySelector(':scope > a')
    const href = a?.getAttribute('href')
    if (!href || /^(https?:)?\/\//.test(href)) return li.classList.remove('is-current')
    const target = href.replace(/\.html$/, '').replace(/\/$/, '')
    li.classList.toggle('is-current', target === here)
  })
}


export default {
  extends: DefaultTheme,
  // Mount the (optional) comments widget after the article body, and the
  // presentation-mode controls once per layout.
  Layout: () =>
    h(DefaultTheme.Layout, null, {
      'nav-bar-content-after': () => [h(VersionSwitch), h(Zoom), h(Pdf), h(Auth), ...pluginSlot('nav-bar-content-after')],
      'doc-before': () => [h(OlderVersionNote), h(Untranslated), h(Breadcrumbs), h(PrerequisitesBefore), ...pluginSlot('doc-before')],
      'doc-after': () => [h(PrerequisitesNext), h(Related), h(Links), ...pluginSlot('doc-after'), h(Comments)],
      'layout-bottom': () => [h(Footer), h(Present), h(OpenApi), ...pluginSlot('layout-bottom')]
    }),
  setup() {
    const route = useRoute()
    const router = useRouter()
    const { frontmatter } = useData()
    // Locale-switch redirect stubs (see src/ingest/owliki.mjs): a page carrying a
    // `redirect` front-matter bounces to its real translation. This makes the
    // language switcher land on the translated page even when its slug differs
    // per locale (e.g. /lt/build -> /lt/versijos).
    const redirectIfNeeded = () => {
      const to = frontmatter.value?.redirect
      if (to && typeof window !== 'undefined') {
        rememberFallback(frontmatter.value)
        router.go(withBase(to))
        return true
      }
      return false
    }
    const run = () => {
      renderMermaid()
      markCurrentLink()
      pluginsOnPage(withBase('/'))
    }
    onMounted(() => {
      if (redirectIfNeeded()) return
      run()
      watch(
        () => route.path,
        () => nextTick(() => {
          if (!redirectIfNeeded()) run()
        })
      )
    })
  }
}
