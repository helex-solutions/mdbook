// The questionnaire plugin: the engine, the block at build time, and what the
// server keeps and sends on.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import MarkdownIt from 'markdown-it'
import { toModel, enabledIds, computeScores, check, buildResponse, parseWeightSum, pick } from '../plugins/questionnaire/engine.mjs'
import questionnaire, { findFences, resolveBlock, attrsOf, keyOf, fhirOf, forward, prune } from '../plugins/questionnaire/index.mjs'
import { parseQuiz, toQuestionnaire } from '../plugins/quiz/quiz.mjs'
import { resolvePlugins, loadPlugins, serveHandlers, PRIVATE_DIR } from '../src/plugins.mjs'
import { createHandler, isPrivatePath } from '../src/serve.mjs'
import { stageContent, loadConfig, writePluginPrivate } from '../src/build.mjs'
import { ingestGitbook } from '../src/ingest/gitbook.mjs'

const tmp = (name) => fs.mkdtempSync(path.join(os.tmpdir(), `mdbook-${name}-`))
const W = 'http://hl7.org/fhir/StructureDefinition/itemWeight'
const T = 'http://hl7.org/fhir/StructureDefinition/translation'
const CALC = 'http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-calculatedExpression'
const et = (text) => ({ extension: [{ url: T, extension: [{ url: 'lang', valueCode: 'et' }, { url: 'content', valueString: text }] }] })
const option = (code, display, weight) => ({ extension: [{ url: W, valueDecimal: weight }], valueCoding: { system: 'urn:s', code, display, _display: et(`${display} (et)`) } })
const scale = (linkId, extra = {}) => ({ linkId, text: `Q ${linkId}`, type: 'coding', required: true, answerOption: [option('n', 'No', 0), option('s', 'Some', 1), option('m', 'Much', 2)], ...extra })
const sum = (ids, tail = '') => `%resource.item.where(linkId in (${ids.map((i) => `'${i}'`).join(' | ')})).answer.value.weight().sum()${tail}`
const score = (linkId, expression, type = 'integer') => ({ linkId, type, readOnly: true, text: `Total (0–4)`, extension: [{ url: CALC, valueExpression: { language: 'text/fhirpath', expression } }] })

const Q = {
  resourceType: 'Questionnaire',
  id: 'demo',
  url: 'https://example.org/Questionnaire/demo',
  version: '1.0',
  title: 'Demo',
  _title: et('Näidis'),
  copyright: '© Example',
  item: [
    { linkId: 'intro', type: 'display', text: 'Read this first.' },
    scale('a'),
    scale('b'),
    { linkId: 'pets', type: 'boolean', text: 'Any pets?' },
    { linkId: 'which', type: 'string', text: 'Which?', required: true, maxLength: 20, enableWhen: [{ question: 'pets', operator: '=', answerBoolean: true }] },
    { linkId: 'age', type: 'integer', text: 'Age', extension: [{ url: 'http://hl7.org/fhir/StructureDefinition/minValue', valueInteger: 0 }] },
    score('total', sum(['a', 'b'])),
    score('index', `(${sum(['a', 'b'])}) * 25`, 'decimal')
  ]
}
const BANDS = { scores: { total: { bands: [{ low: 0, high: 1, code: { en: 'low', et: 'madal' }, interpretation: 'Fine.' }, { low: 2, high: 4, code: 'high' }] } } }
const model = () => toModel(Q, BANDS)

// ------------------------------------------------------------------ engine ---

