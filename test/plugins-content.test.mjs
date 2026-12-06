// The math and wikilinks plugins: both are pure text -> text, so they are
// tested without a build. Their place in a real build is covered by the
// example sites.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import MarkdownIt from 'markdown-it'
import { applyMarkdown } from '../src/markdown/index.mjs'
import { markdownHooks } from '../src/plugins.mjs'
import math from '../plugins/math/index.mjs'
import wikilinks, { makeResolver, rewrite, anchorOf } from '../plugins/wikilinks/index.mjs'

// -------------------------------------------------------------------- math ---

function renderMath(src, options = {}, on = true) {
  const md = new MarkdownIt({ html: true })
  const warnings = []
  const hooks = on ? [(m) => math.markdown(m, { options, warn: (w) => warnings.push(w) })] : markdownHooks([])
  applyMarkdown(md, { extraPlugins: hooks })
  return { html: md.render(src), warnings }
}
const formulas = (html) => [...html.matchAll(/annotation encoding="application\/x-tex">([^<]*)</g)].map((m) => m[1])

test('math off: dollars are text', () => {
  const { html } = renderMath('The area is $\\pi r^2$.', {}, false)
  assert.ok(!html.includes('mdbook-math'))
  assert.match(html, /\$\\pi r\^2\$/)
})

test('math: inline and display formulas are typeset at build time, inside v-pre', () => {
  const { html, warnings } = renderMath('Area $\\pi r^2$.\n\n$$\n\\int_0^1 x^2 \\, dx\n$$\n\n$$ E = mc^2 $$\n')
  assert.deepEqual(formulas(html), ['\\pi r^2', '\\int_0^1 x^2 \\, dx', 'E = mc^2'])
  assert.match(html, /<span class="mdbook-math" v-pre><span class="katex">/)
  assert.equal((html.match(/<div class="mdbook-math is-display" v-pre>/g) || []).length, 2)
  assert.match(html, /<math /, 'MathML is included for screen readers')
  assert.deepEqual(warnings, [])
})

test('math: prices, escaped dollars and code are not formulas', () => {
  const { html } = renderMath('From $5 to $10, or \\$3 and \\$4. Code `$x$` and $ y $.\n\n```\n$$\na\n$$\n```\n')
  assert.deepEqual(formulas(html), [])
  assert.match(html, /From \$5 to \$10, or \$3 and \$4/)
})

test('math: staging escapes are undone inside a formula', () => {
  // hardenMarkdown turns `{{2}}` and `<y` in prose into entities before markdown runs.
  const { html } = renderMath('$x^&#123;&#123;2&#125;&#125;$ and $x&lt;y_1$')
  assert.deepEqual(formulas(html), ['x^{{2}}', 'x&lt;y_1'])
})

test('math: a formula in a table cell, with emphasis marks, survives', () => {
  const { html } = renderMath('| a | b |\n|---|---|\n| $x_1 + y_1$ | $a*b*c$ |\n')
  assert.deepEqual(formulas(html), ['x_1 + y_1', 'a*b*c'])
  assert.ok(!html.includes('<em>'))
})

test('math: a broken formula is shown in red and reported once', () => {
  const { html, warnings } = renderMath('$\\frac{1$ and again $\\frac{1$')
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /^math: a formula did not resolve — /)
  assert.match(html, /katex-error/)
})

test('math: site macros', () => {
  const { html, warnings } = renderMath('$\\RR$', { macros: { '\\RR': '\\mathbb{R}' } })
  assert.deepEqual(warnings, [])
  assert.match(html, /mathbb/)
})

// --------------------------------------------------------------- wikilinks ---

const PAGES = [
  { dest: 'index.md', link: '/', names: ['Home'], lang: null, mount: null },
  { dest: 'notes/methods.md', link: '/notes/methods', names: ['HTTP methods', 'methods'], lang: null, mount: null },
  { dest: 'notes/status-codes.md', link: '/notes/status-codes', names: ['Status codes', 'status-codes'], lang: null, mount: null },
  { dest: 'a/setup.md', link: '/a/setup', names: ['Setup', 'setup'], lang: null, mount: null },
  { dest: 'b/setup.md', link: '/b/setup', names: ['Setup', 'setup'], lang: null, mount: null },
  { dest: 'et/b/setup.md', link: '/et/b/setup', names: ['Seadistus', 'setup'], lang: 'et', mount: null }
]
const resolve = makeResolver(PAGES)
const from = (dest, lang = null) => ({ dest, lang, mount: null })
const wiki = (text, page = from('index.md')) => {
  const missing = []
  return { text: rewrite(text, page, resolve, (n) => missing.push(n)), missing }
}

