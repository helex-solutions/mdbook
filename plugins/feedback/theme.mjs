// Browser side of feedback: the question under each page. It asks the server
// for this page's state first; where there is no such route (a static host, the
// preview server) nothing is shown at all.
import { defineComponent, h, ref, onMounted, watch } from 'vue'
import { useRoute, withBase } from 'vitepress'
import './feedback.css'

// The page as the server knows it: the route without the site's base.
export function pageOf(routePath, base) {
  const b = base.endsWith('/') ? base : base + '/'
  return '/' + (routePath.startsWith(b) ? routePath.slice(b.length) : routePath.replace(/^\//, ''))
}

// On a site without sign-in the browser makes up an id for itself, so that
// answering again replaces the answer instead of adding one.
function voterId() {
  try {
    let id = localStorage.getItem('mdbook-feedback-voter')
    if (!/^[a-z0-9]{16,40}$/.test(id || '')) {
      id = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => (b % 36).toString(36)).join('') + 'aaaa'
      localStorage.setItem('mdbook-feedback-voter', id)
    }
    return id
  } catch {
    return ''
  }
}

const Feedback = defineComponent({
  name: 'MdbookFeedback',
  props: { options: { type: Object, default: () => ({}) } },
  setup(props) {
    const route = useRoute()
    const state = ref(null) // null: not shown
    const vote = ref(null)
    const note = ref('')
    const sent = ref(false)
    const error = ref('')
    const api = (p) => withBase(`/_plugin/feedback/${p}`)
    const page = () => pageOf(route.path, withBase('/'))

    async function load() {
      state.value = null
      sent.value = false
      error.value = ''
      try {
        const q = new URLSearchParams({ page: page(), voter: voterId() })
        const res = await fetch(`${api('state')}?${q}`, { headers: { Accept: 'application/json' } })
        if (!res.ok || !(res.headers.get('content-type') || '').includes('json')) return
        const data = await res.json()
        vote.value = data.vote
        note.value = data.note || ''
        state.value = data
      } catch {}
    }

    async function send(next) {
      error.value = ''
      vote.value = next
      try {
        const res = await fetch(api('vote'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ page: page(), vote: next, note: note.value, voter: voterId() })
        })
        const data = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`)
        return true
      } catch (e) {
        error.value = String(e.message || e)
        return false
      }
    }

    onMounted(load)
    watch(() => route.path, load)

    return () => {
      const s = state.value
      if (!s) return null
      const l = props.options.labels || {}
      const parts = [h('span', { class: 'mdbook-feedback-question' }, l.question)]
      if (s.canVote) {
        for (const v of ['yes', 'no']) {
          parts.push(
            h(
              'button',
              {
                type: 'button',
                class: ['mdbook-feedback-vote', { 'is-picked': vote.value === v }],
                'aria-pressed': vote.value === v ? 'true' : 'false',
                onClick: async () => {
                  sent.value = false
                  await send(v)
                }
              },
              l[v]
            )
          )
        }
      }
      const rows = [h('div', { class: 'mdbook-feedback-row' }, parts)]
      if (s.canVote && vote.value && !sent.value) {
        rows.push(
          h('div', { class: 'mdbook-feedback-note' }, [
            h('textarea', {
              rows: 2,
              maxlength: 1000,
              placeholder: l.note,
              'aria-label': l.note,
              value: note.value,
              onInput: (e) => (note.value = e.target.value)
            }),
            h(
              'button',
              {
                type: 'button',
                class: 'mdbook-feedback-send',
                onClick: async () => {
                  if (await send(vote.value)) sent.value = true
                }
              },
              l.send
            )
          ])
        )
      }
      if (sent.value) rows.push(h('p', { class: 'mdbook-feedback-thanks', role: 'status' }, l.thanks))
      if (error.value) rows.push(h('p', { class: 'mdbook-feedback-error', role: 'alert' }, error.value))
      if (s.summary) {
        const m = s.summary
        rows.push(
          h('details', { class: 'mdbook-feedback-summary' }, [
            h('summary', null, `${l.summary}: ${l.yes} ${m.yes} · ${l.no} ${m.no}`),
            m.notes.length
              ? h(
                  'ul',
                  null,
                  m.notes.map((n) => h('li', null, [h('strong', null, `${l[n.vote]}: `), n.text]))
                )
              : null
          ])
        )
      }
      return h('aside', { class: 'mdbook-feedback' }, rows)
    }
  }
})

export default { slots: { 'doc-after': Feedback } }
