// The plugins that keep what readers write: storage, per-page access for
// plugin routes, feedback and comments.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { resolvePlugins, loadPlugins, serveHandlers } from '../src/plugins.mjs'
import { createStore } from '../src/plugin-store.mjs'
import { createHandler } from '../src/serve.mjs'
import { canSee, listFor, add, remove, approve, modeOf, edit, prune, waiting } from '../plugins/comments/rules.mjs'
import commentsPlugin, { retentionOf } from '../plugins/comments/index.mjs'
import feedbackPlugin, { summarize, limiter } from '../plugins/feedback/index.mjs'

const tmp = (name) => fs.mkdtempSync(path.join(os.tmpdir(), `mdbook-${name}-`))

// ------------------------------------------------------------------- store ---

test('store: documents by key; the key never becomes a file name', async () => {
  const dir = path.join(tmp('store'), 'nested')
  const store = createStore(dir)
  assert.equal(await store.get('/a'), null)
  assert.ok(!fs.existsSync(dir), 'nothing is created until something is written')
  await store.update('/../../etc/passwd', () => ({ n: 1 }))
  await store.update('/a', () => ({ n: 2 }))
  assert.deepEqual(await store.get('/../../etc/passwd'), { n: 1 })
  const files = fs.readdirSync(dir)
  assert.equal(files.length, 2)
  for (const f of files) assert.match(f, /^[0-9a-f]{64}\.json$/)
  assert.deepEqual((await store.entries()).map((e) => e.key).sort(), ['/../../etc/passwd', '/a'])
})

test('store: updates are applied one after another; null deletes; undefined leaves', async () => {
  const store = createStore(tmp('store'))
  await Promise.all(
    Array.from({ length: 50 }, () =>
      store.update('k', async (v) => {
        await new Promise((r) => setTimeout(r, Math.random() * 3))
        return { n: (v?.n || 0) + 1 }
      })
    )
  )
  assert.deepEqual(await store.get('k'), { n: 50 })
  assert.deepEqual(await store.update('k', () => undefined), { n: 50 })
  await store.update('k', () => null)
  assert.equal(await store.get('k'), null)
  assert.deepEqual(fs.readdirSync(store.dir), [], 'a delete removes the file, and no temp file is left')
  // A failing update does not block the next one.
  await assert.rejects(store.update('k', () => { throw new Error('boom') }), /boom/)
  assert.deepEqual(await store.update('k', () => ({ ok: true })), { ok: true })
})

// ------------------------------------------------- comments: who sees what ---

const ann = { sub: 'ann', name: 'Ann', roles: ['student'] }
const ben = { sub: 'ben', name: 'Ben', roles: ['student'] }
const tea = { sub: 'tea', name: 'Teacher', roles: ['teacher'] }
const viewers = { author: { sub: 'ann' }, other: { sub: 'ben' }, moderator: { sub: 'tea', moderator: true }, anonymous: {} }
let seq = 0
const write = (doc, text, session, mode, parent = null) => {
  const r = add(doc, { text, parent }, session, { mode, moderator: session === tea, id: `c${++seq}`, now: `2026-12-06T10:00:${String(seq).padStart(2, '0')}Z` })
  assert.ok(!r.error, r.error)
  return r
}

test('comments: one comment by Ann — written mode × current mode × viewer', () => {
  // prettier-ignore
  const table = [
    // written      current      author other  moderator anonymous
    ['open',      'open',      true,  true,  true,  true],
    ['open',      'moderated', true,  true,  true,  true],
    ['open',      'private',   true,  false, true,  false],
    ['moderated', 'moderated', true,  false, true,  false],
    ['moderated', 'open',      true,  false, true,  false], // switching to open does not publish the unapproved
    ['moderated', 'private',   true,  false, true,  false],
    ['private',   'private',   true,  false, true,  false],
    ['private',   'open',      true,  false, true,  false], // switching to open does not publish the confidential
    ['private',   'moderated', true,  false, true,  false]
  ]
  for (const [written, current, ...expected] of table) {
    const { doc } = write(null, 'question', ann, written)
    Object.keys(viewers).forEach((who, i) => {
      const seen = listFor(doc, viewers[who], current).length === 1
      assert.equal(seen, expected[i], `written ${written}, site now ${current}, viewer ${who}`)
    })
  }
})