test('engine: a Questionnaire becomes items, scores taken out of the tree, and the languages it carries', () => {
  const warnings = []
  const m = toModel(Q, BANDS, (w) => warnings.push(w))
  assert.deepEqual(warnings, [])
  assert.deepEqual(m.items.map((i) => i.linkId), ['intro', 'a', 'b', 'pets', 'which', 'age'])
  assert.deepEqual(m.langs, ['en', 'et'])
  assert.equal(m.canonical, 'https://example.org/Questionnaire/demo|1.0')
  assert.equal(pick(m.title, 'et'), 'Näidis')
  assert.equal(pick(m.title, 'fr'), 'Demo', 'an unknown language falls back to the base text')
  // The range is worked out from the weights; the "(0–4)" of the title is not shown twice.
  assert.deepEqual(m.scores.map((s) => [s.id, s.title, s.min, s.max, s.factor]), [['total', 'Total', 0, 4, 1], ['index', 'Total', 0, 100, 25]])
  assert.equal(m.items[1].options[2].weight, 2)
})

test('engine: the weight-sum expression, R4 and R5, with and without a factor', () => {
  assert.deepEqual(parseWeightSum(sum(['a', 'b'])), { linkIds: ['a', 'b'], factor: 1 })
  assert.deepEqual(parseWeightSum(`(${sum(['a']).replace('weight()', 'ordinal()')}) * 4`), { linkIds: ['a'], factor: 4 })
  assert.equal(parseWeightSum("%resource.item.answer.value.count()"), null)
})

test('engine: a score is valid only once every item it sums is answered', () => {
  const m = model()
  let r = computeScores(m, { a: 1 })
  assert.deepEqual([r[0].value, r[0].answered, r[0].required, r[0].valid], [1, 1, 2, false])
  r = computeScores(m, { a: 1, b: 2 })
  assert.deepEqual([r[0].value, r[0].valid, r[0].band.code], [3, true, 'high'])
  assert.deepEqual([r[1].value, r[1].valid], [75, true])
  assert.equal(computeScores(m, {})[0].value, undefined)
})

test('engine: enableWhen hides a question, and a hidden answer counts for nothing', () => {
  const m = model()
  assert.ok(!enabledIds(m, {}).has('which'))
  assert.ok(enabledIds(m, { pets: true }).has('which'))
  // Required only while it shows.
  assert.deepEqual(check(m, { a: 0, b: 0 }).missing, [])
  assert.deepEqual(check(m, { a: 0, b: 0, pets: true }).missing, ['which'])
  // An answer to a hidden question is dropped, not stored.
  assert.deepEqual(check(m, { a: 0, b: 0, pets: false, which: 'cat' }).answers, { a: 0, b: 0, pets: false })
})

test('engine: enableWhen on a coded answer compares the code; operators and behaviour', () => {
  const q = { resourceType: 'Questionnaire', item: [scale('a'), { linkId: 'x', type: 'string', enableWhen: [{ question: 'a', operator: '=', answerCoding: { system: 'urn:s', code: 'm' } }] }, { linkId: 'n', type: 'integer' }, { linkId: 'y', type: 'string', enableBehavior: 'any', enableWhen: [{ question: 'n', operator: '>=', answerInteger: 18 }, { question: 'a', operator: 'exists', answerBoolean: true }] }, { linkId: 'z', type: 'string', enableWhen: [{ question: 'a', operator: 'exists', answerBoolean: false }] }] }
  const m = toModel(q)
  const on = (answers) => [...enabledIds(m, answers)].filter((id) => 'xyz'.includes(id)).join('')
  assert.equal(on({}), 'z')
  assert.equal(on({ a: 2 }), 'xy')
  assert.equal(on({ a: 1 }), 'y')
  assert.equal(on({ n: 18 }), 'yz')
  assert.equal(on({ n: 17 }), 'z')
})

test('engine: answers are held to their items', () => {
  const m = model()
  const errors = (answers) => check(m, answers).errors.map((e) => e.linkId)
  assert.deepEqual(errors({ a: 7 }), ['a'], 'not one of the options')
  assert.deepEqual(errors({ a: [0, 1] }), ['a'], 'one answer only')
  assert.deepEqual(errors({ a: '1' }), ['a'])
  assert.deepEqual(errors({ age: -1 }), ['age'])
  assert.deepEqual(errors({ age: 1.5 }), ['age'])
  assert.deepEqual(errors({ pets: 'yes' }), ['pets'])
  assert.deepEqual(errors({ pets: true, which: 'x'.repeat(21) }), ['which'])
  // Unknown ids, display items and scores are ignored, never stored.
  assert.deepEqual(check(m, { nope: 1, intro: 'x', total: 99, a: 1 }).answers, { a: 1 })
  assert.deepEqual(check(m, null).answers, {})
})

