// A note on the page the language switcher fell back to.
//
// A page with no translation has a redirect stub at the address the switcher offers
// (src/locale-fallbacks.mjs). The stub carries `fallbackFrom:`, the page the reader
// was on; following it, the theme leaves the pair in sessionStorage, and this
// component shows it on the page it lands on, with a way back. Once the reader moves
// on, the note is gone.
import { defineComponent, h, ref, watch, onMounted } from 'vue'
import { useRoute, useData, withBase } from 'vitepress'

export const UNTRANSLATED_KEY = 'mdbook-untranslated'

// What the note says, in the language of the page it is on. English for the rest.
const TEXT = {
  en: ['The page you were reading is not available in this language, so this is the nearest page that is.', 'Back to it'],
  lt: ['Puslapis, kurį skaitėte, šia kalba neišverstas, todėl atvertas artimiausias puslapis, kuris išverstas.', 'Grįžti į jį'],
  de: ['Die Seite, die Sie gelesen haben, gibt es in dieser Sprache nicht. Dies ist die nächste Seite, die es gibt.', 'Zurück zur Seite'],
  et: ['Lehte, mida lugesite, selles keeles ei ole, seega avati lähim leht, mis on olemas.', 'Tagasi selle juurde'],
  ru: ['Страницы, которую вы читали, нет на этом языке, поэтому открыта ближайшая страница, которая есть.', 'Вернуться к ней']
}

// '/b/lt/guide/' and '/lt/guide.html' both name '/lt/guide'.
export const samePage = (a, b) => {
  const norm = (p) => String(p || '').replace(/index(\.html)?$/, '').replace(/\.html$/, '').replace(/\/$/, '')
  return norm(a) === norm(b)
}

// Called by the theme as it follows a stub's redirect.
export function rememberFallback(frontmatter) {
  if (typeof sessionStorage === 'undefined' || !frontmatter?.fallbackFrom) return
  try {
    sessionStorage.setItem(UNTRANSLATED_KEY, JSON.stringify({ to: frontmatter.redirect, from: frontmatter.fallbackFrom }))
  } catch {}
}

export default defineComponent({
  name: 'MdbookUntranslated',
  setup() {
    const route = useRoute()
    const { lang } = useData()
    const note = ref(null)
    const check = () => {
      let saved = null
      try {
        saved = JSON.parse(sessionStorage.getItem(UNTRANSLATED_KEY) || 'null')
      } catch {}
      if (saved && samePage(withBase(saved.to), route.path)) {
        note.value = saved
      } else {
        note.value = null
        try {
          sessionStorage.removeItem(UNTRANSLATED_KEY)
        } catch {}
      }
    }
    onMounted(() => {
      check()
      watch(() => route.path, check)
    })
    return () => {
      if (!note.value) return null
      const [text, back] = TEXT[String(lang.value || 'en').split('-')[0]] || TEXT.en
      return h('aside', { class: 'mdbook-untranslated', role: 'note' }, [
        h('span', null, text + ' '),
        h('a', { href: withBase(note.value.from) }, back)
      ])
    }
  }
})