test('comments: approval publishes; a moderator needs none', () => {
  let { doc, comment } = write(null, 'q', ann, 'moderated')
  assert.equal(listFor(doc, viewers.author, 'moderated')[0].pending, true)
  assert.equal(listFor(doc, viewers.moderator, 'moderated')[0].canApprove, true)
  assert.equal(approve(doc, comment.id, viewers.other).status, 403)
  doc = approve(doc, comment.id, viewers.moderator).doc
  assert.equal(listFor(doc, viewers.other, 'moderated').length, 1)
  assert.equal(listFor(doc, viewers.other, 'moderated')[0].pending, undefined)
  assert.equal(approve(doc, comment.id, viewers.moderator).status, 409)
  const byTeacher = write(null, 'note', tea, 'moderated')
  assert.equal(listFor(byTeacher.doc, viewers.other, 'moderated').length, 1)
})

test('comments: a private thread — the asker sees the answer, nobody else sees either', () => {
  const q = write(null, 'private question', ann, 'private')
  const a = write(q.doc, 'answer', tea, 'private', q.comment.id)
  assert.deepEqual(listFor(a.doc, viewers.author, 'private').map((c) => c.text), ['private question', 'answer'])
  assert.deepEqual(listFor(a.doc, viewers.other, 'private'), [])
  assert.deepEqual(listFor(a.doc, viewers.anonymous, 'private'), [])
  // Ben cannot reply into it, and is not told it exists.
  assert.equal(add(a.doc, { text: 'me too', parent: q.comment.id }, ben, { mode: 'private', moderator: false, id: 'x', now: 'n' }).status, 404)
  // A reply written after the site went open is still private.
  const later = write(a.doc, 'thanks', ann, 'open', q.comment.id)
  assert.equal(later.comment.written, 'private')
  assert.deepEqual(listFor(later.doc, viewers.other, 'open'), [])
})

test('comments: delete — own or moderator; the text is gone; replies keep a placeholder', () => {
  const q = write(null, 'question', ann, 'open')
  const a = write(q.doc, 'answer', ben, 'open', q.comment.id)
  assert.equal(remove(a.doc, q.comment.id, viewers.other).status, 403)
  assert.equal(remove(a.doc, 'nope', viewers.author).status, 404)
  const gone = remove(a.doc, q.comment.id, viewers.author).doc
  assert.ok(!JSON.stringify(gone).includes('question'), 'the text is not kept')
  assert.ok(!JSON.stringify(gone).includes('ann'), 'nor who wrote it')
  const list = listFor(gone, viewers.other, 'open')
  assert.deepEqual(list.map((c) => [c.deleted || false, c.text]), [[true, ''], [false, 'answer']])
  // Deleting the last reply takes the placeholder too, and an empty page has no document.
  assert.equal(remove(gone, a.comment.id, viewers.moderator).doc, null)
  // A comment without replies is removed outright.
  assert.equal(remove(q.doc, q.comment.id, viewers.moderator).doc, null)
})

test('comments: text is required and capped; an unknown mode fails', () => {
  const opts = { mode: 'open', moderator: false, id: 'i', now: 'n' }
  assert.equal(add(null, { text: '   ' }, ann, opts).status, 400)
  assert.equal(add(null, { text: 'x'.repeat(4001) }, ann, opts).status, 400)
  assert.equal(add(null, { text: 'x', parent: 'missing' }, ann, opts).status, 404)
  assert.throws(() => modeOf({ mode: 'secret' }), /mode must be one of open, private, moderated/)
  assert.throws(() => commentsPlugin.clientOptions({ mode: 'secret' }), /mode must be/)
  assert.equal(modeOf({}), 'open')
  assert.equal(canSee({ sub: 'ann', written: 'open' }, null, {}, 'open'), true)
})