test('engine: the response follows the questionnaire, in the chosen language, with valid scores only', () => {
  const m = model()
  const r = buildResponse(m, check(m, { a: 1, b: 2, pets: true, which: 'cat', age: 30 }).answers, { lang: 'et', authored: '2026-01-01T00:00:00+00:00' })
  assert.equal(r.resourceType, 'QuestionnaireResponse')
  assert.equal(r.questionnaire, 'https://example.org/Questionnaire/demo|1.0')
  assert.equal(r.language, 'et')
  assert.deepEqual(r.item.map((i) => i.linkId), ['a', 'b', 'pets', 'which', 'age', 'total', 'index'])
  assert.deepEqual(r.item[0].answer, [{ valueCoding: { system: 'urn:s', code: 's', display: 'Some (et)' } }])
  assert.deepEqual(r.item[2].answer, [{ valueBoolean: true }])
  assert.deepEqual(r.item[5].answer, [{ valueInteger: 3 }])
  assert.deepEqual(r.item[6].answer, [{ valueDecimal: 75 }])
  // An incomplete form carries no score.
  assert.deepEqual(buildResponse(m, { a: 1 }).item.map((i) => i.linkId), ['a'])
})

test('engine: what it cannot draw or compute is reported, not guessed', () => {
  const warnings = []
  const m = toModel(
    { resourceType: 'Questionnaire', item: [{ linkId: 'q', type: 'quantity' }, { linkId: 'v', type: 'choice', answerValueSet: 'http://x' }, { linkId: 'v' , type: 'string' }, score('s', '%resource.item.answer.value.ofType(Coding).count()')] },
    { scores: { other: {} } },
    (w) => warnings.push(w)
  )
  assert.equal(warnings.length, 5)
  assert.ok(m.items.every((i) => i.unsupported))
  assert.deepEqual(computeScores(m, {}).map((r) => [r.valid, r.computable]), [[false, false]])
  assert.throws(() => toModel({ resourceType: 'Patient' }), /not a FHIR Questionnaire/)
})

test('engine: a quiz exported as a Questionnaire is drawn and scored', () => {
  const q = toQuestionnaire(parseQuiz('? One?\n+ yes\n- no\n? Two?\n- no\n+ yes\n'), { id: 'quiz-x', title: 'X' })
  const warnings = []
  const m = toModel(q, {}, (w) => warnings.push(w))
  assert.deepEqual(warnings, [])
  assert.deepEqual([m.scores[0].min, m.scores[0].max], [0, 2])
  assert.equal(computeScores(m, { q1: 0, q2: 1 })[0].value, 2)
  // A question with several right answers: its weights add up, and so does the range.
  const many = toModel(toQuestionnaire(parseQuiz('? Pick two\n+ a\n+ b\n- c\n? One\n+ x\n- y\n')))
  assert.deepEqual([many.scores[0].min, many.scores[0].max], [0, 3])
  const r = computeScores(many, { q1: [0, 1], q2: 0 })[0]
  assert.deepEqual([r.value, r.valid], [3, true])
  assert.equal(buildResponse(many, { q1: [0, 1], q2: 0 }).item.at(-1).answer[0].valueDecimal, 3)
})

// ------------------------------------------------------------------- block ---

test('block: fences are found outside other fences; attributes are read', () => {
  const text = 'a\n```questionnaire src="x.json" graded\n```\n\n````md\n```questionnaire\n{}\n```\n````\n~~~questionnaire id=two\n{}\n~~~\n'
  assert.deepEqual(findFences(text).map((f) => [f.start, f.end]), [[1, 2], [9, 11]])
  assert.deepEqual(attrsOf('questionnaire src="x.json" graded id=two'), { src: 'x.json', graded: true, id: 'two' })
})