test('wikilinks: by file name or title, whatever the case and separators', () => {
  assert.equal(wiki('[[methods]]').text, '[methods](/notes/methods)')
  assert.equal(wiki('[[HTTP Methods]]').text, '[HTTP Methods](/notes/methods)')
  assert.equal(wiki('[[status_codes]]').text, '[status_codes](/notes/status-codes)')
  assert.equal(wiki('[[Status codes.md]]').text, '[Status codes.md](/notes/status-codes)')
})

test('wikilinks: label, heading, and a heading on the same page', () => {
  assert.equal(wiki('[[methods|the methods]]').text, '[the methods](/notes/methods)')
  assert.equal(wiki('[[Status codes#Client errors]]').text, '[Status codes › Client errors](/notes/status-codes#client-errors)')
  assert.equal(wiki('[[Status codes#Client errors|4xx]]').text, '[4xx](/notes/status-codes#client-errors)')
  assert.equal(wiki('[[#Top part]]').text, '[Top part](#top-part)')
  assert.equal(wiki('| [[methods\\|m]] |').text, '| [m](/notes/methods) |')
  assert.equal(anchorOf('Õiged vastused & muu'), 'oiged-vastused-muu')
  // The same ids the site gives its headings.
  assert.deepEqual(['A/B testing', 'Node.js & more', '1. Intro', 'What is `GET`?'].map(anchorOf), ['a-b-testing', 'node-js-more', '_1-intro', 'what-is-get'])
})

test('wikilinks: the label is what was written, never the target title', () => {
  // `methods` finds the page titled "HTTP methods", but that title is not printed.
  assert.ok(!wiki('[[methods]]').text.includes('HTTP'))
})

test('wikilinks: among pages of one name, a folder narrows it, else same language and nearest folder win', () => {
  assert.equal(wiki('[[a/setup]]').text, '[setup](/a/setup)')
  assert.equal(wiki('[[setup]]', from('b/other.md')).text, '[setup](/b/setup)')
  assert.equal(wiki('[[setup]]', from('et/b/other.md', 'et')).text, '[setup](/et/b/setup)')
  assert.equal(wiki('[[c/setup]]').missing[0], 'c/setup')
})

test('wikilinks: an unknown name stays as written and is reported; embeds and code are left alone', () => {
  const r = wiki('[[Nowhere]] ![[image.png]] `[[methods]]`\n\n```\n[[methods]]\n```\n')
  assert.deepEqual(r.missing, ['Nowhere'])
  assert.equal(r.text, '[[Nowhere]] ![[image.png]] `[[methods]]`\n\n```\n[[methods]]\n```\n')
})

test('wikilinks: the content hook builds its resolver once and reports through ctx.warn', () => {
  const warnings = []
  const ctx = { page: from('index.md'), pages: PAGES, shared: {}, warn: (m) => warnings.push(m) }
  assert.equal(wikilinks.content('[[methods]] [[x]]', ctx), '[methods](/notes/methods) [[x]]')
  assert.deepEqual(warnings, ['[[x]] did not resolve to a page'])
  assert.equal(typeof ctx.shared.resolve, 'function')
})

// ------------------------------------------------- the content hook, staged ---

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { stageContent, loadConfig } from '../src/build.mjs'
import { ingestGitbook } from '../src/ingest/gitbook.mjs'
import { loadPlugins } from '../src/plugins.mjs'

test('staging: a wikilink becomes a link the link index counts; frontmatter is not touched', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdbook-wiki-'))
  const files = {
    '.mdbook/config.yml': 'site:\n  title: T\nlinks: true\nplugins:\n  wikilinks: true\n',
    'README.md': '---\ndescription: "see [[guide]]"\n---\n# Home\n\n[[Guide]] and [[Nowhere]]\n',
    'guide.md': '# Guide\n\nText.\n'
  }
  for (const [rel, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
    fs.writeFileSync(path.join(dir, rel), content)
  }
  const cfg = loadConfig(dir)
  const staging = stageContent(cfg, ingestGitbook(cfg), {}, await loadPlugins(cfg.plugins))
  const staged = (rel) => fs.readFileSync(path.join(staging, rel), 'utf8')
  assert.match(staged('index.md'), /\[Guide\]\(\/guide\) and \[\[Nowhere\]\]/)
  assert.match(staged('index.md'), /description: "see \[\[guide\]\]"/)
  assert.match(staged('guide.md'), /^backlinks: \[\{"text":"Home","link":"\/"\}\]$/m)
})

test('staging: with no content plugin the pages are staged exactly as before', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdbook-wiki-'))
  fs.mkdirSync(path.join(dir, '.mdbook'))
  fs.writeFileSync(path.join(dir, '.mdbook/config.yml'), 'site:\n  title: T\n')
  fs.writeFileSync(path.join(dir, 'README.md'), '# Home\n\n[[Guide]]\n')
  const cfg = loadConfig(dir)
  const staging = stageContent(cfg, ingestGitbook(cfg))
  assert.match(fs.readFileSync(path.join(staging, 'index.md'), 'utf8'), /\[\[Guide\]\]/)
})
