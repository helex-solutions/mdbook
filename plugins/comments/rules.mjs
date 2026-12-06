// Who may see and do what with a comment. Pure functions, so every rule is
// tested as a table (test/plugins-server.test.mjs) and the server only calls them.
//
// A comment remembers the mode it was WRITTEN under, and that never loosens:
//
//   written   seen by
//   open      everyone who may read the page
//   moderated its author and moderators, until a moderator approves it
//   private   its author, the reader who started the thread, and moderators
//
// The site's CURRENT mode can only tighten this: while the site is `private`,
// a reader sees nothing outside their own threads, whatever mode a comment was
// written under. So switching a site from `private` to `open` does not publish
// what was asked in confidence, and switching from `moderated` to `open` does
// not publish what was never approved.
export const MODES = ['open', 'private', 'moderated']
export const TEXT_MAX = 4000
export const PAGE_MAX = 500

export function modeOf(options = {}) {
  const mode = options.mode == null ? 'open' : String(options.mode)
  if (!MODES.includes(mode)) throw new Error(`comments: mode must be one of ${MODES.join(', ')} — got "${mode}".`)
  return mode
}

const rolesOf = (list) => (Array.isArray(list) ? list.map(String) : list ? [String(list)] : [])
export const isModerator = (options, session) => {
  const roles = rolesOf(options?.moderators)
  return Boolean(session && roles.some((r) => (session.roles || []).includes(r)))
}

// viewer: { sub, moderator } — sub is undefined for a reader who is not signed in.
export function canSee(comment, root, viewer, mode) {
  if (viewer.moderator) return true
  const own = Boolean(viewer.sub) && comment.sub === viewer.sub
  const ownThread = Boolean(viewer.sub) && (root || comment).sub === viewer.sub
  if (mode === 'private' && !own && !ownThread) return false
  // An empty placeholder that keeps its replies in place. In a private thread
  // the owner is gone with the text, so only moderators still see it.
  if (comment.deleted) return comment.written !== 'private'
  if (own) return true
  if (comment.written === 'private') return ownThread
  if (comment.written === 'moderated') return comment.approved === true
  return true
}

export const canDelete = (comment, viewer) =>
  !comment.deleted && (viewer.moderator || (Boolean(viewer.sub) && comment.sub === viewer.sub))

// Only the author rewrites their words; a moderator deletes instead.
export const canEdit = (comment, viewer) => !comment.deleted && Boolean(viewer.sub) && comment.sub === viewer.sub

export const canApprove = (comment, viewer) =>
  viewer.moderator && comment.written === 'moderated' && comment.approved !== true && !comment.deleted

// What one reader gets of a page's comments, oldest first, replies after their root.
export function listFor(doc, viewer, mode) {
  const all = doc?.comments || []
  const roots = new Map(all.filter((c) => !c.parent).map((c) => [c.id, c]))
  const out = []
  for (const root of roots.values()) {
    const thread = [root, ...all.filter((c) => c.parent === root.id)]
    for (const c of thread) {
      if (!canSee(c, root, viewer, mode)) continue
      // A reply is shown only under a root the reader can see.
      if (c !== root && !canSee(root, root, viewer, mode)) continue
      out.push({
        id: c.id,
        parent: c.parent || null,
        author: c.deleted ? '' : c.name,
        mine: Boolean(viewer.sub) && c.sub === viewer.sub,
        text: c.deleted ? '' : c.text,
        at: c.at,
        ...(c.deleted ? { deleted: true } : {}),
        ...(c.written === 'moderated' && c.approved !== true && !c.deleted ? { pending: true } : {}),
        ...(c.written === 'private' ? { private: true } : {}),
        ...(c.edited && !c.deleted ? { edited: true } : {}),
        ...(canEdit(c, viewer) ? { canEdit: true } : {}),
        ...(canDelete(c, viewer) ? { canDelete: true } : {}),
        ...(canApprove(c, viewer) ? { canApprove: true } : {})
      })
    }
  }
  return out
}

