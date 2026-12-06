// The grading plugin: the key leaves the page, the server checks and records.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import MarkdownIt from 'markdown-it'
import grading, { strip, findGraded, counted, record, csvCell, toCsv, policyOf, keyFor } from '../plugins/grading/index.mjs'
import { resolvePlugins, loadPlugins, serveHandlers, bundledPlugins } from '../src/plugins.mjs'
import { createHandler } from '../src/serve.mjs'
import { stageContent, loadConfig, writePluginPrivate } from '../src/build.mjs'
import { ingestGitbook } from '../src/ingest/gitbook.mjs'

const tmp = (name) => fs.mkdtempSync(path.join(os.tmpdir(), `mdbook-${name}-`))
const QUIZ = '```quiz graded title="Week 1"\n? First?\n- no\n+ yes\n  > Because.\n? Second?\n+ a\n+ b\n- c\n```\n'

test('strip: the marks and the feedback leave the page; the key goes to the server', () => {
  const kept = {}
  const out = strip(`Intro\n\n${QUIZ}\nAfter\n`, (id, secret) => (kept[id] = secret))
  assert.deepEqual(kept, { 'week-1': { title: 'Week 1', key: [[0, 1], [1, 1, 0]] } })
  assert.match(out, /^````graded-quiz id="week-1"$/m)
  assert.ok(!/^[+>]/m.test(out) && !out.includes('Because') && !out.includes('"correct"') && !out.includes('key'), 'nothing in the page tells right from wrong')
  assert.match(out, /"questions":\[\{"text":"First\?","multiple":false,"options":\["no","yes"\]\}/)
  assert.match(out, /^Intro\n\n/)
  assert.match(out, /\nAfter\n$/)
})

test('strip: only quizzes marked graded, outside other fences; ids do not repeat', () => {
  const text = '```quiz\n? Q\n+ a\n- b\n```\n\n````md\n```quiz graded\n? Q\n+ a\n- b\n```\n````\n\n' + QUIZ + '\n' + QUIZ + '\n```quiz graded\n? Q\n+ a\n- b\n```\n'
  assert.equal(findGraded(text).length, 3)
  const ids = []
  const out = strip(text, (id) => ids.push(id))
  assert.deepEqual(ids.sort(), ['quiz-3', 'week-1', 'week-1-2'])
  assert.match(out, /^```quiz\n\? Q\n\+ a/m, 'a plain quiz is left to the quiz plugin')
  assert.match(out, /````md\n```quiz graded\n\? Q\n\+ a/, 'an example in a code block stays an example')
})

test('strip: a graded quiz that cannot be read is removed, never left with its key', () => {
  const warnings = []
  const out = strip('```quiz graded\n? Only one answer\n+ yes\n```\n', () => assert.fail('nothing to keep'), (m) => warnings.push(m))
  assert.ok(!out.includes('+ yes'))
  assert.match(out, /could not be read/)
  assert.match(warnings[0], /needs at least two answers/)
})

test('page: a graded quiz the build could not reach — in a list or a quote — is not drawn, by quiz or as code', async () => {
  const { default: quiz } = await import('../plugins/quiz/index.mjs')
  const md = new MarkdownIt({ html: true })
  quiz.markdown(md, { options: {} })
  grading.markdown(md, { options: {} })
  for (const text of ['1.  item\n\n    ```quiz graded\n    ? Q\n    + right\n    - wrong\n    ```\n', '> ```quiz graded\n> ? Q\n> + right\n> - wrong\n> ```\n', '1. one\n\n   - two\n\n     ~~~quiz graded title="x"\n     ? Q\n     + right\n     - wrong\n     ~~~\n']) {
    const warnings = []
    const staged = grading.content(text, { page: { dest: 'p.md' }, keep: () => assert.fail('nothing kept'), warn: (m) => warnings.push(m) })
    assert.match(warnings[0], /inside a list or a quote/, text)
    const html = md.render(staged)
    assert.match(html, /mdbook-graded-broken/, text)
    assert.ok(!html.includes('data-quiz') && !html.includes('right'), text)
  }
  // A plain quiz in a list is still the quiz plugin's.
  assert.match(md.render('- item\n\n  ```quiz\n  ? Q\n  + right\n  - wrong\n  ```\n'), /data-quiz/)
})

test('page: the form has no key and starts closed; a ```grades block is a placeholder', () => {
  const md = new MarkdownIt({ html: true })
  grading.markdown(md, { options: {} })
  const html = md.render(strip(QUIZ, () => {}) + '\n```grades\n```\n\n```js\n1\n```\n')
  assert.match(html, /<form class="mdbook-graded" v-pre data-id="week-1"/)
  assert.equal((html.match(/type="radio"/g) || []).length, 2)
  assert.equal((html.match(/type="checkbox"/g) || []).length, 3)
  assert.match(html, /class="mdbook-graded-check" disabled>/)
  assert.ok(!html.includes('data-quiz'))
  assert.match(html, /<div class="mdbook-grades" v-pre/)
  assert.match(html, /<pre><code class="language-js">/)
})

test('records: which attempt counts, and the limit', () => {
  const a = [{ at: '1', value: 1 }, { at: '2', value: 3 }, { at: '3', value: 2 }]
  assert.equal(counted(a, 'best').value, 3)
  assert.equal(counted(a, 'last').value, 2)
  assert.equal(counted(a, 'first').value, 1)
  assert.equal(counted([], 'best'), null)
  const base = { id: 'q', source: 'quiz', title: 'Q', max: 2, sub: 'ann', name: 'Ann', limit: 2 }
  let r = record(null, { ...base, value: 0, at: '1' })
  r = record(r.doc, { ...base, value: 2, at: '2' })
  assert.equal(r.refused, false)
  const third = record(r.doc, { ...base, value: 2, at: '3' })
  assert.equal(third.refused, true)
  assert.equal(third.doc, r.doc, 'a refused attempt changes nothing')
  assert.equal(record(r.doc, { ...base, sub: 'ben', name: 'Ben', value: 1, at: '4' }).doc.items.q.results.ben.attempts.length, 1)
  // A questionnaire's newest response replaces the one before.
  assert.deepEqual(record(r.doc, { ...base, value: 1, at: '9', replace: true }).doc.items.q.results.ann.attempts, [{ at: '9', value: 1 }])
  assert.deepEqual(policyOf({}), { attempts: 1, keep: 'best', show: 'questions' })
  assert.deepEqual(policyOf({ attempts: 0, keep: 'last', show: 'score' }), { attempts: 0, keep: 'last', show: 'score' })
  assert.deepEqual(policyOf({ attempts: -1, keep: 'x' }), { attempts: 1, keep: 'best', show: 'questions' })
})

test('csv: a name that looks like a formula is not one in a spreadsheet', () => {
  assert.equal(csvCell('=HYPERLINK("http://x")'), `"'=HYPERLINK(""http://x"")"`)
  assert.equal(csvCell('+1'), "'+1")
  assert.equal(csvCell('@a'), "'@a")
  assert.equal(csvCell('a,b'), '"a,b"')
  assert.equal(csvCell(3), '3')
  assert.equal(toCsv([{ name: '-x', page: '/p', title: 'T', value: 1, max: 2, attempts: 1, at: 'd' }]).split('\r\n')[1], "'-x,/p,T,1,2,1,d")
})

test('order: grading runs after wikilinks, so a graded quiz arriving through an embed is stripped too', async () => {
  const names = Object.keys(bundledPlugins())
  assert.ok(names.indexOf('grading') > names.indexOf('wikilinks'))
  const dir = tmp('grade')
  const files = {
    '.mdbook/config.yml': 'site:\n  title: T\nplugins:\n  wikilinks: true\n  quiz: true\n  grading: true\n',
    'README.md': '# Home\n\n![[Lesson]]\n',
    'lesson.md': `# Lesson\n\n${QUIZ}`
  }
  for (const [rel, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
    fs.writeFileSync(path.join(dir, rel), content)
  }
  const cfg = loadConfig(dir)
  const staging = stageContent(cfg, ingestGitbook(cfg), {}, await loadPlugins(cfg.plugins))
  for (const page of ['index.md', 'lesson.md']) {
    const staged = fs.readFileSync(path.join(staging, page), 'utf8')
    assert.match(staged, /graded-quiz id="week-1"/, page)
    assert.ok(!/^\+ /m.test(staged) && !staged.includes('Because'), `${page} carries no key`)
  }
  assert.deepEqual(Object.keys(cfg.pluginPrivate.grading).sort(), ['/#week-1', '/lesson#week-1'])
})

// --------------------------------------------------------------- over HTTP ---

let server, url, events
const TRUST = { userHeader: 'x-user', rolesHeader: 'x-roles' }
const listen = (s) => new Promise((r) => s.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${s.address().port}`)))
const as = (user, roles = 'student') => (user ? { 'x-user': user, 'x-roles': roles } : {})
const get = (p, headers = {}) => fetch(`${url}/_plugin/grading/${p}`, { headers })
const check = (body, headers = {}) =>
  fetch(`${url}/_plugin/grading/check`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: url, ...headers }, body: JSON.stringify(body) })

before(async () => {
  const dist = tmp('dist')
  for (const f of ['index.html', 'lesson.html', 'staff/exam.html']) {
    fs.mkdirSync(path.dirname(path.join(dist, f)), { recursive: true })
    fs.writeFileSync(path.join(dist, f), '<h1>page</h1>')
  }
  const secret = { title: 'Week 1', key: [[0, 1], [1, 1, 0]] }
  writePluginPrivate(dist, { grading: { [keyFor('/lesson', 'week-1')]: secret, [keyFor('/staff/exam', 'final')]: { title: '=Final', key: [[1, 0]] } } })
  const loaded = await loadPlugins(resolvePlugins({ grading: { teachers: ['teacher'], attempts: 2 } }))
  loaded.push({ name: 'teller', options: {}, plugin: { serve: (ctx) => ((events = ctx.events), null) } })
  const plugins = await serveHandlers(loaded, { dataDir: tmp('data'), auth: true, dist })
  const auth = { access: 'authenticated', trustProxy: TRUST }
  const acl = { default: 'authenticated', rules: [{ path: 'staff/**', access: ['teacher'] }], pages: {}, assets: [] }
  server = http.createServer(createHandler({ dist, quiet: true, plugins, auth, acl }))
  url = await listen(server)
})
after(() => server.close())

test('http: the key is not a file, and no answer of the server names a right option', async () => {
  assert.equal((await fetch(`${url}/_private/grading.json`, { headers: as('tea', 'teacher') })).status, 404)
  const state = await (await get('state?page=/lesson&id=week-1', as('ann'))).json()
  assert.deepEqual(state, { signedIn: true, total: 2, attemptsLeft: 2, mine: null })
  assert.equal((await get('state?page=/lesson&id=nope', as('ann'))).status, 404)
})

test('http: the server checks the picks, records the attempt, and stops at the limit', async () => {
  assert.equal((await check({ page: '/lesson', id: 'week-1', picks: [[1], [0, 1]] })).status, 401)
  for (const picks of [[[1]], [[1], []], [[5], [0]], [[1], [0, 1, 2, 2]], 'x', [[1], ['0']]]) {
    assert.equal((await check({ page: '/lesson', id: 'week-1', picks }, as('ann'))).status, 400, JSON.stringify(picks))
  }
  const first = await (await check({ page: '/lesson', id: 'week-1', picks: [[1], [0]], right: 2, score: 2 }, as('ann'))).json()
  assert.deepEqual(first, { right: 1, total: 2, questions: [true, false], attemptsLeft: 1, mine: { value: 1, max: 2, at: first.mine.at, attempts: 1 } })
  assert.ok(!JSON.stringify(first).includes('key'))
  const second = await (await check({ page: '/lesson', id: 'week-1', picks: [[0], [0, 1]] }, as('ann'))).json()
  assert.equal(second.right, 1)
  assert.equal(second.attemptsLeft, 0)
  const third = await check({ page: '/lesson', id: 'week-1', picks: [[1], [0, 1]] }, as('ann'))
  assert.equal(third.status, 409)
  assert.equal((await third.json()).mine.attempts, 2, 'the attempt past the limit was not recorded')
  assert.equal((await (await check({ page: '/lesson', id: 'week-1', picks: [[1], [1, 0]] }, as('ben'))).json()).right, 2)
  assert.equal((await check({ page: '/lesson', id: 'week-1', picks: [[1], [0, 1]] }, { ...as('cat'), Origin: 'https://elsewhere.example' })).status, 403)
})

test('http: a reader sees their own results, a teacher everyone\'s; a graded questionnaire is recorded too', async () => {
  await events.emit('score', { source: 'questionnaire', page: '/lesson', id: 'survey', title: 'Survey', sub: 'ann', name: 'ann', value: 6, max: 12, at: '2026-01-01T00:00:00.000Z' })
  await events.emit('score', { source: 'questionnaire', page: '/lesson', id: 'survey', title: 'Survey', sub: 'ann', name: 'ann', value: 9, max: 12, at: '2026-01-02T00:00:00.000Z' })
  assert.equal((await get('book')).status, 401)
  const mine = await (await get('book', as('ann'))).json()
  assert.equal(mine.teacher, false)
  assert.deepEqual(mine.rows.map((r) => [r.name, r.id, r.value, r.max, r.attempts]), [['ann', 'survey', 9, 12, 1], ['ann', 'week-1', 1, 2, 2]])
  const all = await (await get('book', as('tea', 'teacher'))).json()
  assert.equal(all.teacher, true)
  assert.deepEqual(all.rows.map((r) => `${r.name}:${r.id}:${r.value}`), ['ann:survey:9', 'ann:week-1:1', 'ben:week-1:2'])
  assert.equal((await get('book.csv', as('ann'))).status, 403)
  const csv = await get('book.csv', as('tea', 'teacher'))
  assert.match(csv.headers.get('content-type'), /text\/csv/)
  assert.equal((await csv.text()).trim().split('\r\n').length, 4)
})

test('http: when a graded questionnaire\'s response is removed, its score leaves the results', async () => {
  await events.emit('score-removed', { source: 'questionnaire', page: '/lesson', id: 'survey', sub: 'ann' })
  const rows = (await (await get('book', as('tea', 'teacher'))).json()).rows
  assert.deepEqual(rows.map((r) => `${r.name}:${r.id}`), ['ann:week-1', 'ben:week-1'])
})

test('http: a quiz on a gated page does not exist for a reader without the role, and its results stay with those who may open it', async () => {
  assert.equal((await get('state?page=/staff/exam&id=final', as('ann'))).status, 404)
  assert.equal((await check({ page: '/staff/exam', id: 'final', picks: [[0]] }, as('ann'))).status, 404)
  assert.equal((await check({ page: '/staff/exam', id: 'final', picks: [[0]] }, as('tea', 'teacher'))).status, 200)
  // Its results are listed only for a reader who may open the page.
  const other = await (await get('book', as('ann'))).json()
  assert.ok(other.rows.every((r) => r.page !== '/staff/exam'))
  assert.match(await (await get('book.csv', as('tea', 'teacher'))).text(), /tea,\/staff\/exam,'=Final,1,1,1,/)
})

test('server: off without sign-in or a data folder', async () => {
  const [p] = await loadPlugins(resolvePlugins({ grading: true }))
  const ctx = { options: {}, kept: {}, log: () => {}, events: { on() {}, emit() {} } }
  assert.equal(p.plugin.serve({ ...ctx, store: {}, auth: false }), null)
  assert.equal(p.plugin.serve({ ...ctx, store: null, auth: true }), null)
})
