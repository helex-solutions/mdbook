// Presentation / focus mode: a floating button that goes fullscreen and hides
// the nav, sidebar and on-this-page aside so only the article ("data part") is
// shown — for presenting to an audience. In that mode, prev/next buttons (and
// ←/→ keys) move through pages in sidebar order; on a page with `slides: true`
// they move through its slides first (see slides.mjs).
import { defineComponent, h, ref, computed, watch, nextTick, onMounted, onBeforeUnmount } from 'vue'
import { useData, useRouter, useRoute, withBase } from 'vitepress'
import { contentRoot, splitSlides, showSlide, clearSlides, slideFromHash, keyIsForField } from './slides.mjs'

function flatten(items, out = []) {
  for (const it of items || []) {
    if (it.link) out.push({ text: it.text, link: it.link })
    if (it.items) flatten(it.items, out)
  }
  return out
}
const norm = (p) => (p || '').replace(/\.html$/, '').replace(/\/$/, '') || '/'

const SVG = (body) =>
  `<svg viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'>${body}</svg>`
const ICON_ENTER = SVG("<path d='M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3'/>")
const ICON_EXIT = SVG("<path d='M8 3v3a2 2 0 0 1-2 2H3M21 8h-3a2 2 0 0 1-2-2V3M3 16h3a2 2 0 0 1 2 2v3M16 21v-3a2 2 0 0 1 2-2h3'/>")
const ICON_PREV = SVG("<path d='m15 18-6-6 6-6'/>")
const ICON_NEXT = SVG("<path d='m9 18 6-6-6-6'/>")

export default defineComponent({
  name: 'MdbookPresent',
  setup() {
    const { theme, page, frontmatter } = useData()
    const router = useRouter()
    const route = useRoute()
    const presenting = ref(false)
    // Slides of the current page: how many (0 = not a slide page), which one.
    const slides = ref(0)
    const slide = ref(0)
    let arriveAtEnd = false

    const list = computed(() => {
      let sb = theme.value.sidebar
      if (sb && !Array.isArray(sb)) {
        const p = '/' + (page.value.relativePath || '')
        sb = Object.entries(sb).find(([k]) => p.startsWith(k))?.[1] || Object.values(sb)[0] || []
      }
      return flatten(sb)
    })
    const cur = computed(() =>
      norm('/' + (page.value.relativePath || '').replace(/(^|\/)index\.md$/, '$1').replace(/\.md$/, ''))
    )
    const idx = computed(() => list.value.findIndex((x) => norm(x.link) === cur.value))
    const prev = computed(() => (idx.value > 0 ? list.value[idx.value - 1] : null))
    const next = computed(() =>
      idx.value >= 0 && idx.value < list.value.length - 1 ? list.value[idx.value + 1] : null
    )
    const go = (item) => item && router.go(withBase(item.link))

    const mark = (k) => {
      slide.value = k
      showSlide(contentRoot(), k)
      history.replaceState(history.state, '', `${location.pathname}${location.search}#slide-${k + 1}`)
      window.scrollTo(0, 0)
    }
    // Cut the page into slides if it asks for it, on entering the mode and on
    // every page reached in it.
    function setSlides() {
      const root = contentRoot()
      clearSlides(root)
      document.documentElement.classList.remove('mdbook-slides')
      slides.value = 0
      if (!presenting.value || !frontmatter.value?.slides) return
      const n = splitSlides(root)
      if (n < 2) return clearSlides(root)
      slides.value = n
      document.documentElement.classList.add('mdbook-slides')
      const fromHash = slideFromHash(location.hash, n)
      mark(fromHash ?? (arriveAtEnd ? n - 1 : 0))
    }
    function forward() {
      if (slides.value && slide.value < slides.value - 1) return mark(slide.value + 1)
      arriveAtEnd = false
      go(next.value)
    }
    function back() {
      if (slides.value && slide.value > 0) return mark(slide.value - 1)
      arriveAtEnd = true
      go(prev.value)
    }

    async function enter() {
      presenting.value = true
      document.documentElement.classList.add('mdbook-present')
      arriveAtEnd = false
      setSlides()
      try {
        await document.documentElement.requestFullscreen()
      } catch {
        /* fullscreen may be blocked; focus mode still applies */
      }
    }
    function exit() {
      presenting.value = false
      document.documentElement.classList.remove('mdbook-present')
      setSlides()
      if (/^#slide-\d+$/.test(location.hash)) history.replaceState(history.state, '', `${location.pathname}${location.search}`)
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {})
    }
    const toggle = () => (presenting.value ? exit() : enter())

    onMounted(() => {
      // Re-sync if the component remounts while the class is still applied.
      presenting.value = document.documentElement.classList.contains('mdbook-present')
      const onFs = () => {
        if (!document.fullscreenElement && presenting.value) exit()
      }
      const onKey = (e) => {
        if (!presenting.value || e.altKey || e.ctrlKey || e.metaKey) return
        if (e.key === 'Escape') return exit()
        // An arrow in a form field or a group of choices is for that field.
        if (keyIsForField(e.target)) return
        if (e.key === 'ArrowRight' || e.key === 'PageDown') {
          e.preventDefault()
          forward()
        } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
          e.preventDefault()
          back()
        }
      }
      // A page reached while presenting: its slides, once it is on screen.
      watch(
        () => route.path,
        () => nextTick(() => {
          setSlides()
          arriveAtEnd = false
        })
      )
      document.addEventListener('fullscreenchange', onFs)
      window.addEventListener('keydown', onKey)
      onBeforeUnmount(() => {
        document.removeEventListener('fullscreenchange', onFs)
        window.removeEventListener('keydown', onKey)
      })
    })

    const ico = (svg) => h('span', { class: 'mp-ico', innerHTML: svg })

    return () => {
      const els = []
      if (presenting.value) {
        const inSlides = slides.value > 0
        const backTitle = inSlides && slide.value > 0 ? 'Previous slide' : prev.value ? `Previous: ${prev.value.text}` : 'No previous page'
        const fwdTitle = inSlides && slide.value < slides.value - 1 ? 'Next slide' : next.value ? `Next: ${next.value.text}` : 'No next page'
        els.push(
          h('button', { class: 'mp-btn mp-prev', title: backTitle, 'aria-label': backTitle, disabled: !(inSlides && slide.value > 0) && !prev.value, onClick: back }, [ico(ICON_PREV)])
        )
        if (inSlides) els.push(h('span', { class: 'mp-count', 'aria-live': 'polite' }, `${slide.value + 1} / ${slides.value}`))
        els.push(
          h('button', { class: 'mp-btn mp-next', title: fwdTitle, 'aria-label': fwdTitle, disabled: !(inSlides && slide.value < slides.value - 1) && !next.value, onClick: forward }, [ico(ICON_NEXT)])
        )
      }
      els.push(
        h(
          'button',
          {
            class: ['mp-btn', 'mp-toggle', { 'is-on': presenting.value }],
            title: presenting.value ? 'Exit presentation (Esc)' : 'Presentation mode',
            'aria-label': 'Toggle presentation mode',
            onClick: toggle
          },
          [ico(presenting.value ? ICON_EXIT : ICON_ENTER)]
        )
      )
      return h('div', { class: 'mdbook-present-ui' }, els)
    }
  }
})