// Add a comment. Returns { doc, comment } or { error, status }.
export function add(doc, { text, parent = null }, session, { mode, moderator, id, now }) {
  const comments = [...(doc?.comments || [])]
  const body = typeof text === 'string' ? text.trim() : ''
  if (!body) return { status: 400, error: 'a comment needs text' }
  if (body.length > TEXT_MAX) return { status: 400, error: `a comment may be ${TEXT_MAX} characters at most` }
  if (comments.length >= PAGE_MAX) return { status: 429, error: 'this page has reached its limit of comments' }
  const viewer = { sub: session.sub, moderator }
  let root = null
  if (parent != null) {
    root = comments.find((c) => c.id === parent && !c.parent)
    // Replying to a thread the reader cannot see is "no such comment", not "forbidden".
    if (!root || root.deleted || !canSee(root, root, viewer, mode)) return { status: 404, error: 'no such comment' }
  }
  const comment = {
    id,
    parent: root ? root.id : null,
    sub: session.sub,
    name: session.name || session.sub,
    text: body,
    at: now,
    // A reply inside a private thread is private whatever the site says today.
    written: root?.written === 'private' ? 'private' : mode,
    // A moderator's own words need nobody's approval.
    approved: mode !== 'moderated' || moderator,
    // Remembered so the moderators' inbox can tell an answered thread from an open one.
    ...(moderator ? { mod: true } : {})
  }
  comments.push(comment)
  return { doc: { comments }, comment }
}

// Remove a comment's text for good. A root that still has replies leaves an
// empty placeholder; one without, and any reply, is taken out entirely.
export function remove(doc, id, viewer) {
  let comments = [...(doc?.comments || [])]
  const target = comments.find((c) => c.id === id)
  if (!target || target.deleted) return { status: 404, error: 'no such comment' }
  if (!canDelete(target, viewer)) return { status: 403, error: 'not yours to delete' }
  const hasReplies = comments.some((c) => c.parent === id)
  if (!target.parent && hasReplies) {
    comments = comments.map((c) =>
      c.id === id ? { id: c.id, parent: null, sub: '', name: '', text: '', at: c.at, written: c.written, approved: c.approved, deleted: true } : c
    )
  } else {
    comments = comments.filter((c) => c.id !== id)
    // The last reply under a placeholder takes the placeholder with it.
    const root = target.parent && comments.find((c) => c.id === target.parent)
    if (root?.deleted && !comments.some((c) => c.parent === root.id)) comments = comments.filter((c) => c.id !== root.id)
  }
  return { doc: comments.length ? { comments } : null }
}

// Rewrite one's own comment. In a moderated thread the new words need approval
// again — otherwise approval could be had for one text and kept for another.
export function edit(doc, id, text, viewer, now) {
  const comments = [...(doc?.comments || [])]
  const target = comments.find((c) => c.id === id)
  if (!target || target.deleted) return { status: 404, error: 'no such comment' }
  if (!canEdit(target, viewer)) return { status: 403, error: 'not yours to edit' }
  const body = typeof text === 'string' ? text.trim() : ''
  if (!body) return { status: 400, error: 'a comment needs text' }
  if (body.length > TEXT_MAX) return { status: 400, error: `a comment may be ${TEXT_MAX} characters at most` }
  if (body === target.text) return { doc: { comments } }
  return {
    doc: {
      comments: comments.map((c) =>
        c.id === id
          ? { ...c, text: body, edited: now, approved: c.written === 'moderated' && !viewer.moderator ? false : c.approved }
          : c
      )
    }
  }
}

// Removal by age: a thread goes, whole, once its newest comment is older than
// the cutoff. Returns the new document (null when nothing is left), or
// undefined when nothing changed.
export function prune(doc, cutoff) {
  const all = doc?.comments || []
  const keep = new Set()
  for (const root of all.filter((c) => !c.parent)) {
    const thread = [root, ...all.filter((c) => c.parent === root.id)]
    if (thread.some((c) => String(c.edited || c.at) >= cutoff)) for (const c of thread) keep.add(c.id)
  }
  if (keep.size === all.length) return undefined
  const comments = all.filter((c) => keep.has(c.id))
  return comments.length ? { comments } : null
}

// What waits for a moderator on one page: comments not yet approved, and
// threads a reader started that no moderator has answered.
export function waiting(doc) {
  const all = (doc?.comments || []).filter((c) => !c.deleted)
  const pending = all.filter((c) => c.written === 'moderated' && c.approved !== true).length
  const unanswered = all.filter((c) => !c.parent && !c.mod && !all.some((r) => r.parent === c.id && r.mod)).length
  const latest = all.map((c) => String(c.edited || c.at)).sort().pop() || ''
  return { pending, unanswered, latest }
}

export function approve(doc, id, viewer) {
  const comments = [...(doc?.comments || [])]
  const target = comments.find((c) => c.id === id)
  if (!target) return { status: 404, error: 'no such comment' }
  if (!canApprove(target, viewer)) return { status: viewer.moderator ? 409 : 403, error: viewer.moderator ? 'nothing to approve' : 'not a moderator' }
  return { doc: { comments: comments.map((c) => (c.id === id ? { ...c, approved: true } : c)) } }
}