test('block: src reads the file and the scores file beside it; the block content overrides', () => {
  const files = { 'q.json': JSON.stringify(Q), 'q.scores.yml': 'scores:\n  total:\n    max: 9\n' }
  const readFile = (rel) => {
    if (!(rel in files)) throw Object.assign(new Error('no file'), { code: 'ENOENT' })
    return files[rel]
  }
  assert.equal(resolveBlock('questionnaire src="q.json"', '', { readFile }).model.scores[0].max, 9)
  assert.equal(resolveBlock('questionnaire src="q.json"', 'scores:\n  total:\n    max: 5\n', { readFile }).model.scores[0].max, 5)
  delete files['q.scores.yml']
  const b = resolveBlock('questionnaire src="q.json" graded', '', { readFile })
  assert.deepEqual([b.id, b.graded, b.model.scores[0].max], ['demo', true, 4])
  assert.throws(() => resolveBlock('questionnaire', ''), /give the Questionnaire/)
})

const md = () => {
  const m = new MarkdownIt({ html: true })
  questionnaire.markdown(m, { options: {} })
  return m
}

test('block: the page carries the whole form as HTML, in the page language', () => {
  const html = md().render('```questionnaire lang="et"\n' + JSON.stringify(Q) + '\n```\n')
  assert.match(html, /<div class="mdbook-qn" v-pre data-id="demo"/)
  assert.match(html, /class="mdbook-qn-title"[^>]*>Näidis</)
  assert.match(html, /<div class="mdbook-qn-info" data-item="intro">/)
  assert.equal((html.match(/type="radio"/g) || []).length, 8, 'three options twice, and yes/no')
  assert.match(html, /Q a<\/span> <span class="mdbook-qn-required"/)
  assert.match(html, /data-score="total"><strong>Total<\/strong> <span class="mdbook-qn-value">—<\/span><span class="mdbook-qn-range"> \(0–4\)/)
  assert.match(html, /© Example/)
  assert.match(html, /data-lang="et" aria-pressed="true"/)
  // Text of the Questionnaire is text, never markup.
  const evil = { ...Q, title: '<img src=x onerror=1>', _title: undefined }
  assert.ok(!md().render('```questionnaire\n' + JSON.stringify(evil) + '\n```\n').includes('<img'))
})

test('block: a broken block says what is wrong instead of breaking the page', () => {
  assert.match(md().render('```questionnaire\n{"resourceType":"Patient"}\n```\n'), /mdbook-qn-broken[\s\S]*not a FHIR Questionnaire/)
  assert.match(md().render('```questionnaire\nnot json\n```\n'), /mdbook-qn-broken/)
  // Other fences are left to the site.
  assert.match(md().render('```js\n1\n```\n'), /<pre><code class="language-js">/)
})

