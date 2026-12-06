// comments: a discussion under each page, kept on the site's own server.
//
// Readers sign in with the site's own sign-in — no outside account — so this
// needs `mdbook serve` with `auth:` configured. On a static host, under
// `mdbook dev`, or on a site without sign-in, nothing is shown.
//
//   plugins:
//     comments:
//       mode: open              # open | private | moderated
//       moderators: [teacher]   # roles that see, answer, approve and delete everything
//
//   open       everyone who may read the page sees its comments; signed-in
//              readers write
//   private    a reader sees only the threads they started and the answers
//              in them; moderators see and answer everything
//   moderated  a new comment is seen by its author and the moderators only,
//              until a moderator approves it
//
// A comment keeps the mode it was written under: changing `mode` later never
// shows a wider audience something written for a narrower one (rules.mjs).
//
// Comments belong to a page and follow its access: whoever may not open the
// page gets none of its comments. An author may delete their own comment and a
// moderator any; deleting removes the text from the server's disk. Comments
// are plain text.
import crypto from 'node:crypto'
import { MODES, TEXT_MAX, modeOf, isModerator, listFor, add, remove, approve } from './rules.mjs'

export { MODES, modeOf, isModerator, listFor, add, remove, approve }

export const LABELS = {
  title: 'Comments',
  empty: 'No comments yet.',
  placeholder: 'Write a comment',
  post: 'Post',
  reply: 'Reply',
  cancel: 'Cancel',
  delete: 'Delete',
  confirmDelete: 'Delete this comment?',
  approve: 'Approve',
  pending: 'Waiting for approval',
  private: 'Visible to you and the teachers',
  removed: 'Comment removed',
  signIn: 'Sign in to comment',
  notePrivate: 'Only you and the teachers will see what you write here.',
  noteModerated: 'Your comment will be visible to others once it is approved.'
}

export function labelsOf(options = {}) {
  const given = options.labels && typeof options.labels === 'object' ? options.labels : {}
  const out = { ...LABELS }
  for (const k of Object.keys(LABELS)) if (typeof given[k] === 'string' && given[k].trim()) out[k] = given[k]
  return out
}

function limiter(max, windowMs) {
  const seen = new Map()
  return (key, now = Date.now()) => {
    const recent = (seen.get(key) || []).filter((t) => now - t < windowMs)
    if (recent.length >= max) return false
    recent.push(now)
    seen.set(key, recent)
    return true
  }
}

export default {
  name: 'comments',

  theme: './theme.mjs',

  // A wrong mode fails the build, not the first request.
  clientOptions: (options) => ({ mode: modeOf(options), labels: labelsOf(options), max: TEXT_MAX }),

  serve({ options, store, auth, log }) {
    const mode = modeOf(options)
    if (!store) return null
    if (!auth) {
      log('comments: off — the site has no sign-in (`auth:`), so no reader has a name')
      return null
    }
    const allow = limiter(10, 60 * 1000)
    return async (req, res, { path, url, session, json, readBody, canRead }) => {
      const viewer = { sub: session?.sub, moderator: isModerator(options, session) }
      if (path === '/list' && req.method === 'GET') {
        const page = canRead(url.searchParams.get('page'))
        if (!page) return json(404, { error: 'no such page' })
        return json(200, {
          mode,
          me: session ? { name: session.name || session.sub, moderator: viewer.moderator } : null,
          comments: listFor(await store.get(page), viewer, mode)
        })
      }
      if (req.method !== 'POST' || !['/add', '/delete', '/approve'].includes(path)) {
        return json(404, { error: 'not found' })
      }
      if (!session?.sub) return json(401, { error: 'sign in to comment' })
      let ask
      try {
        ask = JSON.parse((await readBody(64 * 1024)).toString('utf8'))
      } catch (e) {
        return json(e?.status || 400, { error: e?.status ? e.message : 'invalid JSON' })
      }
      const page = canRead(ask?.page)
      if (!page) return json(404, { error: 'no such page' })
      if (path === '/add' && !allow(session.sub)) return json(429, { error: 'too many comments; wait a minute' })
      let failed = null
      const doc = await store.update(page, (current) => {
        const result =
          path === '/add'
            ? add(current, ask, session, { mode, moderator: viewer.moderator, id: crypto.randomUUID(), now: new Date().toISOString() })
            : path === '/delete'
              ? remove(current, String(ask.id || ''), viewer)
              : approve(current, String(ask.id || ''), viewer)
        if (result.error) {
          failed = result
          return undefined
        }
        return result.doc
      })
      if (failed) return json(failed.status, { error: failed.error })
      return json(200, { comments: listFor(doc, viewer, mode) })
    }
  }
}
