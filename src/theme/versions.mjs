// The version switcher in the top bar, and the note on an older version's pages.
//
// themeConfig.versions (src/versions.mjs) lists every version's address and says
// which one this build is. Which pages each version has is read on demand from
// versions.json at the site's base, written once every version is built, so the
// switcher lands on the same page where the other version has it. Versions are
// separate builds: going to one is a full page load, never the router.
import { defineComponent, h, ref, computed, onMounted, watch } from 'vue'
import { useData, useRoute } from 'vitepress'
import { switchTarget } from './versions-core.mjs'

let manifest = null
function loadManifest(root) {
  manifest ||= fetch(`${root}versions.json`)
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null)
  return manifest
}

// The address of this page in version `to`, once versions.json says what it has.
async function targetIn(v, to, cleanUrls) {
  const m = await loadManifest(v.root)
  const from = v.list.find((x) => x.name === v.name)
  const routes = m?.versions?.find((x) => x.name === to.name)?.routes || null
  return switchTarget({ pathname: location.pathname, from: from.path, to: to.path, routes, cleanUrls })
}

export const VersionSwitch = defineComponent({
  name: 'MdbookVersionSwitch',
  setup() {
    const { theme, site } = useData()
    const v = computed(() => theme.value.versions)
    const go = async (e) => {
      const to = v.value.list.find((x) => x.name === e.target.value)
      if (!to || to.name === v.value.name) return
      e.target.disabled = true
      location.assign(await targetIn(v.value, to, site.value.cleanUrls))
    }
    return () => {
      if (!v.value || v.value.list.length < 2) return null
      return h('label', { class: 'mdbook-version', title: 'Version' }, [
        h('span', { class: 'mdbook-version-label' }, 'Version'),
        h(
          'select',
          { onChange: go, 'aria-label': 'Version' },
          v.value.list.map((x) => h('option', { value: x.name, selected: x.name === v.value.name }, x.label))
        )
      ])
    }
  }
})

// What the note says, in the page's language: {this} and {current} are the labels.
const TEXT = {
  en: ['This is the documentation for {this}. The current version is {current}.', 'Read this page there'],
  lt: ['Tai {this} dokumentacija. Dabartinė versija – {current}.', 'Skaityti šį puslapį joje'],
  de: ['Dies ist die Dokumentation für {this}. Die aktuelle Version ist {current}.', 'Diese Seite dort lesen'],
  et: ['See on versiooni {this} dokumentatsioon. Praegune versioon on {current}.', 'Loe seda lehte seal'],
  ru: ['Это документация для {this}. Текущая версия — {current}.', 'Читать эту страницу там']
}

export const OlderVersionNote = defineComponent({
  name: 'MdbookOlderVersionNote',
  setup() {
    const { theme, site, lang } = useData()
    const route = useRoute()
    const v = computed(() => theme.value.versions)
    const current = computed(() => v.value?.list.find((x) => x.name === v.value.current))
    const href = ref(null)
    const update = async () => {
      if (!v.value || v.value.name === v.value.current) return
      href.value = current.value.path
      href.value = await targetIn(v.value, current.value, site.value.cleanUrls)
    }
    onMounted(() => {
      update()
      watch(() => route.path, update)
    })
    return () => {
      if (!v.value || v.value.name === v.value.current || !current.value) return null
      const here = v.value.list.find((x) => x.name === v.value.name)
      const [text, link] = TEXT[String(lang.value || 'en').split('-')[0]] || TEXT.en
      return h('aside', { class: 'mdbook-older-version', role: 'note' }, [
        h('span', null, text.replace('{this}', here?.label || v.value.name).replace('{current}', current.value.label) + ' '),
        // target: a full page load, not the router: the current version is another build.
        h('a', { href: href.value || current.value.path, target: '_self' }, link)
      ])
    }
  }
})