test('comments: edit — the author only; in a moderated thread the new words wait for approval again', () => {
  let { doc, comment } = write(null, 'frist version', ann, 'moderated')
  doc = approve(doc, comment.id, viewers.moderator).doc
  assert.equal(edit(doc, comment.id, 'x', viewers.other, 'n').status, 403)
  assert.equal(edit(doc, comment.id, 'x', viewers.moderator, 'n').status, 403, 'a moderator deletes, never rewrites')
  assert.equal(edit(doc, comment.id, '  ', viewers.author, 'n').status, 400)
  assert.equal(edit(doc, 'nope', 'x', viewers.author, 'n').status, 404)
  const same = edit(doc, comment.id, 'frist version', viewers.author, 'n').doc
  assert.equal(same.comments[0].edited, undefined, 'saving the same text is not an edit')
  doc = edit(doc, comment.id, 'first version', viewers.author, '2026-12-07T00:00:00Z').doc
  const mine = listFor(doc, viewers.author, 'moderated')[0]
  assert.deepEqual([mine.text, mine.edited, mine.pending, mine.canEdit], ['first version', true, true, true])
  assert.deepEqual(listFor(doc, viewers.other, 'moderated'), [], 'hidden again until approved')
  // In an open thread an edit changes the text and nothing else.
  const open = write(null, 'a', ann, 'open')
  const edited = edit(open.doc, open.comment.id, 'b', viewers.author, 'n').doc
  assert.equal(listFor(edited, viewers.other, 'open')[0].text, 'b')
  assert.equal(listFor(edited, viewers.other, 'open')[0].canEdit, undefined)
})

test('comments: removal by age takes a whole thread once its newest comment is old', () => {
  const at = (id, when, parent = null) => ({ id, parent, sub: 'ann', name: 'Ann', text: id, at: when, written: 'open', approved: true })
  const doc = {
    comments: [
      at('old', '2025-01-01T00:00:00Z'),
      at('old-reply', '2025-01-02T00:00:00Z', 'old'),
      at('revived', '2025-01-01T00:00:00Z'),
      at('fresh-reply', '2026-12-01T00:00:00Z', 'revived'),
      at('new', '2026-12-05T00:00:00Z')
    ]
  }
  assert.deepEqual(prune(doc, '2026-01-01T00:00:00Z').comments.map((c) => c.id), ['revived', 'fresh-reply', 'new'])
  assert.equal(prune(doc, '2024-01-01T00:00:00Z'), undefined, 'nothing to remove: no write')
  assert.equal(prune(doc, '2027-01-01T00:00:00Z'), null, 'everything removed: no document')
  assert.equal(retentionOf({}), 0)
  assert.equal(retentionOf({ retentionDays: 2 }), 2 * 86400000)
  assert.throws(() => retentionOf({ retentionDays: 'soon' }), /retentionDays must be a positive number/)
  assert.throws(() => commentsPlugin.clientOptions({ retentionDays: -1 }), /retentionDays/)
})

test('comments: the moderators\' inbox counts what is not approved and what no moderator answered', () => {
  const q1 = write(null, 'q1', ann, 'moderated')
  const q2 = write(q1.doc, 'q2', ben, 'moderated')
  assert.deepEqual([waiting(q2.doc).pending, waiting(q2.doc).unanswered], [2, 2])
  let doc = approve(q2.doc, q1.comment.id, viewers.moderator).doc
  doc = write(doc, 'answer', tea, 'moderated', q1.comment.id).doc
  assert.deepEqual([waiting(doc).pending, waiting(doc).unanswered], [1, 1])
  // A student's reply does not count as an answer; a moderator's own thread needs none.
  doc = write(doc, 'anyone?', ben, 'open', q2.comment.id).doc
  doc = write(doc, 'announcement', tea, 'open').doc
  assert.equal(waiting(doc).unanswered, 1)
  assert.deepEqual(waiting(null), { pending: 0, unanswered: 0, latest: '' })
})

// --------------------------------------------------------------- over HTTP ---

let server, url, dataDir, openServer, openUrl
const TRUST = { userHeader: 'x-user', rolesHeader: 'x-roles' }
const listen = (s) => new Promise((r) => s.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${s.address().port}`)))
const as = (user, roles = 'student') => (user ? { 'x-user': user, 'x-roles': roles } : {})
const get = (base, p, headers = {}) => fetch(`${base}/_plugin/${p}`, { headers })
const post = (base, p, body, headers = {}) =>
  fetch(`${base}/_plugin/${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base, ...headers }, body: JSON.stringify(body) })

