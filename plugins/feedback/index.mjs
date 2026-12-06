// feedback: "Was this page useful?" at the end of every page.
//
// The reader answers yes or no and may add a note. Answers are kept on the
// server, so this works only under `mdbook serve`; on a static host and under
// `mdbook dev` the question is simply not shown.
//
// Who may answer
//   - On a site with sign-in: signed-in readers, one answer per reader per page
//     (answering again replaces it). `anonymous: true` also lets readers who are
//     not signed in answer, where the page itself is public.
//   - On a site without sign-in: anyone. There is no identity, so "one answer
//     each" is only as good as the browser's own memory. `anonymous: false`
//     turns the plugin off there.
//
// Who sees the answers
//   - Roles named under `viewers` see, on each page, the counts and the notes,
//     and may fetch every page's summary from /_plugin/feedback/summary.
//   - Notes are shown without names. The server does keep who answered (to
//     hold the one-answer rule); that is in the data folder, not on any page.
//   - On a site without sign-in nobody has a role: read the summary from the
//     data folder on the server.
//
// Options:
//   viewers: [teacher]      roles that see counts and notes
//   anonymous: true|false   see above
//   labels: { question, yes, no, note, send, thanks, summary }
export const LABELS = {
  question: 'Was this page useful?',
  yes: 'Yes',
  no: 'No',
  note: 'What could be better? (optional)',
  send: 'Send',
  thanks: 'Thank you.',
  summary: 'Answers'
}

export const NOTE_MAX = 1000
const PAGE_MAX_ANONYMOUS = 2000
const WINDOW_MS = 10 * 60 * 1000
const PER_WINDOW = 30

export function labelsOf(options = {}) {
  const given = options.labels && typeof options.labels === 'object' ? options.labels : {}
  const out = { ...LABELS }
  for (const k of Object.keys(LABELS)) if (typeof given[k] === 'string' && given[k].trim()) out[k] = given[k]
  return out
}

const rolesOf = (list) => (Array.isArray(list) ? list.map(String) : list ? [String(list)] : [])
export const isViewer = (options, session) => {
  const viewers = rolesOf(options?.viewers)
  return Boolean(session && viewers.some((r) => (session.roles || []).includes(r)))
}

// Counts and notes of one page's document, without names.
export function summarize(doc) {
  const votes = Object.values(doc?.votes || {})
  return {
    yes: votes.filter((v) => v.vote === 'yes').length,
    no: votes.filter((v) => v.vote === 'no').length,
    notes: votes
      .filter((v) => v.note)
      .sort((a, b) => String(b.at).localeCompare(String(a.at)))
      .map((v) => ({ vote: v.vote, text: v.note, at: v.at }))
  }
}

// Sliding-window limiter, per key, in memory: enough to stop a stuck script.
export function limiter(max = PER_WINDOW, windowMs = WINDOW_MS) {
  const seen = new Map()
  return (key, now = Date.now()) => {
    const recent = (seen.get(key) || []).filter((t) => now - t < windowMs)
    if (recent.length >= max) {
      seen.set(key, recent)
      return false
    }
    recent.push(now)
    seen.set(key, recent)
    if (seen.size > 5000) for (const [k, v] of seen) if (!v.some((t) => now - t < windowMs)) seen.delete(k)
    return true
  }
}

export default {
  name: 'feedback',

  theme: './theme.mjs',

  clientOptions: (options) => ({ labels: labelsOf(options) }),

  serve({ options, store, auth, log }) {
    if (!store) return null
    const anonymous = options.anonymous === undefined ? !auth : options.anonymous === true
    if (!auth && !anonymous) {
      log('feedback: off — the site has no sign-in and `anonymous` is false')
      return null
    }
    const allow = limiter()
    // Who is answering: the signed-in reader, else (where allowed) the id the
    // reader's browser made up for itself.
    const voterOf = (session, given) => {
      if (session?.sub) return `u:${session.sub}`
      if (anonymous && typeof given === 'string' && /^[a-z0-9]{16,40}$/.test(given)) return `a:${given}`
      return null
    }
    return async (req, res, { path, url, session, json, readBody, canRead }) => {
      if (path === '/state' && req.method === 'GET') {
        const page = canRead(url.searchParams.get('page'))
        if (!page) return json(404, { error: 'no such page' })
        const doc = await store.get(page)
        const voter = voterOf(session, url.searchParams.get('voter'))
        const mine = voter ? doc?.votes?.[voter] : null
        return json(200, {
          canVote: Boolean(session?.sub) || anonymous,
          vote: mine?.vote || null,
          note: mine?.note || '',
          ...(isViewer(options, session) ? { summary: summarize(doc) } : {})
        })
      }
      if (path === '/vote' && req.method === 'POST') {
        let ask
        try {
          ask = JSON.parse((await readBody(16 * 1024)).toString('utf8'))
        } catch (e) {
          return json(e?.status || 400, { error: e?.status ? e.message : 'invalid JSON' })
        }
        const page = canRead(ask?.page)
        if (!page) return json(404, { error: 'no such page' })
        const voter = voterOf(session, ask.voter)
        if (!voter) return json(401, { error: 'sign in to answer' })
        if (ask.vote !== 'yes' && ask.vote !== 'no') return json(400, { error: 'vote must be yes or no' })
        const note = typeof ask.note === 'string' ? ask.note.trim() : ''
        if (note.length > NOTE_MAX) return json(400, { error: `a note may be ${NOTE_MAX} characters at most` })
        const from = session?.sub ? voter : `ip:${req.headers['x-forwarded-for']?.split(',')[0].trim() || req.socket.remoteAddress}`
        if (!allow(from)) return json(429, { error: 'too many answers; try again later' })
        let full = false
        await store.update(page, (doc) => {
          const votes = { ...(doc?.votes || {}) }
          if (!votes[voter] && voter.startsWith('a:') && Object.keys(votes).length >= PAGE_MAX_ANONYMOUS) {
            full = true
            return undefined
          }
          votes[voter] = { vote: ask.vote, note, at: new Date().toISOString() }
          return { votes }
        })
        if (full) return json(429, { error: 'this page has enough answers' })
        return json(200, { vote: ask.vote, note })
      }
      if (path === '/summary' && req.method === 'GET') {
        if (!isViewer(options, session)) return json(session ? 403 : 401, { error: 'not a viewer' })
        const pages = (await store.entries())
          // A viewer of feedback is still held to each page's own access.
          .filter((d) => canRead(d.key))
          .map((d) => ({ page: d.key, ...summarize(d.value) }))
          .sort((a, b) => b.no - a.no || b.yes - a.yes || a.page.localeCompare(b.page))
        return json(200, { pages })
      }
      return json(404, { error: 'not found' })
    }
  }
}
