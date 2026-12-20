import { test } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { createMarkdownRenderer } from 'vitepress'
import { createMdbookConfig } from '../src/vitepress.mjs'

// VitePress's own renderer, set up as a site build sets it up: it loads
// markdown-it-attrs once more, ahead of mdbook's rules.
const config = createMdbookConfig({ title: 'S', langs: ['en'], defaultLang: 'en' })
const md = await createMarkdownRenderer('.', config.markdown, '/')
const dom = (src) => new JSDOM(md.render(src, { relativePath: 'a.md' })).window.document

const PLACES = {
  heading: ['h1', (a) => `# Head {${a}}\n`],
  paragraph: ['p', (a) => `text {${a}}\n`],
  image: ['img', (a) => `![pic](https://example.com/x.png){${a}}\n`],
  link: ['a', (a) => `[link](https://example.com){${a}}\n`],
  // mdbook writes inline code itself, with its class and nothing else, so no name
  // gets through here even without the list. The class shows that the block is read.
  'inline code': ['code', (a) => `\`code\`{${a}}\n`],
  emphasis: ['em', (a) => `*word*{${a}}\n`],
  list: ['ul', (a) => `- one\n- two\n{${a}}\n`],
  'numbered list': ['ol', (a) => `1. one\n2. two\n{${a}}\n`],
  'list item': ['li', (a) => `- one {${a}}\n- two\n`],
  cell: ['td', (a) => `| a | b |\n|---|---|\n| one {${a}} | two |\n`],
  table: ['table', (a) => `| a | b |\n|---|---|\n| 1 | 2 |\n\n{${a}}\n`],
  'multimd table': ['table', (a) => `| a | b |\n|---|---|\n| 1 ||\n{.x ${a}}\n`],
  // markdown-it-attrs takes one block after a table; the next one is left to `tableAttrs`.
  'second block after a table': ['table', (a) => `| a | b |\n|---|---|\n| 1 | 2 |\n\n{.x}\n\n{${a}}\n`]
}

const REFUSED = {
  onclick: 'alert(1)',
  onerror: 'alert(1)',
  ONCLICK: 'alert(1)',
  style: 'position:fixed',
  srcdoc: 'x',
  formaction: 'javascript:alert(1)',
  ':title': '1+1',
  '@click': 'alert(1)',
  'v-html': 'x',
  'v-bind:title': '1+1'
}

for (const [place, [selector, write]] of Object.entries(PLACES)) {
  test(`attributes: ${place} takes the allowed names only`, () => {
    for (const [name, value] of Object.entries(REFUSED)) {
      const doc = dom(write(`.keep ${name}=${value}`))
      const el = doc.querySelector(selector)
      assert.ok(el, `${name}: the element is there`)
      assert.ok(el.classList.contains('keep'), `${name}: the class beside it applies`)
      for (const e of doc.querySelectorAll('body *'))
        assert.notEqual(e.getAttribute(name.toLowerCase()), value, `${name} is dropped from <${e.localName}>`)
    }
  })
}

test('attributes: a block cannot replace an address, and a javascript: link is no link', () => {
  for (const src of [
    '[link](https://example.com){href=javascript:alert(1)}\n',
    '![pic](https://example.com/x.png){src=javascript:alert(1)}\n',
    '[link](javascript:alert(1))\n',
    '![pic](javascript:alert(1))\n'
  ]) {
    for (const e of dom(src).querySelectorAll('[href], [src]'))
      assert.doesNotMatch(e.getAttribute('href') || e.getAttribute('src'), /javascript:/i, src)
  }
})

test('attributes: the names the docs use still apply', () => {
  const img = dom('![pic](https://example.com/x.png){width=800 height=20 align=right title="A pic" .wide #one}\n').querySelector('img')
  const got = Object.fromEntries(['width', 'height', 'align', 'title', 'class', 'id'].map((n) => [n, img.getAttribute(n)]))
  assert.deepEqual(got, { width: '800', height: '20', align: 'right', title: 'A pic', class: 'wide', id: 'one' })
  assert.equal(dom('# Head {#mine .big}\n').querySelector('h1').id, 'mine')
  assert.equal(dom('| A | B |\n|---|---|\n| one {colspan=2} | gone |\n').querySelector('td').getAttribute('colspan'), '2')
})

test('attributes: what markdown itself sets stays', () => {
  assert.match(dom('| A |\n|--:|\n| 1 |\n').querySelector('td').getAttribute('style'), /text-align:\s*right/)
  assert.equal(dom('3. three\n').querySelector('ol').getAttribute('start'), '3')
  assert.equal(dom('- [x] done\n').querySelector('input').getAttribute('type'), 'checkbox')
})