test('staging: the block is resolved once, its model is kept for the server, and problems are reported', async () => {
  const dir = tmp('qn')
  const files = {
    '.mdbook/config.yml': 'site:\n  title: T\nplugins:\n  questionnaire: true\n',
    'README.md': '# Home\n\n```questionnaire src="forms/q.json" graded\n```\n\n```questionnaire src="missing.json"\n```\n',
    'forms/q.json': JSON.stringify(Q),
    'forms/q.scores.yml': 'scores:\n  total:\n    bands:\n      - { low: 0, high: 4, code: any }\n'
  }
  for (const [rel, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
    fs.writeFileSync(path.join(dir, rel), content)
  }
  const cfg = loadConfig(dir)
  const staging = stageContent(cfg, ingestGitbook(cfg), {}, await loadPlugins(cfg.plugins))
  const staged = fs.readFileSync(path.join(staging, 'index.md'), 'utf8')
  assert.match(staged, /^````questionnaire id="demo" lang="en" graded$/m)
  assert.match(staged, /```questionnaire src="missing.json"/, 'a block that cannot be read stays as written')
  const kept = cfg.pluginPrivate.questionnaire
  assert.deepEqual(Object.keys(kept), ['/#demo'])
  assert.equal(kept['/#demo'].graded, true)
  assert.equal(kept['/#demo'].model.scores[0].bands[0].code, 'any')
  // A file outside the project is never read.
  assert.throws(() => resolveBlock('questionnaire src="../../etc/passwd"', '', { readFile: (rel) => { throw new Error(`${rel} is outside the project folder`) } }), /outside/)
})

test('private build data: written per plugin, replaced on each build, and never served', () => {
  const out = tmp('out')
  writePluginPrivate(out, { questionnaire: { k: 1 }, empty: {} })
  assert.deepEqual(fs.readdirSync(path.join(out, PRIVATE_DIR)), ['questionnaire.json'])
  writePluginPrivate(out, {})
  assert.ok(!fs.existsSync(path.join(out, PRIVATE_DIR)), 'a build that keeps nothing leaves no stale folder')
  for (const r of ['/_private/x.json', '//_private/x', '/_PRIVATE/x', '/a/../_private/x', '/./_private']) assert.ok(isPrivatePath(out, r), r)
  for (const r of ['/private/x', '/guide/_private/x', '/']) assert.ok(!isPrivatePath(out, r), r)
})

// --------------------------------------------------------------- over HTTP ---

let server, url, fhirServer, fhirUrl, dataDir
const received = []
let fhirStatus = 201
const TRUST = { userHeader: 'x-user', rolesHeader: 'x-roles' }
const listen = (s) => new Promise((r) => s.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${s.address().port}`)))
const as = (user, roles = 'student') => (user ? { 'x-user': user, 'x-roles': roles } : {})
const get = (p, headers = {}) => fetch(`${url}/_plugin/questionnaire/${p}`, { headers })
const post = (p, body, headers = {}) =>
  fetch(`${url}/_plugin/questionnaire/${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: url, ...headers }, body: JSON.stringify(body) })
const scored = []
const removed = []

before(async () => {
  fhirServer = http.createServer(async (req, res) => {
    let body = ''
    for await (const c of req) body += c
    received.push({ url: req.url, auth: req.headers.authorization, body: JSON.parse(body) })
    res.writeHead(fhirStatus, { 'Content-Type': 'application/fhir+json' })
    res.end(JSON.stringify({ resourceType: 'OperationOutcome', issue: [{ diagnostics: 'SECRET-DETAIL' }] }))
  })
  fhirUrl = await listen(fhirServer)
  const dist = tmp('dist')
  for (const f of ['index.html', 'survey.html', 'staff/index.html']) {
    fs.mkdirSync(path.dirname(path.join(dist, f)), { recursive: true })
    fs.writeFileSync(path.join(dist, f), '<h1>page</h1>')
  }
  writePluginPrivate(dist, { questionnaire: { [keyOf('/survey', 'demo')]: { model: model(), graded: true }, [keyOf('/staff/', 'demo')]: { model: model() } } })
  dataDir = tmp('data')
  process.env.MDBOOK_TEST_FHIR_TOKEN = 'tok'
  const enabled = resolvePlugins({ questionnaire: { viewers: ['teacher'], fhir: { url: `${fhirUrl}/fhir/`, tokenEnv: 'MDBOOK_TEST_FHIR_TOKEN', label: 'the course server' } } })
  const loaded = await loadPlugins(enabled)
  // A second plugin listening, as `grading` does.
  loaded.push({ name: 'listener', options: {}, plugin: { serve: ({ events }) => (events.on('score', (s) => scored.push(s)), events.on('score-removed', (s) => removed.push(s)), null) } })
  const plugins = await serveHandlers(loaded, { dataDir, auth: true, dist })
  const auth = { access: 'authenticated', trustProxy: TRUST }
  const acl = { default: 'authenticated', rules: [{ path: 'staff/**', access: ['teacher'] }], pages: {}, assets: [] }
  server = http.createServer(createHandler({ dist, quiet: true, plugins, auth, acl }))
  url = await listen(server)
})
after(() => {
  server.close()
  fhirServer.close()
})

test('http: the kept models are not a file anyone can fetch', async () => {
  for (const p of ['/_private/questionnaire.json', '/_PRIVATE/questionnaire.json']) {
    assert.equal((await fetch(url + p, { headers: as('tea', 'teacher') })).status, 404, p)
  }
})

test('http: state says, before anything is sent, what will happen to the answers', async () => {
  assert.equal((await get('state?page=/survey&id=demo')).status, 401)
  assert.equal((await get('state?page=/survey&id=nope', as('ann'))).status, 404)
  assert.equal((await get('state?page=/nowhere&id=demo', as('ann'))).status, 404)
  const s = await (await get('state?page=/survey&id=demo', as('ann'))).json()
  assert.deepEqual(s, { signedIn: true, viewers: ['teacher'], forward: { label: 'the course server', identify: false }, graded: true, mine: null })
})

test('http: a submission is checked, scored and built on the server; what the browser claims is ignored', async () => {
  assert.equal((await post('submit', { page: '/survey', id: 'demo', answers: { a: 1 } })).status, 401)
  const bad = await post('submit', { page: '/survey', id: 'demo', answers: { a: 1, pets: true } }, as('ann'))
  assert.equal(bad.status, 400)
  assert.deepEqual((await bad.json()).missing, ['b', 'which'])
  assert.equal((await post('submit', { page: '/survey', id: 'demo', answers: { a: 9, b: 0 } }, as('ann'))).status, 400)
  assert.equal(received.length, 0, 'nothing is sent on for a refused submission')
  const ok = await post('submit', { page: '/survey', id: 'demo', lang: 'et', answers: { a: 2, b: 2, total: 0, nope: 'x' }, response: { item: 'forged' }, scores: [{ id: 'total', value: 0 }] }, as('ann'))
  assert.equal(ok.status, 200)
  const body = await ok.json()
  assert.equal(body.stored, true)
  assert.equal(body.forward, 'ok')
  assert.deepEqual(body.scores.map((s) => [s.id, s.value]), [['total', 4], ['index', 100]])
  assert.equal(body.response.language, 'et')
  assert.deepEqual(body.response.item.map((i) => i.linkId), ['a', 'b', 'total', 'index'])
})

test('http: the copy sent on goes to the configured server, with the token, and without the name unless asked', async () => {
  assert.equal(received.length, 1)
  assert.equal(received[0].url, '/fhir/QuestionnaireResponse')
  assert.equal(received[0].auth, 'Bearer tok')
  assert.equal(received[0].body.resourceType, 'QuestionnaireResponse')
  assert.equal(received[0].body.subject, undefined)
  assert.ok(!JSON.stringify(received[0].body).includes('ann'))
})

test('http: a graded block reports its first score to whoever listens', () => {
  assert.equal(scored.length, 1)
  assert.deepEqual({ ...scored[0], at: null }, { source: 'questionnaire', page: '/survey', id: 'demo', title: 'Demo', sub: 'ann', name: 'ann', value: 4, max: 4, at: null })
})

test('http: one response per reader; the reader gets it back and may delete it; viewers read all', async () => {
  fhirStatus = 500
  const again = await (await post('submit', { page: '/survey', id: 'demo', answers: { a: 0, b: 1 } }, as('ann'))).json()
  assert.equal(again.forward, 'failed')
  assert.ok(!JSON.stringify(again).includes('SECRET-DETAIL'), 'the other server\'s words never reach the reader')
  fhirStatus = 201
  await post('submit', { page: '/survey', id: 'demo', answers: { a: 2, b: 0 } }, as('ben'))
  const mine = (await (await get('state?page=/survey&id=demo', as('ann'))).json()).mine
  assert.deepEqual(mine.answers, { a: 0, b: 1 })
  assert.equal(mine.forward, 'failed')
  assert.equal((await get('responses?page=/survey&id=demo', as('ann'))).status, 403)
  const all = (await (await get('responses?page=/survey&id=demo', as('tea', 'teacher'))).json()).responses
  assert.deepEqual(all.map((r) => r.name).sort(), ['ann', 'ben'])
  assert.deepEqual(all.find((r) => r.name === 'ann').response.subject, { display: 'ann' })
  assert.equal((await (await get('state?page=/survey&id=demo', as('tea', 'teacher'))).json()).count, 2)
  const before = removed.length
  assert.equal((await post('delete', { page: '/survey', id: 'demo' }, as('ann'))).status, 200)
  assert.deepEqual(removed.slice(before), [{ source: 'questionnaire', page: '/survey', id: 'demo', sub: 'ann' }], 'a graded block tells the gradebook')
  assert.equal((await (await get('state?page=/survey&id=demo', as('ann'))).json()).mine, null)
  assert.equal((await (await get('responses?page=/survey&id=demo', as('tea', 'teacher'))).json()).responses.length, 1)
  // One document per questionnaire, in the plugin's own folder.
  assert.equal(fs.readdirSync(path.join(dataDir, 'questionnaire')).length, 1)
})

test('http: a questionnaire on a gated page does not exist for a reader without the role', async () => {
  assert.equal((await get('state?page=/staff/&id=demo', as('ann'))).status, 404)
  assert.equal((await post('submit', { page: '/staff/', id: 'demo', answers: { a: 0, b: 0 } }, as('ann'))).status, 404)
  assert.equal((await get('state?page=/staff/&id=demo', as('tea', 'teacher'))).status, 200)
  assert.equal((await post('submit', { page: '/survey', id: 'demo', answers: { a: 0, b: 0 } }, { ...as('ann'), Origin: 'https://elsewhere.example' })).status, 403)
})

test('server: off without sign-in, without a data folder, or when told not to store', async () => {
  const [p] = await loadPlugins(resolvePlugins({ questionnaire: true }))
  const ctx = { options: {}, kept: {}, log: () => {}, events: { on() {}, emit() {} } }
  assert.equal(p.plugin.serve({ ...ctx, store: {}, auth: false }), null)
  assert.equal(p.plugin.serve({ ...ctx, store: null, auth: true }), null)
  assert.equal(p.plugin.serve({ ...ctx, store: {}, auth: true, options: { store: false } }), null)
  assert.equal(typeof p.plugin.serve({ ...ctx, store: {}, auth: true }), 'function')
})

test('fhir: the address comes from the config only, and a slow or absent server is a failure, not a hang', async () => {
  assert.equal(fhirOf({}), null)
  assert.throws(() => fhirOf({ fhir: { url: 'file:///etc/passwd' } }), /http or https/)
  assert.throws(() => fhirOf({ fhir: { url: 'nonsense' } }), /not a URL/)
  assert.deepEqual(fhirOf({ fhir: { url: 'https://f.example/fhir/', tokenEnv: 'NOPE' } }, {}), { url: 'https://f.example/fhir', token: null, identify: false, label: 'f.example' })
  const slow = await forward({ url: 'http://x' }, {}, { fetchImpl: (u, o) => new Promise((_, rej) => o.signal.addEventListener('abort', () => rej(o.signal.reason))), timeoutMs: 20 })
  assert.deepEqual([slow.status, slow.reason], ['failed', 'timeout'])
  assert.equal((await forward({ url: 'http://127.0.0.1:1' }, {})).status, 'failed')
})

test('retention: old responses go; a document with none left goes whole', () => {
  const day = 24 * 60 * 60 * 1000
  const now = Date.parse('2026-06-01T00:00:00Z')
  const doc = { responses: { a: { at: new Date(now - 10 * day).toISOString() }, b: { at: new Date(now - 100 * day).toISOString() } } }
  assert.deepEqual(Object.keys(prune(doc, 30, now).responses), ['a'])
  assert.equal(prune(doc, 5, now), null)
  assert.equal(prune(doc, 0, now), doc)
})
