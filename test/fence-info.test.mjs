import { test } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { createMarkdownRenderer } from 'vitepress'
import { compileTemplate } from 'vue/compiler-sfc'
import { plainInfo } from '../src/markdown/code-citation.mjs'
import { createMdbookConfig } from '../src/vitepress.mjs'

// The words behind the opening marks of a fence are text. They reach the page as the
// language of the block, as a class, and as the name of a tab.
const config = createMdbookConfig({ title: 'S', langs: ['en'], defaultLang: 'en' })
const site = await createMarkdownRenderer('.', config.markdown, '/')
const bodyOf = (html) => new JSDOM(html).window.document.body
const ODD = ['<b>', 'js<b>x</b>', 'x"=/title="y', "x'=/title='y", '&lt;b>', 'js:<b>', 'js{1}<b>', 'js[a]b"=/title="y', 'x`y']

for (const info of ODD)
  test(`fence info: ${info} stays text`, () => {
    for (const src of [`~~~${info}\na < 1\n~~~`, `::: code-group\n~~~${info}\na < 1\n~~~\n:::`, `- ~~~${info}\n  a < 1\n  ~~~`]) {
      const html = site.render(src)
      const body = bodyOf(html)
      const block = body.querySelector('div[class^="language-"]')
      assert.deepEqual(block.getAttributeNames(), ['class'], html)
      assert.equal(block.querySelector('.lang').children.length, 0, html)
      assert.equal(body.querySelector('b'), null, html)
      assert.equal(body.querySelector('[title="y"], [title="y vp-adaptive-theme"]'), null, html)
      assert.match(block.querySelector('pre').textContent, /a < 1/)
      assert.deepEqual(compileTemplate({ source: html, filename: 'x.vue', id: 'x' }).errors, [])
    }
  })

test('fence info: the title of a tab is text', () => {
  const body = bodyOf(site.render('::: code-group\n```js [<b>a</b> & "b"]\na\n```\n```sh [npm]\nb\n```\n:::'))
  assert.deepEqual([...body.querySelectorAll('label')].map((l) => l.textContent), ['<b>a</b> & "b"', 'npm'])
  assert.equal(body.querySelectorAll('.active').length, 1)
  assert.equal(body.querySelector('label b'), null)
})

test('fence info: braces in the title of a tab do not reach Vue', () => {
  for (const title of ['{{ 1+1 }}', '{{ x.y.z }}', '{ { a } }', '{{{ a }}}', 'a }} {{ b', '&#123;{ c }}']) {
    const html = site.render(`::: code-group\n~~~js [${title}]\na\n~~~\n~~~sh {1} [npm]\nb\n~~~\n:::`)
    const { code, errors } = compileTemplate({ source: html, filename: 'x.vue', id: 'x' })
    assert.deepEqual(errors, [], html)
    const label = bodyOf(html).querySelector('label')
    assert.ok(!label.outerHTML.includes('toDisplayString') && !code.includes('toDisplayString'), code)
    assert.equal(label.textContent, title)
  }
})

test('fence info: languages, lines, numbers and titles work as before', () => {
  for (const info of ['js', 'c++', 'c#', 'objective-c', 'vue-html', 'js{1,3-4}', 'ts:line-numbers {1}', 'ts:line-numbers=2',
    'sh [npm install]', 'js {1} active', 'жс'])
    assert.equal(plainInfo(info), info)
  const body = bodyOf(site.render('```ts:line-numbers=5 {1}\nlet a = 1\n```'))
  assert.equal(body.querySelector('.lang').textContent, 'ts')
  assert.equal(body.querySelector('.line-number').textContent, '5')
  assert.equal(plainInfo(undefined), '')
})

test('fence info: {1,3-4} marks these lines, and nothing else gets through', () => {
  const marked = (info) => {
    const block = bodyOf(site.render(`~~~${info}\na\nb\nc\nd\ne\n~~~`)).querySelector('div[class^="language-"]')
    assert.deepEqual(block.getAttributeNames(), ['class'], info)
    assert.deepEqual(block.querySelector('pre').getAttributeNames().sort(), ['class', 'tabindex', 'v-pre'], info)
    assert.deepEqual(block.querySelector('code').getAttributeNames(), [], info)
    return [...block.querySelectorAll('.line')].flatMap((l, i) => (l.classList.contains('highlighted') ? [i + 1] : []))
  }
  assert.deepEqual(marked('js {1}'), [1])
  assert.deepEqual(marked('js{1,3-4}'), [1, 3, 4])
  assert.deepEqual(marked('ts:line-numbers {2}'), [2])
  assert.deepEqual(marked('js {2} [a.js]'), [2])
  assert.deepEqual(marked('js'), [])
  for (const info of ['js {onclick=x}', 'js {1 onclick=x}', 'js {1=x}', 'js {x}', 'js {1"}', 'js {:a=1}', 'js {-}', 'js {1a}'])
    assert.deepEqual(marked(info), [], info)
})

test('fence info: {1} elsewhere than on a fence is no attribute', () => {
  for (const src of ['# A {1}', 'text {1}', '- a {1}', '`a`{1}'])
    for (const el of bodyOf(site.render(src)).querySelectorAll('*')) assert.equal(el.hasAttribute('1'), false, el.outerHTML)
})

test('fence info: line numbers beyond the limit mark nothing, and the page is built', () => {
  const lines = (info) => bodyOf(site.render(`~~~${info}\na\nb\n~~~`)).querySelectorAll('.highlighted').length
  assert.equal(lines('js {1-10000}'), 2)
  for (const marks of ['1-10001', '1-99999999', '99999999', '99999998-99999999', '1-6000,1-6000', `1${'0'.repeat(400)}`, '1-9999,'.repeat(50) + '1'])
    assert.equal(lines(`js {${marks}}`), 0, marks)
})

test('fence info: marked lines keep the other attributes of the block', () => {
  const [token] = site.parse('~~~js {.wide #a} {1}\na\n~~~', {})
  site.renderer.render([token], site.options, {})
  assert.deepEqual(token.attrs, [['1', ''], ['class', 'wide'], ['id', 'a']])
})

test('fence info: braces in the path above quoted code do not reach Vue', () => {
  for (const file of ['src/a/File{{x}}.java', '{{1+1}}.java', '{{a.b.c}}.java'])
    for (const [info, label] of [[`43:58:${file}`, `${file}:43-58`], [`${file}:3`, `${file}:3`], [file, file]]) {
      const html = site.render(`~~~${info}\na\n~~~`)
      const { code, errors } = compileTemplate({ source: html, filename: 'x.vue', id: 'x' })
      assert.deepEqual(errors, [], html)
      assert.ok(!code.includes('toDisplayString'), code)
      assert.equal(bodyOf(html).querySelector('.mdbook-code-cite-path').textContent, label)
    }
})
