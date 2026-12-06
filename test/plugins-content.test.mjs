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

// ------------------------------------------------------ aliases and embeds ---

import { embed, makeResolver as resolverOf, sectionOf } from '../plugins/wikilinks/index.mjs'

const NOTES = [
  { dest: 'index.md', link: '/', names: ['Home'], aliases: [] },
  { dest: 'notes/methods.md', link: '/notes/methods', names: ['HTTP methods', 'methods'], aliases: ['verbs', 'Home'] },
  { dest: 'notes/deep/codes.md', link: '/notes/deep/codes', names: ['codes'], aliases: ['statuses'] },
  { dest: 'staff/key.md', link: '/staff/key', names: ['key'], aliases: [] }
]
const BODIES = {
  'notes/methods.md': '# HTTP methods\n\nIntro ![pic](img/a.png), [codes](deep/codes.md#ok), [top](#safe), [out](https://x.example/a).\n\n## Safe\n\nGET. [[statuses]]\n\n```\n## not a heading\n![[codes]]\n```\n\n### Detail\n\nMore.\n\n## Unsafe\n\nPOST.\n',
  'notes/deep/codes.md': '# Codes\n\n200 [m](../methods.md)\n\n![[methods]]\n',
  'staff/key.md': '# Key\n\nThe answers.\n'
}
const embedded = (text, page = NOTES[0], open = () => true) => {
  const warnings = []
  const io = { resolve: resolverOf(NOTES), bodyOf: (d) => BODIES[d] ?? null, mayInclude: open, warn: (m) => warnings.push(m) }
  return { text: embed(text, page, io), warnings }
}

test('wikilinks: an alias finds its page, but a page\'s own name wins and the clash is reported', () => {
  const clashes = []
  const resolve = resolverOf(NOTES, (alias, owner, page) => clashes.push([alias, owner.dest, page.dest]))
  assert.equal(resolve('Verbs', NOTES[0]).dest, 'notes/methods.md')
  assert.equal(resolve('statuses', NOTES[0]).dest, 'notes/deep/codes.md')
  assert.equal(resolve('home', NOTES[2]).dest, 'index.md')
  assert.deepEqual(clashes, [['home', 'notes/methods.md', 'index.md']])
})

