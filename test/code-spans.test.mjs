import { test } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import MarkdownIt from 'markdown-it'
import { createMarkdownRenderer } from 'vitepress'
import { compileTemplate } from 'vue/compiler-sfc'
import { hardenMarkdown } from '../src/ingest/sanitize.mjs'
import { codeSpans } from '../src/markdown/code-spans.mjs'
import { createMdbookConfig } from '../src/vitepress.mjs'

// Inline code after a mark that is never closed. The rules for `~`, `^`, `^[`, `[`
// and `![` look ahead for the closing mark and come back. The code they passed on
// the way is still code.
const config = createMdbookConfig({ title: 'S', langs: ['en'], defaultLang: 'en' })
const site = await createMarkdownRenderer('.', config.markdown, '/')
const plain = new MarkdownIt({ html: true }).use(codeSpans)
const bodyOf = (html) => new JSDOM(html).window.document.body

const FRAME = '<iframe src=x>'
const MARKS = { 'a ~': '~5', 'a ^': '5^', 'a ^[': '^[', 'a [': '[', 'a ![': '![' }
const PLACES = {
  'in text': (s) => s,
  'in a cell': (s) => `| A | B |\n|---|---|\n| ${s} | z |\n`,
  'in a heading': (s) => `# ${s}`,
  'in a list': (s) => `- ${s}`,
  'in a link': (s) => `[see ${s}](https://example.com)`,
  'over two lines': (s) => s.replace('`<', '\n`<')
}

for (const [name, mark] of Object.entries(MARKS))
  for (const [where, place] of Object.entries(PLACES))
    test(`code spans: HTML quoted as code after ${name} stays code, ${where}`, () => {
      const src = place(`about ${mark} \`${FRAME}\` and it\`s`)
      for (const html of [site.render(src), site.render(hardenMarkdown(src)), plain.render(src)]) {
        const body = bodyOf(html)
        assert.equal(body.querySelector('iframe'), null, html)
        // `[see ![ … ](…)` is a picture, and the text of a picture has no code.
        if (!body.querySelector('img'))
          assert.ok([...body.querySelectorAll('code')].some((c) => c.textContent.includes(FRAME)), html)
      }
    })

test('code spans: marks of several lengths are paired with their own', () => {
  const code = (src) => [...bodyOf(site.render(src)).querySelectorAll('code')].map((c) => c.textContent)
  assert.deepEqual(code('[ ``a ` b`` and `c` and it`s'), ['a ` b', 'c'])
  assert.deepEqual(code('~1 `a` ``b`` ```c` d'), ['a', 'b'])
  assert.deepEqual(code('\\`a` b`'), [' b'])
  assert.deepEqual(code('`a'), [])
})

test('code spans: what the marks are for still works', () => {
  const html = (src) => site.render(src).trim()
  assert.equal(html('H~2~O and x^2^'), '<p>H<sub>2</sub>O and x<sup>2</sup></p>')
  assert.match(html('[`a` b](https://example.com)'), /<a href="https:\/\/example.com"[^>]*><code v-pre>a<\/code> b<\/a>/)
  assert.match(html('![a `b`](x.png)'), /alt="a "/)
  assert.match(html('a^[note `b`] c'), /footnote-ref/)
})

test('code spans: very many open marks and backticks take no more than their length', () => {
  const time = (n) => {
    const src = '[~^a` ``b '.repeat(n)
    const t = performance.now()
    plain.render(src)
    return performance.now() - t
  }
  time(500)
  // Ten times the text. A rule that scanned again for each backtick would take a hundred times as long.
  assert.ok(time(20000) < 40 * Math.max(time(2000), 5))
})

// `{{` and the code after it, where a heading becomes the title of the page.
test('braces: a page title and an image text keep the {{', () => {
  const env = {}
  site.render('# Intro {{ `x` }} heading', env)
  assert.equal(env.title, 'Intro {{ x }} heading')
  assert.match(site.render('![a {{ b](x.png)'), /alt="a \{\{ b"/)
})

test('braces: entities typed in a page are kept', () => {
  assert.equal(site.render('a &lt;b> &amp;lt; &#123;&#123; c').trim(), '<p>a &lt;b&gt; &amp;lt; &#123;&#123; c</p>')
})

test('braces: no {{ in text reaches Vue, however it was typed', () => {
  for (const src of ['a \\{{ `b` }} c', 'a {\\{ b', 'a &#123;{ b', 'a {{ b', '[~ {{ `c` }}']) {
    const html = site.render(src)
    const { code, errors } = compileTemplate({ source: `<div>${html}</div>`, filename: 'a.vue', id: 'a' })
    assert.deepEqual(errors, [], html)
    assert.ok(!code.includes('toDisplayString'), html)
    assert.match(bodyOf(html).textContent, /\{\{/)
  }
})

// The rule is a copy of markdown-it's own. Where no mark looks ahead, both must say the
// same, so an update of markdown-it that reads code in another way shows here.
test('code spans: without marks that look ahead the rule is the same as that of markdown-it', () => {
  const stock = new MarkdownIt({ html: true })
  const parts = ['`', '`', '``', '```', 'a', ' ', '  ', '\n', '\\', '*', '&amp;', 'b c']
  let seed = 20261220
  const pick = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n
  let code = 0
  for (let i = 0; i < 20000; i++) {
    const src = Array.from({ length: 2 + pick(14) }, () => parts[pick(parts.length)]).join('')
    const html = stock.render(src)
    assert.equal(plain.render(src), html, JSON.stringify(src))
    if (html.includes('<code>')) code++
  }
  assert.ok(code > 2000, `only ${code} texts had code`)
})