before(async () => {
  const dist = tmp('dist')
  for (const f of ['index.html', 'guide.html', 'staff/plan.html', 'staff/index.html', 'lessons/index.html', 'board/index.html']) {
    fs.mkdirSync(path.dirname(path.join(dist, f)), { recursive: true })
    fs.writeFileSync(path.join(dist, f), '<h1>page</h1>')
  }
  fs.writeFileSync(path.join(dist, 'logo.png'), 'png')
  dataDir = tmp('data')
  const enabled = resolvePlugins({
    comments: { mode: 'moderated', moderators: ['teacher'] },
    feedback: { viewers: ['teacher'] }
  })
  const auth = { access: 'authenticated', trustProxy: TRUST }
  // `board/` is gated by a page entry, keyed with the slash as the build writes a folder's index.
  const acl = { default: 'authenticated', rules: [{ path: 'staff/**', access: ['teacher'] }], pages: { '/board/': ['teacher'] }, assets: [] }
  const plugins = await serveHandlers(await loadPlugins(enabled), { dataDir, auth: true })
  server = http.createServer(createHandler({ dist, quiet: true, plugins, auth, acl }))
  url = await listen(server)
  // The same site without sign-in.
  const noAuth = await serveHandlers(await loadPlugins(enabled), { dataDir: tmp('data') })
  openServer = http.createServer(createHandler({ dist, quiet: true, plugins: noAuth }))
  openUrl = await listen(openServer)
})
after(() => {
  server.close()
  openServer.close()
})

test('http: comments need sign-in to write, and follow the page a reader may open', async () => {
  assert.equal((await post(url, 'comments/add', { page: '/guide', text: 'hi' })).status, 401)
  const added = await post(url, 'comments/add', { page: '/guide.html', text: 'How does <b>this</b> work?' }, as('ann'))
  assert.equal(added.status, 200)
  const mine = (await added.json()).comments
  assert.equal(mine.length, 1)
  assert.equal(mine[0].pending, true)
  assert.equal(mine[0].author, 'ann')
  // Moderated: Ben does not see it yet; the teacher does and approves.
  assert.deepEqual((await (await get(url, 'comments/list?page=/guide', as('ben'))).json()).comments, [])
  const forTeacher = await (await get(url, 'comments/list?page=/guide', as('tea', 'teacher'))).json()
  assert.equal(forTeacher.me.moderator, true)
  assert.equal(forTeacher.comments[0].canApprove, true)
  assert.equal((await post(url, 'comments/approve', { page: '/guide', id: mine[0].id }, as('ben'))).status, 403)
  assert.equal((await post(url, 'comments/approve', { page: '/guide', id: mine[0].id }, as('tea', 'teacher'))).status, 200)
  const forBen = (await (await get(url, 'comments/list?page=/guide', as('ben'))).json()).comments
  assert.equal(forBen[0].text, 'How does <b>this</b> work?')
  assert.equal(forBen[0].canDelete, undefined)
  // Stored under the page's canonical route, in the plugin's own folder, outside the site.
  assert.equal(fs.readdirSync(path.join(dataDir, 'comments')).length, 1)
})

test('http: a gated page gives a reader without the role nothing — not even that it exists', async () => {
  assert.equal((await post(url, 'comments/add', { page: '/staff/plan', text: 'internal' }, as('tea', 'teacher'))).status, 200)
  for (const p of ['comments/list?page=/staff/plan', 'feedback/state?page=/staff/plan']) {
    assert.equal((await get(url, p, as('ann'))).status, 404, p)
  }
  assert.equal((await post(url, 'comments/add', { page: '/staff/plan', text: 'x' }, as('ann'))).status, 404)
  assert.equal((await post(url, 'feedback/vote', { page: '/staff/plan', vote: 'yes' }, as('ann'))).status, 404)
  // A gated section's index page, under every spelling of its address.
  for (const page of ['/staff', '/staff/', '/staff/index.html', '/board', '/board/', '/board/index.html']) {
    for (const p of ['comments/list', 'feedback/state']) {
      assert.equal((await get(url, `${p}?page=${page}`, as('ann'))).status, 404, `${p} ${page}`)
      assert.equal((await get(url, `${p}?page=${page}`, as('tea', 'teacher'))).status, 200, `${p} ${page} (teacher)`)
    }
  }
  // Not a page of the site: a missing one, an asset, a path that climbs out.
  for (const page of ['/nope', '/logo.png', '/../guide', 'guide', '']) {
    assert.equal((await get(url, `comments/list?page=${encodeURIComponent(page)}`, as('ann'))).status, 404, page)
  }
  // The same page under its other spellings is one page.
  assert.equal((await get(url, 'comments/list?page=/lessons/', as('ann'))).status, 200)
  assert.equal((await get(url, 'comments/list?page=/lessons/index.html', as('ann'))).status, 200)
  // Anonymous on a site that needs sign-in: the plugin route itself is refused.
  assert.equal((await get(url, 'comments/list?page=/guide')).status, 401)
})