test('wikilinks: an embed copies the page under a link to it; headings become bold, addresses are re-pointed', () => {
  const r = embedded('Before\n\n![[methods]]\n\nAfter\n')
  assert.deepEqual(r.warnings, [])
  assert.match(r.text, /^Before\n\n<div class="mdbook-embed">\n\n\[methods\]\(\/notes\/methods\)\n\nIntro /)
  assert.ok(!r.text.includes('# HTTP methods'), 'the embedded page\'s title is the link, not a second H1')
  assert.match(r.text, /!\[pic\]\(\.\/notes\/img\/a\.png\)/)
  assert.match(r.text, /\[codes\]\(\.\/notes\/deep\/codes\.md#ok\)/)
  assert.match(r.text, /\[top\]\(\/notes\/methods#safe\)/)
  assert.match(r.text, /\[out\]\(https:\/\/x\.example\/a\)/)
  assert.match(r.text, /\*\*Safe\*\*\n\nGET\. \[statuses\]\(\/notes\/deep\/codes\)/, 'wikilinks in it resolve as on its own page')
  assert.match(r.text, /```\n## not a heading\n!\[\[codes\]\]\n```/, 'code is left alone')
  assert.match(r.text, /\n\n<\/div>\n\nAfter\n$/)
})

test('wikilinks: one section, by its heading, up to the next of the same level', () => {
  assert.equal(sectionOf(BODIES['notes/methods.md'], 'safe').includes('### Detail'), true)
  assert.equal(sectionOf(BODIES['notes/methods.md'], 'Safe').includes('POST'), false)
  assert.equal(sectionOf(BODIES['notes/methods.md'], 'not a heading'), null)
  const r = embedded('![[methods#Unsafe|careful]]')
  assert.equal(r.text, '<div class="mdbook-embed">\n\n[careful](/notes/methods#unsafe)\n\nPOST.\n\n</div>')
  assert.match(embedded('![[methods#Nope]]').warnings[0], /no heading "Nope"/)
})

test('wikilinks: an embed is followed inside an embed, re-pointed once per level, and never into itself', () => {
  const r = embedded('![[codes]]')
  // codes embeds methods; methods is not embedded again inside itself, and codes' own link is re-pointed from here.
  assert.match(r.text, /200 \[m\]\(\.\/notes\/methods\.md\)/)
  assert.equal((r.text.match(/<div class="mdbook-embed">/g) || []).length, 2)
  const self = embedded('![[methods]]', NOTES[1])
  assert.equal(self.text, '[methods](/notes/methods)')
  assert.match(self.warnings[0], /would contain itself/)
})

test('wikilinks: text of a page open to fewer readers is never copied — the line becomes a link', () => {
  const r = embedded('![[key]]', NOTES[0], (dest) => dest !== 'staff/key.md')
  assert.equal(r.text, '[key](/staff/key)')
  assert.ok(!r.text.includes('answers'))
  assert.match(r.warnings[0], /open to fewer readers/)
  // Nor through a page that may be copied: the check is against the page being built.
  const io = { resolve: resolverOf(NOTES), bodyOf: (d) => (d === 'notes/methods.md' ? '![[key]]\n' : BODIES[d]), mayInclude: (d) => d !== 'staff/key.md', warn: () => {} }
  assert.ok(!embed('![[methods]]', NOTES[0], io).includes('answers'))
})

test('wikilinks: an embed inside a sentence, an unknown page and code are left as written', () => {
  const r = embedded('See ![[methods]] here.\n\n![[Nowhere]]\n\n```\n![[methods]]\n```\n')
  assert.equal(r.text, 'See ![[methods]] here.\n\n![[Nowhere]]\n\n```\n![[methods]]\n```\n')
  assert.deepEqual(r.warnings, ['![[Nowhere]] did not resolve to a page'])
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

test('staging: aliases come from frontmatter; an embed is copied only for the same or a wider audience', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdbook-embed-'))
  const files = {
    '.mdbook/config.yml':
      'site:\n  title: T\nlinks: true\nauth:\n  access: authenticated\n  trustProxy: { userHeader: x-user, rolesHeader: x-roles }\n  rules:\n    - path: staff/**\n      access: [teacher]\nplugins:\n  wikilinks: true\n',
    'README.md': '# Home\n\n[[the guide]]\n\n![[Guide]]\n\n![[Key]]\n',
    'guide.md': '---\naliases: [the guide, manual]\n---\n# Guide\n\nGuide text.\n',
    'staff/key.md': '# Key\n\nSECRET answers.\n',
    'staff/plan.md': '# Plan\n\n![[Key]]\n\n![[Guide]]\n'
  }
  for (const [rel, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
    fs.writeFileSync(path.join(dir, rel), content)
  }
  const cfg = loadConfig(dir)
  const staging = stageContent(cfg, ingestGitbook(cfg), {}, await loadPlugins(cfg.plugins))
  const staged = (rel) => fs.readFileSync(path.join(staging, rel), 'utf8')
  const home = staged('index.md')
  assert.match(home, /\[the guide\]\(\/guide\)/)
  assert.match(home, /<div class="mdbook-embed">\n\n\[Guide\]\(\/guide\)\n\nGuide text\./)
  assert.ok(!home.includes('SECRET'), 'a teachers-only page is not copied onto a page every reader opens')
  assert.match(home, /\[Key\]\(\/staff\/key\)/)
  // Among teachers' pages, and from a wider page into a narrower one, the text is copied.
  assert.match(staged('staff/plan.md'), /SECRET answers\.[\s\S]*Guide text\./)
  // The embed's link counts as a link.
  assert.match(staged('guide.md'), /backlinks: \[.*"link":"\/"/)
})

test('staging: ![[image]] embeds — by name or path, sized, copied into the site, held to access', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdbook-img-'))
  const png = fs.readFileSync(new URL('../docs/assets/mdbook-hl7lt.png', import.meta.url))
  const files = {
    '.mdbook/config.yml':
      'site:\n  title: T\nauth:\n  access: authenticated\n  trustProxy: { userHeader: x-user, rolesHeader: x-roles }\n  rules:\n    - path: staff/**\n      access: [teacher]\nplugins:\n  wikilinks: true\n',
    'README.md': '# Home\n\nInline ![[wave.png|300]] and ![[notes/img/wave.png|A sine wave]].\n\n![[key.png]]\n\n![[missing.png]]\n\n`![[wave.png]]` in code\n\n![[Notes]]\n',
    'notes/notes.md': '# Notes\n\nA picture: ![[wave.png|120x80]]\n',
    'staff/plan.md': '# Plan\n\n![[key.png]]\n'
  }
  for (const [rel, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
    fs.writeFileSync(path.join(dir, rel), content)
  }
  for (const rel of ['notes/img/wave.png', 'other/deep/er/wave.png', 'staff/key.png']) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
    fs.writeFileSync(path.join(dir, rel), png)
  }
  const cfg = loadConfig(dir)
  const logs = []
  const was = console.log
  console.log = (...a) => logs.push(a.join(' '))
  let staging
  try {
    staging = stageContent(cfg, ingestGitbook(cfg), {}, await loadPlugins(cfg.plugins))
  } finally {
    console.log = was
  }
  const staged = (rel) => fs.readFileSync(path.join(staging, rel), 'utf8')
  const home = staged('index.md')
  assert.match(home, /Inline !\[\]\(\.\/notes\/img\/wave\.png\)\{width=300\} and !\[A sine wave\]\(\.\/notes\/img\/wave\.png\)\./, 'the nearer of two copies; a path from the page')
  assert.match(home, /\n\*key\.png\*\n/, 'a teachers-only image is not shown on a page every reader opens')
  assert.match(home, /\n\*missing\.png\*\n/)
  assert.match(home, /`!\[\[wave\.png\]\]` in code/)
  // Inside an embedded page the image is found from that page, then re-pointed for this one.
  assert.match(home, /A picture: !\[\]\(\.\/notes\/img\/wave\.png\)\{width=120 height=80\}/)
  assert.match(staged('notes/notes.md'), /A picture: !\[\]\(\.\/img\/wave\.png\)\{width=120 height=80\}/)
  // Among teachers the image is shown — from its own path, not bundled where every reader may fetch it.
  assert.match(staged('staff/plan.md'), /!\[\]\(\/staff\/key\.png\)/)
  assert.ok(fs.existsSync(path.join(staging, 'public/staff/key.png')))
  assert.ok(!fs.existsSync(path.join(staging, 'staff/key.png')))
  assert.deepEqual(cfg.aclManifest.assets.find((a) => a.prefix === '/staff/key.png')?.access, ['teacher'])
  assert.ok(fs.existsSync(path.join(staging, 'notes/img/wave.png')), 'an image open to the whole site is bundled as before')
  assert.ok(!fs.existsSync(path.join(staging, 'other/deep/er/wave.png')), 'only what a page shows is copied')
  const out = logs.join('\n')
  assert.match(out, /!\[\[key\.png\]\] is under a stricter access rule than this page/)
  assert.match(out, /!\[\[missing\.png\]\] did not resolve to a file/)
})

test('staging: an ordinary image beside a page is copied, unless it is gated more strictly than the page', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdbook-img-'))
  const png = fs.readFileSync(new URL('../docs/assets/mdbook-hl7lt.png', import.meta.url))
  fs.mkdirSync(path.join(dir, '.mdbook'))
  fs.writeFileSync(path.join(dir, '.mdbook/config.yml'), 'site:\n  title: T\nauth:\n  access: authenticated\n  trustProxy: { userHeader: x-user }\n  rules:\n    - path: staff/**\n      access: [teacher]\n')
  fs.mkdirSync(path.join(dir, 'lessons/img'), { recursive: true })
  fs.mkdirSync(path.join(dir, 'staff'))
  fs.writeFileSync(path.join(dir, 'lessons/img/a b.png'), png)
  fs.writeFileSync(path.join(dir, 'staff/key.png'), png)
  fs.writeFileSync(path.join(dir, 'lessons/one.md'), '# One\n\n![wave](img/a%20b.png) <img src="../staff/key.png"> ![out](../../../etc/x.png)\n')
  const cfg = loadConfig(dir)
  const was = console.log
  console.log = () => {}
  let staging
  try {
    staging = stageContent(cfg, ingestGitbook(cfg))
  } finally {
    console.log = was
  }
  assert.ok(fs.existsSync(path.join(staging, 'lessons/img/a b.png')))
  assert.ok(!fs.existsSync(path.join(staging, 'staff/key.png')))
})
