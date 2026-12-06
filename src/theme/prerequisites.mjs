// Prerequisites on the page (resolved at build time, see
// src/ingest/prerequisites.mjs): what to read first, above the text, and what
// this page leads on to, below it. Renders nothing on a page without either.
import { defineComponent, h } from 'vue'
import { useData, withBase } from 'vitepress'

const links = (list) =>
  list.map((p, i) => [i ? ', ' : null, h('a', { href: withBase(p.link) }, p.text)]).flat().filter(Boolean)

export const PrerequisitesBefore = defineComponent({
  name: 'MdbookPrerequisitesBefore',
  setup() {
    const { frontmatter } = useData()
    return () => {
      const p = frontmatter.value?.prerequisiteLinks
      if (!p?.before?.length) return null
      return h('aside', { class: 'mdbook-prereq', 'aria-label': 'Before this page' }, [
        h('p', { class: 'mdbook-prereq-line' }, [h('strong', null, 'Before this page: '), ...links(p.before)]),
        p.path?.length
          ? h('details', { class: 'mdbook-prereq-path' }, [
              h('summary', null, `The whole path, ${p.path.length} pages`),
              h('ol', null, p.path.map((x) => h('li', null, [h('a', { href: withBase(x.link) }, x.text)])))
            ])
          : null
      ])
    }
  }
})

export const PrerequisitesNext = defineComponent({
  name: 'MdbookPrerequisitesNext',
  setup() {
    const { frontmatter } = useData()
    return () => {
      const next = frontmatter.value?.prerequisiteLinks?.next
      if (!next?.length) return null
      return h('aside', { class: 'mdbook-prereq is-next', 'aria-label': 'Leads on to' }, [
        h('p', { class: 'mdbook-prereq-line' }, [h('strong', null, 'Leads on to: '), ...links(next)])
      ])
    }
  }
})
