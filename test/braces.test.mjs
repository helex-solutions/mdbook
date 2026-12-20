import { test } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { createMarkdownRenderer } from 'vitepress'
import { compileTemplate } from 'vue/compiler-sfc'
import { hardenMarkdown } from '../src/ingest/sanitize.mjs'
import { createMdbookConfig } from '../src/vitepress.mjs'

// `{{ … }}` in text, beside and around inline code. Every case is rendered as a
// site build renders it, as written and after staging has escaped the prose.
const config = createMdbookConfig({ title: 'S', langs: ['en'], defaultLang: 'en' })
const md = await createMarkdownRenderer('.', config.markdown, '/')
const htmlOf = (src) => [src, hardenMarkdown(src)].map((s) => md.render(s, { relativePath: 'a.md' }))
const bodyOf = (html) => new JSDOM(html).window.document.body

// The errors Vue reports for the page, and whether it found an expression in it.
function vue(html) {
  const { code, errors } = compileTemplate({ source: `<div>${html}</div>`, filename: 'a.vue', id: 'a' })
  return { errors: errors.map((e) => e.message || e), interpolated: code.includes('toDisplayString') }
}
const PLAIN = { errors: [], interpolated: false }

const IFRAME = '<iframe src=//evil.example onload=alert(1)>'
const cell = (s) => `| A | B |\n|---|---|\n| ${s} | z |\n`

const QUOTED = {
  'in text': `see {{ then \`a }} ${IFRAME}\` end`,
  'in a cell': cell(`see {{ x \`a }} ${IFRAME}\` y`),
  'in a later <code>': cell(`{{ \`a }}\` <code>\`${IFRAME}</iframe>\`</code>`),
  'between several backticks': `see {{ \`\`a \` }} ${IFRAME}\`\` end`,
  'over two lines': `see {{ then\n\`a }} ${IFRAME}\` end`,
  'in a heading': `# see {{ \`a }} ${IFRAME}\` end`,
  'in a link': `[see {{ \`a }} ${IFRAME}\`](https://example.com)`,
  'after a second {{': `{{ {{ \`a }} ${IFRAME}\` end`
}

for (const [where, src] of Object.entries(QUOTED))
  test(`braces: HTML quoted as code after a {{ stays code, ${where}`, () => {
    for (const html of htmlOf(src)) {
      const body = bodyOf(html)
      assert.equal(body.querySelector('iframe'), null, html)
      assert.ok([...body.querySelectorAll('code')].some((c) => c.textContent.includes(IFRAME)), html)
      assert.deepEqual(vue(html), PLAIN, html)
    }
  })

test('braces: code between {{ and }} is code, and the braces around it are text', () => {
  for (const html of htmlOf('a {{ `x` }} b')) {
    const body = bodyOf(html)
    assert.equal(body.textContent.trim(), 'a {{ x }} b')
    assert.deepEqual([...body.querySelectorAll('code')].map((c) => c.textContent), ['x'])
    assert.deepEqual(vue(html), PLAIN, html)
  }
})

test('braces: a {{ that is never closed is text', () => {
  for (const src of ['a {{ b', 'a {{ b\n\n`c }}` d', cell('a {{ b')])
    for (const html of htmlOf(src)) {
      assert.match(bodyOf(html).textContent, /a \{\{ b/)
      assert.deepEqual(vue(html), PLAIN, html)
    }
})

test('braces: a pair without a backtick is one piece of code, as written', () => {
  const only = (src) => md.render(src, { relativePath: 'a.md' }).trim()
  assert.equal(only('a {{ name }} b'), '<p>a <code v-pre>{{ name }}</code> b</p>')
  assert.equal(only('a {{csc:x; limit=1}} b'), '<p>a <code v-pre class="owliki-embed">{{csc:x; limit=1}}</code> b</p>')
  assert.equal(only(`{{ ${IFRAME} }} b`), '<p><code v-pre>{{ &lt;iframe src=//evil.example onload=alert(1)&gt; }}</code> b</p>')
  assert.equal(only('`a` {{ b }} `c`'), '<p><code v-pre>a</code> <code v-pre>{{ b }}</code> <code v-pre>c</code></p>')
  assert.equal(only('`{{ a }}`'), '<p><code v-pre>{{ a }}</code></p>')
  assert.match(only('{{csc:x}}'), /^<div class="mdbook-include">/)
  assert.match(only('```\n{{ `a` }}\n```'), /\{\{ `a` \}\}/)
})