test('http: edit and the inbox', async () => {
  const added = await (await post(url, 'comments/add', { page: '/lessons/', text: 'teh question' }, as('ben'))).json()
  const id = added.comments[0].id
  assert.equal((await post(url, 'comments/edit', { page: '/lessons/', id, text: 'x' }, as('ann'))).status, 403)
  const edited = await (await post(url, 'comments/edit', { page: '/lessons/', id, text: 'the question' }, as('ben'))).json()
  assert.deepEqual([edited.comments[0].text, edited.comments[0].edited], ['the question', true])
  assert.equal((await get(url, 'comments/inbox', as('ben'))).status, 403)
  const inbox = await (await get(url, 'comments/inbox', as('tea', 'teacher'))).json()
  const row = inbox.pages.find((p) => p.page === '/lessons')
  assert.deepEqual([row.pending, row.unanswered], [1, 1])
})

test('http: a comment from another site is refused', async () => {
  const res = await post(url, 'comments/add', { page: '/guide', text: 'x' }, { ...as('ann'), Origin: 'https://evil.test' })
  assert.equal(res.status, 403)
})

test('http: feedback — one answer per reader, notes without names, summary for viewers only', async () => {
  assert.equal((await post(url, 'feedback/vote', { page: '/guide', vote: 'maybe' }, as('ann'))).status, 400)
  assert.equal((await post(url, 'feedback/vote', { page: '/guide', vote: 'no', note: 'Too short' }, as('ann'))).status, 200)
  assert.equal((await post(url, 'feedback/vote', { page: '/guide', vote: 'yes', note: 'Clear now' }, as('ann'))).status, 200)
  assert.equal((await post(url, 'feedback/vote', { page: '/guide', vote: 'no' }, as('ben'))).status, 200)
  const own = await (await get(url, 'feedback/state?page=/guide', as('ann'))).json()
  assert.deepEqual([own.vote, own.note, own.summary], ['yes', 'Clear now', undefined])
  const seen = await (await get(url, 'feedback/state?page=/guide', as('tea', 'teacher'))).json()
  assert.deepEqual([seen.summary.yes, seen.summary.no], [1, 1])
  assert.deepEqual(seen.summary.notes.map((n) => n.text), ['Clear now'])
  assert.ok(!JSON.stringify(seen).includes('ann'))
  assert.equal((await get(url, 'feedback/summary', as('ann'))).status, 403)
  const all = await (await get(url, 'feedback/summary', as('tea', 'teacher'))).json()
  assert.deepEqual(all.pages.map((p) => [p.page, p.yes, p.no]), [['/guide', 1, 1]])
})

test('http: without sign-in — comments are off, feedback takes anonymous answers', async () => {
  assert.equal((await get(openUrl, 'comments/list?page=/guide')).status, 404)
  const voter = 'abcdefghijklmnop1234'
  assert.equal((await post(openUrl, 'feedback/vote', { page: '/guide', vote: 'yes' })).status, 401)
  assert.equal((await post(openUrl, 'feedback/vote', { page: '/guide', vote: 'yes', voter })).status, 200)
  assert.equal((await post(openUrl, 'feedback/vote', { page: '/guide', vote: 'no', voter })).status, 200)
  const state = await (await get(openUrl, `feedback/state?page=/guide&voter=${voter}`)).json()
  assert.deepEqual([state.canVote, state.vote, state.summary], [true, 'no', undefined])
  assert.equal((await get(openUrl, 'feedback/summary')).status, 401)
})

test('feedback: summarize and the limiter', () => {
  assert.deepEqual(summarize(null), { yes: 0, no: 0, notes: [] })
  const allow = limiter(2, 1000)
  assert.deepEqual([allow('a', 0), allow('a', 1), allow('a', 2), allow('b', 2), allow('a', 1500)], [true, true, false, true, true])
  assert.equal(feedbackPlugin.serve({ options: { anonymous: false }, store: {}, auth: false, log: () => {} }), null)
})
