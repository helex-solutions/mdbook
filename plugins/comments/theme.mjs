// Browser side of comments: the discussion under each page. It asks the server
// for this page's comments first; where there is no such route (a static host,
// the preview server, a site without sign-in) nothing is shown at all.
// Comment text is always written as text, never as markup.
import { defineComponent, h, ref, onMounted, watch } from 'vue'
import { useRoute, withBase } from 'vitepress'
import './comments.css'

function pageOf(routePath, base) {
  const b = base.endsWith('/') ? base : base + '/'
  return '/' + (routePath.startsWith(b) ? routePath.slice(b.length) : routePath.replace(/^\//, ''))
}

const when = (iso) => {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}

const Comments = defineComponent({
  name: 'MdbookPluginComments',
  props: { options: { type: Object, default: () => ({}) } },
  setup(props) {
    const route = useRoute()
    const state = ref(null) // null: not shown
    const draft = ref('')
    const replyTo = ref(null)
    const replyDraft = ref('')
    const editing = ref(null)
    const editDraft = ref('')
    const inbox = ref([])
    const busy = ref(false)
    const error = ref('')
    const api = (p) => withBase(`/_plugin/comments/${p}`)
    const page = () => pageOf(route.path, withBase('/'))

    async function load() {
      state.value = null
      draft.value = ''
      replyTo.value = null
      editing.value = null
      error.value = ''
      try {
        const res = await fetch(`${api('list')}?${new URLSearchParams({ page: page() })}`, {
          headers: { Accept: 'application/json' }
        })
        if (!res.ok || !(res.headers.get('content-type') || '').includes('json')) return
        state.value = await res.json()
      } catch {}
      loadInbox()
    }

    // For moderators: the pages where something waits for them.
    async function loadInbox() {
      inbox.value = []
      if (!state.value?.me?.moderator) return
      try {
        const res = await fetch(api('inbox'), { headers: { Accept: 'application/json' } })
        if (res.ok) inbox.value = (await res.json()).pages || []
      } catch {}
    }

    async function post(action, body) {
      if (busy.value) return false
      busy.value = true
      error.value = ''
      try {
        const res = await fetch(api(action), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ page: page(), ...body })
        })
        const data = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`)
        state.value = { ...state.value, comments: data.comments }
        loadInbox()
        return true
      } catch (e) {
        error.value = String(e.message || e)
        return false
      } finally {
        busy.value = false
      }
    }

    onMounted(load)
    watch(() => route.path, load)

    return () => {
      const s = state.value
      if (!s) return null
      const l = props.options.labels || {}
      const max = props.options.max || 4000

      const form = (model, onSend, onCancel, sendLabel = l.post) =>
        h('div', { class: 'mdbook-comments-form' }, [
          h('textarea', {
            rows: 3,
            maxlength: max,
            placeholder: l.placeholder,
            'aria-label': l.placeholder,
            value: model.value,
            onInput: (e) => (model.value = e.target.value)
          }),
          h('div', { class: 'mdbook-comments-actions' }, [
            h(
              'button',
              { type: 'button', class: 'mdbook-comments-post', disabled: busy.value || !model.value.trim(), onClick: onSend },
              sendLabel
            ),
            onCancel ? h('button', { type: 'button', class: 'mdbook-comments-link', onClick: onCancel }, l.cancel) : null
          ])
        ])

      const item = (c) =>
        h('li', { class: ['mdbook-comments-item', { 'is-reply': c.parent, 'is-pending': c.pending, 'is-removed': c.deleted }], key: c.id }, [
          c.deleted
            ? h('p', { class: 'mdbook-comments-removed' }, l.removed)
            : [
                h('div', { class: 'mdbook-comments-meta' }, [
                  h('strong', null, c.author),
                  h('time', { datetime: c.at }, when(c.at)),
                  c.pending ? h('span', { class: 'mdbook-comments-tag' }, l.pending) : null,
                  c.private ? h('span', { class: 'mdbook-comments-tag' }, l.private) : null,
                  c.edited ? h('span', { class: 'mdbook-comments-edited' }, l.edited) : null
                ]),
                editing.value === c.id
                  ? form(
                      editDraft,
                      async () => {
                        if (await post('edit', { id: c.id, text: editDraft.value })) editing.value = null
                      },
                      () => (editing.value = null),
                      l.save
                    )
                  : h('p', { class: 'mdbook-comments-text' }, c.text),
                h('div', { class: 'mdbook-comments-actions' }, [
                  s.me && !c.parent
                    ? h(
                        'button',
                        {
                          type: 'button',
                          class: 'mdbook-comments-link',
                          onClick: () => {
                            replyTo.value = replyTo.value === c.id ? null : c.id
                            replyDraft.value = ''
                          }
                        },
                        l.reply
                      )
                    : null,
                  c.canEdit
                    ? h(
                        'button',
                        {
                          type: 'button',
                          class: 'mdbook-comments-link',
                          onClick: () => {
                            editing.value = c.id
                            editDraft.value = c.text
                          }
                        },
                        l.edit
                      )
                    : null,
                  c.canApprove
                    ? h('button', { type: 'button', class: 'mdbook-comments-link', onClick: () => post('approve', { id: c.id }) }, l.approve)
                    : null,
                  c.canDelete
                    ? h(
                        'button',
                        {
                          type: 'button',
                          class: 'mdbook-comments-link',
                          onClick: () => window.confirm(l.confirmDelete) && post('delete', { id: c.id })
                        },
                        l.delete
                      )
                    : null
                ])
              ],
          replyTo.value === c.id
            ? form(
                replyDraft,
                async () => {
                  if (await post('add', { text: replyDraft.value, parent: c.id })) replyTo.value = null
                },
                () => (replyTo.value = null)
              )
            : null
        ])

      // Replies sit right after their root: the server sends them in that order.
      const body = [h('h2', { class: 'mdbook-comments-title', id: 'comments' }, `${l.title}${s.comments.length ? ` (${s.comments.filter((c) => !c.deleted).length})` : ''}`)]
      if (inbox.value.length) {
        const here = page().replace(/\.html$/, '')
        body.push(
          h('details', { class: 'mdbook-comments-inbox' }, [
            h('summary', null, `${l.inbox} (${inbox.value.length})`),
            h(
              'ul',
              null,
              inbox.value.map((p) =>
                h('li', { key: p.page }, [
                  p.page === here ? h('strong', null, p.page) : h('a', { href: withBase(p.page) + '#comments' }, p.page),
                  ' — ',
                  [p.pending ? `${p.pending} ${l.inboxPending}` : '', p.unanswered ? `${p.unanswered} ${l.inboxUnanswered}` : '']
                    .filter(Boolean)
                    .join(', ')
                ])
              )
            )
          ])
        )
      }
      body.push(
        s.comments.length
          ? h('ul', { class: 'mdbook-comments-list' }, s.comments.map(item))
          : h('p', { class: 'mdbook-comments-empty' }, l.empty)
      )
      if (s.me) {
        const note = s.mode === 'private' ? l.notePrivate : s.mode === 'moderated' && !s.me.moderator ? l.noteModerated : ''
        if (note) body.push(h('p', { class: 'mdbook-comments-note' }, note))
        body.push(
          form(draft, async () => {
            if (await post('add', { text: draft.value })) draft.value = ''
          })
        )
      } else {
        const returnTo = encodeURIComponent(typeof location !== 'undefined' ? location.pathname + location.search : '/')
        body.push(h('p', null, [h('a', { href: withBase(`/auth/login?returnTo=${returnTo}`) }, l.signIn)]))
      }
      if (error.value) body.push(h('p', { class: 'mdbook-comments-error', role: 'alert' }, error.value))
      return h('section', { class: 'mdbook-comments' }, body)
    }
  }
})

export default { slots: { 'doc-after': Comments } }
