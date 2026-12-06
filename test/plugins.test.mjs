import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import MarkdownIt from 'markdown-it'
import {
  PLUGINS_DIR,
  bundledPlugins,
  resolvePlugins,
  loadPlugins,
  configSource,
  themeSource,
  markdownHooks,
  serveHandlers
} from '../src/plugins.mjs'
import { createHandler } from '../src/serve.mjs'
import { applyMarkdown } from '../src/markdown/index.mjs'
import httpRun, { parseRequest, allowedOrigins, parseInfo, titleId } from '../plugins/http-run/index.mjs'
import quizPlugin, { parseQuiz, keyOf, isRight, toQuestionnaire, labelsOf } from '../plugins/quiz/index.mjs'

// ------------------------------------------------------------- the switch ---

test('plugins.yml lists exactly the plugin folders, every one off', () => {
  const folders = fs
    .readdirSync(PLUGINS_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort()
  const listed = bundledPlugins()
  assert.deepEqual(Object.keys(listed).sort(), folders)
  for (const [name, on] of Object.entries(listed)) assert.equal(on, false, `${name} must default to off`)
  for (const name of folders) assert.ok(fs.existsSync(path.join(PLUGINS_DIR, name, 'index.mjs')))
})

test('nothing is enabled unless the site says so', () => {
  assert.deepEqual(resolvePlugins(undefined), [])
  assert.deepEqual(resolvePlugins({}), [])
  assert.deepEqual(resolvePlugins({ 'http-run': false }), [])
  assert.deepEqual(resolvePlugins({ 'http-run': { enabled: false, proxy: ['https://a.test'] } }), [])
})

test('true enables; a section enables with options', () => {
  const [on] = resolvePlugins({ 'http-run': true })
  assert.equal(on.name, 'http-run')
  assert.deepEqual(on.options, {})
  assert.deepEqual(resolvePlugins({ 'http-run': { proxy: ['https://a.test'] } })[0].options, {
    proxy: ['https://a.test']
  })
})

test('an unknown plugin fails, naming the ones that exist', () => {
  assert.throws(() => resolvePlugins({ 'http-rum': true }), /unknown plugin "http-rum"\. mdbook ships: .*http-run/)
  assert.throws(() => resolvePlugins(['http-run']), /expected a section/)
  assert.throws(() => resolvePlugins({ 'http-run': 'yes' }), /must be true, false/)
})

// ------------------------------------------------- what the build generates ---

test('with no plugin enabled the generated files import no plugin code', () => {
  const config = configSource('/m/vitepress.mjs', { title: 'T' }, [])
  const theme = themeSource('/m/theme/index.mjs', '/m/skin.css', [], '/m/theme/plugins.mjs')
  assert.ok(!/plugin/i.test(config))
  assert.ok(!/plugin/i.test(theme))
  assert.match(theme, /^import theme from "\/m\/theme\/index\.mjs"\nimport "\/m\/skin\.css"\nexport default theme\n$/)
})

test('an enabled plugin is imported by absolute path; only clientOptions reach the browser', async () => {
  const enabled = resolvePlugins({ 'http-run': { proxy: ['https://api.test/v1', 'nonsense'], secret: 's3' } })
  const loaded = await loadPlugins(enabled)
  const config = configSource('/m/vitepress.mjs', {}, enabled)
  assert.match(config, new RegExp(`import plugin0 from "${PLUGINS_DIR.replace(/[/.\\-]/g, '\\$&')}/http-run/index\\.mjs"`))
  assert.match(config, /\{ plugins: \[\{ name: "http-run", plugin: plugin0/)
  const theme = themeSource('/m/theme/index.mjs', '/m/skin.css', loaded, '/m/theme/plugins.mjs')
  assert.match(theme, /usePlugins\(\[\{ name: "http-run", theme: pluginTheme0, options: \{"proxy":\["https:\/\/api\.test"\],"proxyMethods":\["GET","HEAD"\]\} \}\]\)/)
  assert.ok(!theme.includes('s3'), 'an option the plugin did not publish must not reach the theme')
})

// ------------------------------------------------------------- markdown hook ---

const FENCE = '```http run\nGET https://api.test/x?a={{b}}\nAccept: application/json\n```\n'

function render(plugins) {
  const md = new MarkdownIt({ html: true })
  applyMarkdown(md, { extraPlugins: markdownHooks(plugins) })
  return md.render(FENCE)
}

test('off: an `http run` fence is an ordinary code block', () => {
  const html = render([])
  assert.ok(!html.includes('mdbook-http-run'))
  assert.match(html, /<pre><code class="language-http">GET https:\/\/api\.test/)
})

test('on: the fence gets a Run button and carries the request url-encoded', () => {
  const html = render([{ name: 'http-run', plugin: httpRun, options: {} }])
  assert.match(html, /<div class="mdbook-http-run" data-request="GET%20https%3A%2F%2Fapi\.test%2Fx%3Fa%3D%7B%7Bb%7D%7D%0AAccept/)
  assert.match(html, /<button type="button" class="mdbook-http-run-btn">Run<\/button>/)
  assert.ok(!/data-request="[^"]*[{}<>]/.test(html), 'no raw braces or angle brackets in the attribute')
  // A plain http fence on the same site is left alone.
  const md = new MarkdownIt()
  applyMarkdown(md, { extraPlugins: markdownHooks([{ name: 'http-run', plugin: httpRun, options: {} }]) })
  assert.ok(!md.render('```http\nGET /x\n```\n').includes('mdbook-http-run'))
})

test('parseRequest: request line, headers, body', () => {
  assert.deepEqual(parseRequest('\npost /a?b=1 HTTP/1.1\nContent-Type: application/json\nX-A:  1 \n\n{"a":1}\n'), {
    method: 'POST',
    url: '/a?b=1',
    headers: { 'Content-Type': 'application/json', 'X-A': '1' },
    body: '{"a":1}'
  })
  assert.equal(parseRequest('just words here and more'), null)
  assert.equal(parseRequest('GET /x').body, null)
})

test('allowedOrigins keeps http(s) origins only', () => {
  assert.deepEqual(allowedOrigins({ proxy: ['https://a.test/path', 'ftp://b.test', 'x', 'http://c.test:81'] }), [
    'https://a.test',
    'http://c.test:81'
  ])
  assert.deepEqual(allowedOrigins({}), [])
})

// ---------------------------------------------------------------- server ---

let upstream, upstreamOrigin, site, siteUrl, gated, gatedUrl
const seen = []
const listen = (server) => new Promise((r) => server.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${server.address().port}`)))

before(async () => {
  upstream = http.createServer((req, res) => {
    seen.push({ url: req.url, headers: req.headers })
    if (req.url === '/redirect') return res.writeHead(302, { Location: 'http://other.test/' }).end()
    if (req.url === '/big') return res.end(Buffer.alloc(1024 * 1024 + 500, 'a'))
    res.writeHead(200, { 'Content-Type': 'application/json', 'Set-Cookie': 'up=1' })
    res.end(JSON.stringify({ ok: true, method: req.method }))
  })
  upstreamOrigin = await listen(upstream)
  const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'mdbook-plugins-'))
  fs.writeFileSync(path.join(dist, 'index.html'), '<h1>home</h1>')
  const loaded = await loadPlugins(resolvePlugins({ 'http-run': { proxy: [upstreamOrigin] } }))
  const plugins = await serveHandlers(loaded)
  site = http.createServer(createHandler({ dist, quiet: true, plugins }))
  siteUrl = await listen(site)
  gated = http.createServer(
    createHandler({
      dist,
      quiet: true,
      plugins,
      auth: { access: ['viewer'], trustProxy: { userHeader: 'x-user', rolesHeader: 'x-roles' } },
      acl: { default: ['viewer'], rules: [], pages: {}, assets: [] }
    })
  )
  gatedUrl = await listen(gated)
})
after(() => {
  upstream.close()
  site.close()
  gated.close()
})

const ask = (base, body, headers = {}) =>
  fetch(`${base}/_plugin/http-run/proxy`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: base, ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body)
  })

test('serve: no proxy origins named means no route at all', async () => {
  const none = await serveHandlers(await loadPlugins(resolvePlugins({ 'http-run': true })))
  assert.deepEqual(none, {})
})

test('proxy: forwards to an allowed origin, without the reader\'s cookie or the upstream\'s', async () => {
  seen.length = 0
  const res = await ask(siteUrl, { method: 'GET', url: `${upstreamOrigin}/a`, headers: { Accept: 'application/json', Cookie: 'x=1' } }, { Cookie: 'mdbook-session=abc', Authorization: 'Bearer reader' })
  assert.equal(res.status, 200)
  const data = await res.json()
  assert.equal(data.status, 200)
  assert.equal(JSON.parse(data.body).ok, true)
  assert.ok(!('set-cookie' in data.headers))
  assert.equal(seen[0].headers.cookie, undefined)
  assert.equal(seen[0].headers.authorization, undefined)
  assert.equal(seen[0].headers.accept, 'application/json')
})

test('proxy: refuses an origin that is not listed, including a look-alike host', async () => {
  seen.length = 0
  for (const url of ['https://example.org/', `${upstreamOrigin}.evil.test/`, `${upstreamOrigin}@evil.test/`, 'file:///etc/passwd']) {
    const res = await ask(siteUrl, { method: 'GET', url })
    // 403 for a real URL on another origin; 400 where the look-alike does not parse at all.
    assert.ok([400, 403].includes(res.status), `${url} -> ${res.status}`)
    assert.equal(seen.length, 0, 'nothing may reach the upstream')
  }
  assert.equal((await ask(siteUrl, { method: 'GET', url: 'https://example.org/' })).status, 403)
  assert.equal((await ask(siteUrl, { method: 'GET', url: 'not a url' })).status, 400)
  assert.equal((await ask(siteUrl, { method: 'TRACE', url: `${upstreamOrigin}/a` })).status, 400)
  assert.equal((await ask(siteUrl, '{not json')).status, 400)
})

test('proxy: reports a redirect instead of following it, and caps the response', async () => {
  const r = await (await ask(siteUrl, { method: 'GET', url: `${upstreamOrigin}/redirect` })).json()
  assert.equal(r.status, 302)
  assert.equal(r.headers.location, 'http://other.test/')
  const big = await (await ask(siteUrl, { method: 'GET', url: `${upstreamOrigin}/big` })).json()
  assert.equal(big.truncated, true)
  assert.equal(big.body.length, 1024 * 1024)
})

test('server: a POST from another site, or with no Origin, is refused', async () => {
  const body = { method: 'GET', url: `${upstreamOrigin}/a` }
  assert.equal((await ask(siteUrl, body, { Origin: 'https://evil.test' })).status, 403)
  const noOrigin = await fetch(`${siteUrl}/_plugin/http-run/proxy`, { method: 'POST', body: JSON.stringify(body) })
  assert.equal(noOrigin.status, 403)
})

test('server: an oversized body is refused; unknown plugin routes are 404; other POSTs stay 405', async () => {
  assert.equal((await ask(siteUrl, 'x'.repeat(1024 * 1024 + 10))).status, 413)
  assert.equal((await fetch(`${siteUrl}/_plugin/nope/x`)).status, 404)
  assert.equal((await fetch(`${siteUrl}/_plugin/constructor/x`)).status, 404)
  assert.equal((await fetch(`${siteUrl}/_plugin/http-run/other`)).status, 404)
  assert.equal((await fetch(`${siteUrl}/`, { method: 'POST' })).status, 405)
})

test('server: on a gated site a plugin route needs the site\'s default access', async () => {
  const body = { method: 'GET', url: `${upstreamOrigin}/a` }
  assert.equal((await ask(gatedUrl, body)).status, 401)
  assert.equal((await ask(gatedUrl, body, { 'x-user': 'ann', 'x-roles': 'other' })).status, 403)
  assert.equal((await ask(gatedUrl, body, { 'x-user': 'ann', 'x-roles': 'viewer' })).status, 200)
})

test('proxy: forwards only GET and HEAD unless the site widens it', async () => {
  seen.length = 0
  const post = await ask(siteUrl, { method: 'POST', url: `${upstreamOrigin}/a`, body: '{}' })
  assert.equal(post.status, 403)
  assert.match((await post.json()).error, /forwards only GET, HEAD/)
  assert.equal(seen.length, 0)
  const wide = await serveHandlers(
    await loadPlugins(resolvePlugins({ 'http-run': { proxy: [upstreamOrigin], proxyMethods: ['get', 'post', 'bogus'] } }))
  )
  const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'mdbook-plugins-'))
  const server = http.createServer(createHandler({ dist, quiet: true, plugins: wide }))
  const url = await listen(server)
  try {
    const r = await (await ask(url, { method: 'POST', url: `${upstreamOrigin}/a`, body: '{}' })).json()
    assert.equal(JSON.parse(r.body).method, 'POST')
  } finally {
    server.close()
  }
})

test('server: behind a reverse proxy the forwarded host is the site\'s host', async () => {
  const body = { method: 'GET', url: `${upstreamOrigin}/a` }
  const ok = await ask(siteUrl, body, { Origin: 'https://docs.example.org', 'X-Forwarded-Host': 'docs.example.org', 'X-Forwarded-Proto': 'https' })
  assert.equal(ok.status, 200)
  const bad = await ask(siteUrl, body, { Origin: siteUrl, 'X-Forwarded-Host': 'docs.example.org' })
  assert.equal(bad.status, 403, 'the internal address is not the site once a public host is forwarded')
})

// ------------------------------------------------------- titled requests ---

const mdWith = (options = {}) => {
  const md = new MarkdownIt({ html: true })
  applyMarkdown(md, { extraPlugins: markdownHooks([{ name: 'http-run', plugin: httpRun, options }]) })
  return md
}

test('parseInfo: title in either quote style, and the open/collapsed words', () => {
  assert.deepEqual(parseInfo('http run'), { title: null, open: null })
  assert.deepEqual(parseInfo('http run title="Create a patient"'), { title: 'Create a patient', open: null })
  assert.deepEqual(parseInfo("http run open title='An open one'"), { title: 'An open one', open: true })
  assert.deepEqual(parseInfo('http run title="x" collapsed'), { title: 'x', open: false })
  // The words inside a title are not flags.
  assert.deepEqual(parseInfo('http run title="keep it open"'), { title: 'keep it open', open: null })
})

test('titleId: readable, accent-free, unique on a page', () => {
  const used = new Set()
  assert.equal(titleId('Loo patsient — Ülle', used), 'http-loo-patsient-ulle')
  assert.equal(titleId('Loo patsient — Ülle', used), 'http-loo-patsient-ulle-2')
  assert.equal(titleId('???', used), 'http-request')
})

test('a titled request is a collapsed row with a heading, method and path', () => {
  const html = mdWith().render('## Patients\n\n```http run title="Search <b>{{x}}</b>"\nGET https://api.test/fhir/Patient?name=Tamm\n```\n')
  assert.match(html, /<details class="mdbook-http-run is-titled" data-request="GET%20https[^"]*">/)
  assert.ok(!/<details[^>]* open/.test(html))
  assert.match(html, /<summary v-pre><h3 id="http-search-b-x-b" tabindex="-1" class="mdbook-http-run-title">/)
  assert.match(html, /<span class="mdbook-http-run-method is-get ignore-header">GET<\/span>/)
  assert.match(html, /<span class="mdbook-http-run-name">Search &lt;b&gt;\{\{x\}\}&lt;\/b&gt;<\/span>/)
  assert.match(html, /<code class="mdbook-http-run-target ignore-header">\/fhir\/Patient\?name=Tamm<\/code>/)
  assert.match(html, /mdbook-http-run-btn/)
})

test('heading level follows the section, capped at h3; ids do not repeat', () => {
  const block = '```http run title="Same"\nGET /a\n```\n'
  const html = mdWith().render(`${block}\n# Top\n\n${block}\n### Deep\n\n${block}`)
  assert.deepEqual([...html.matchAll(/<(h\d) id="(http-[^"]+)"/g)].map((m) => [m[1], m[2]]), [
    ['h2', 'http-same'],
    ['h2', 'http-same-2'],
    ['h3', 'http-same-3']
  ])
  // A second page starts its ids afresh.
  assert.match(mdWith().render(block), /id="http-same"/)
})

test('open state: option sets the default, a word on the block overrides it', () => {
  const a = '```http run title="A"\nGET /a\n```\n'
  const open = '```http run title="B" open\nGET /b\n```\n'
  const shut = '```http run title="C" collapsed\nGET /c\n```\n'
  const isOpen = (html) => /<details[^>]* open>/.test(html)
  assert.equal(isOpen(mdWith().render(a)), false)
  assert.equal(isOpen(mdWith().render(open)), true)
  assert.equal(isOpen(mdWith({ collapsed: false }).render(a)), true)
  assert.equal(isOpen(mdWith({ collapsed: false }).render(shut)), false)
})

test('an untitled request is unchanged: no row, no heading', () => {
  const html = mdWith().render('```http run\nGET /a\n```\n')
  assert.match(html, /^<div class="mdbook-http-run" data-request=/)
  assert.ok(!/<details|<h\d/.test(html))
})

// -------------------------------------------------------------------- quiz ---

const QUIZ = [
  '? Which method is *idempotent*?',
  '- POST',
  '+ PUT',
  '  > Repeating it leaves the same state.',
  '- PATCH',
  '',
  '? Which are safe',
  '  methods?',
  '> Safe means read-only.',
  '+ GET',
  '+ HEAD',
  '- DELETE'
].join('\n')

function renderQuiz(options = {}, src = '```quiz title="HTTP"\n' + QUIZ + '\n```\n') {
  const md = new MarkdownIt({ html: true })
  applyMarkdown(md, { extraPlugins: markdownHooks([{ name: 'quiz', plugin: quizPlugin, options }]) })
  return md.render(src)
}
const quizData = (html) => JSON.parse(decodeURIComponent(/data-quiz="([^"]*)"/.exec(html)[1]))

test('parseQuiz: questions, answers, feedback, explanation, continuation lines', () => {
  const { questions } = parseQuiz(QUIZ)
  assert.equal(questions.length, 2)
  assert.equal(questions[0].text, 'Which method is *idempotent*?')
  assert.deepEqual(questions[0].options.map((o) => [o.text, o.correct]), [['POST', false], ['PUT', true], ['PATCH', false]])
  assert.equal(questions[0].options[1].feedback, 'Repeating it leaves the same state.')
  assert.equal(questions[0].multiple, false)
  assert.equal(questions[1].text, 'Which are safe methods?')
  assert.equal(questions[1].explain, 'Safe means read-only.')
  assert.equal(questions[1].multiple, true)
})

test('parseQuiz: answer text may hold ">" and "-"; only a leading mark counts', () => {
  const { questions } = parseQuiz('? Pick\n+ x > 5 - 2\n- List<String>')
  assert.deepEqual(questions[0].options.map((o) => o.text), ['x > 5 - 2', 'List<String>'])
  assert.equal(questions[0].options[0].feedback, '')
})

test('parseQuiz: a quiz that cannot be checked fails, naming the question', () => {
  assert.throws(() => parseQuiz(''), /no question found/)
  assert.throws(() => parseQuiz('- a\n+ b'), /before the first question/)
  assert.throws(() => parseQuiz('? Q\n+ only'), /question 1 needs at least two answers/)
  assert.throws(() => parseQuiz('? Q1\n+ a\n- b\n? Q2\n- a\n- b'), /question 2 has no right answer/)
})

test('isRight: exactly the right answers, no more and no fewer', () => {
  const [single, multi] = keyOf(parseQuiz(QUIZ))
  assert.deepEqual(single, [0, 1, 0])
  assert.equal(isRight(single, [1]), true)
  assert.equal(isRight(single, [0]), false)
  assert.equal(isRight(multi, [0, 1]), true)
  assert.equal(isRight(multi, [0]), false)
  assert.equal(isRight(multi, [0, 1, 2]), false)
})

test('toQuestionnaire: weighted answer options and a calculated score', () => {
  const q = toQuestionnaire(parseQuiz(QUIZ), { id: 'quiz-1', title: 'HTTP' })
  assert.equal(q.resourceType, 'Questionnaire')
  assert.equal(q.title, 'HTTP')
  assert.equal(q.item.length, 3)
  assert.equal(q.item[0].type, 'coding')
  assert.equal(q.item[0].repeats, undefined)
  assert.equal(q.item[1].repeats, true)
  assert.deepEqual(q.item[0].answerOption[1], {
    extension: [{ url: 'http://hl7.org/fhir/StructureDefinition/itemWeight', valueDecimal: 1 }],
    valueCoding: { code: 'b', display: 'PUT' }
  })
  // FHIR strings are plain text: inline Markdown marks are dropped.
  assert.equal(q.item[0].text, 'Which method is idempotent?')
  const marked = toQuestionnaire(parseQuiz('? See [the **spec**](https://x.test)\n+ `PUT` a_b\n- no'))
  assert.equal(marked.item[0].text, 'See the spec')
  assert.equal(marked.item[0].answerOption[0].valueCoding.display, 'PUT a_b')
  assert.equal(q.item[0].answerOption[0].extension[0].valueDecimal, 0)
  assert.equal(q.item[2].readOnly, true)
  assert.match(q.item[2].extension[0].valueExpression.expression, /linkId in \('q1' \| 'q2'\)\)\.answer\.value\.weight\(\)\.sum\(\)/)
})

test('off: a quiz fence is an ordinary code block', () => {
  const md = new MarkdownIt({ html: true })
  applyMarkdown(md, { extraPlugins: markdownHooks([]) })
  const html = md.render('```quiz\n' + QUIZ + '\n```\n')
  assert.ok(!html.includes('mdbook-quiz'))
  assert.match(html, /<pre><code class="language-quiz">/)
})

test('on: the quiz is a real form — radios for one answer, checkboxes for several', () => {
  const html = renderQuiz()
  assert.match(html, /<form class="mdbook-quiz" v-pre data-quiz="/)
  assert.match(html, /<p class="mdbook-quiz-title">HTTP<\/p>/)
  assert.equal((html.match(/type="radio" name="quiz-1-q1"/g) || []).length, 3)
  assert.equal((html.match(/type="checkbox" name="quiz-1-q2"/g) || []).length, 3)
  assert.match(html, /<legend><span class="mdbook-quiz-no">1\.<\/span> Which method is <em>idempotent<\/em>\?<\/legend>/)
  assert.match(html, /<p class="mdbook-quiz-feedback" hidden>Repeating it/)
  assert.match(html, /<p class="mdbook-quiz-explain" hidden>Safe means read-only\.<\/p>/)
  assert.match(html, /<button type="button" class="mdbook-quiz-check">Check<\/button>/)
  const data = quizData(html)
  assert.deepEqual(data.key, [[0, 1, 0], [1, 1, 0]])
  assert.equal(data.reveal, undefined)
  assert.equal(data.questionnaire, undefined)
})

test('quiz: text is escaped, and two quizzes on a page do not share input names', () => {
  const html = renderQuiz({}, '```quiz title="<b>&"\n? Is {{ x }} when a < b safe?\n+ yes\n- no\n```\n\n```quiz\n? Q\n+ a\n- b\n```\n')
  // Inside v-pre, so braces are text; a bare < is escaped as in any prose.
  assert.match(html, /when a &lt; b safe\?/)
  assert.match(html, /<p class="mdbook-quiz-title">&lt;b&gt;&amp;<\/p>/)
  assert.match(html, /name="quiz-1-q1"/)
  assert.match(html, /name="quiz-2-q1"/)
  assert.ok(!/data-quiz="[^"]*[{}<>]/.test(html), 'no raw braces or angle brackets in the attribute')
})

test('quiz options: labels, reveal, and the Questionnaire only when asked for', () => {
  assert.equal(labelsOf({ labels: { check: 'Kontrolli', retry: '  ' } }).check, 'Kontrolli')
  assert.equal(labelsOf({ labels: { retry: '  ' } }).retry, 'Try again')
  const html = renderQuiz({ reveal: true, questionnaire: true, labels: { check: 'Kontrolli', result: '{right}/{total}' } })
  assert.match(html, /class="mdbook-quiz-check">Kontrolli</)
  const data = quizData(html)
  assert.equal(data.reveal, true)
  assert.equal(data.result, '{right}/{total}')
  assert.equal(data.questionnaire.resourceType, 'Questionnaire')
  assert.equal(data.questionnaire.id, 'quiz-http')
  assert.equal(quizData(renderQuiz({ questionnaire: true }, '```quiz\n? Q\n+ a\n- b\n```\n')).questionnaire.id, 'quiz-1')
})

test('http-run and quiz on together: each fence goes to its own plugin', () => {
  const md = new MarkdownIt({ html: true })
  const both = [
    { name: 'http-run', plugin: httpRun, options: {} },
    { name: 'quiz', plugin: quizPlugin, options: {} }
  ]
  applyMarkdown(md, { extraPlugins: markdownHooks(both) })
  const html = md.render('```http run\nGET https://api.test/x\n```\n\n```quiz\n? Q\n+ a\n- b\n```\n\n```js\nlet a\n```\n')
  assert.equal((html.match(/class="mdbook-http-run"/g) || []).length, 1)
  assert.equal((html.match(/<form class="mdbook-quiz"/g) || []).length, 1)
  assert.match(html, /language-js/)
})
