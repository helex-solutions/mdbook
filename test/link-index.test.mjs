import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildLinkIndex, backlinksFor, graphFor, visibleOn } from '../src/ingest/link-index.mjs'
import { normalizeLinks } from '../src/config.mjs'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { stageContent, loadConfig } from '../src/build.mjs'
import { ingestGitbook } from '../src/ingest/gitbook.mjs'

const site = {
  'index.md': '# Home\n\n[Guide](guide/README.md) and [FHIR](/notes/fhir).',
  'guide/index.md': '# Guide\n\n[Up](../README.md) · [Code](./code.md) · [ext](https://example.org) · [top](#top)',
  'guide/code.md': '# Code\n\n```md\n[not a link](../notes/fhir.md)\n```\n\n![img](../notes/fhir.md) and `[x](../index.md)`',
  'notes/fhir.md': '---\ntitle: x\n---\n# FHIR *basics*\n\n[Code](../guide/code) [self](fhir.md) [gone](missing.md)',
  'notes/secret.md': '# Secret plan\n\n[FHIR](fhir.md) [Home](/)'
}
const files = Object.keys(site).map((dest) => ({ dest }))
const build = (opts = {}) => buildLinkIndex(files, { readText: (f) => site[f.dest], ...opts })

test('resolves relative, absolute, README and extension-less links', () => {
  const ix = build()
  assert.deepEqual([...ix.get('index.md').out].sort(), ['guide/index.md', 'notes/fhir.md'])
  assert.deepEqual([...ix.get('guide/index.md').out].sort(), ['guide/code.md', 'index.md'])
  assert.deepEqual([...ix.get('notes/fhir.md').out], ['guide/code.md'])
})

test('ignores links in code, images, self links, external and dead links', () => {
  const ix = build()
  assert.equal(ix.get('guide/code.md').out.size, 0)
  assert.ok(!ix.get('notes/fhir.md').out.has('notes/fhir.md'))
})

test('titles come from the first H1, without emphasis marks', () => {
  assert.equal(build().get('notes/fhir.md').title, 'FHIR basics')
})

test('backlinks list the linking pages by title', () => {
  const ix = build()
  assert.deepEqual(backlinksFor('guide/code.md', ix), [
    { text: 'FHIR basics', link: '/notes/fhir' },
    { text: 'Guide', link: '/guide/' }
  ])
})

test('a site base is stripped from absolute links', () => {
  const ix = buildLinkIndex([{ dest: 'index.md' }, { dest: 'a.md' }], {
    base: '/repo/',
    readText: (f) => (f.dest === 'a.md' ? '[home](/repo/)' : '[a](/repo/a)')
  })
  assert.deepEqual([...ix.get('a.md').out], ['index.md'])
  assert.deepEqual([...ix.get('index.md').out], ['a.md'])
})

test('page: links resolve by slug within the language', () => {
  const pages = [
    { dest: 'home.md', lang: 'en' },
    { dest: 'build.md', lang: 'en' },
    { dest: 'lt/build.md', lang: 'lt' }
  ]
  const ix = buildLinkIndex(pages, { readText: (f) => (f.dest === 'home.md' ? '[b](page:build)' : '') })
  assert.deepEqual([...ix.get('home.md').out], ['build.md'])
})

test('a gated page never appears on a page with a wider audience', () => {
  const accessOf = (f) => (f.dest === 'notes/secret.md' ? ['staff'] : 'public')
  const ix = build({ accessOf })
  // secret.md links to fhir.md and to the home page; neither may name it.
  assert.ok(!backlinksFor('notes/fhir.md', ix).some((b) => /Secret/.test(b.text)))
  assert.ok(!JSON.stringify(graphFor('notes/fhir.md', ix)).includes('Secret'))
  assert.ok(!JSON.stringify(graphFor('index.md', ix)).includes('Secret'))
  // The gated page itself may show its public neighbours.
  assert.deepEqual(
    graphFor('notes/secret.md', ix).nodes.map((n) => n.text),
    ['Secret plan', 'FHIR basics', 'Home']
  )
})

test('pages under the same rule see each other; different roles do not', () => {
  const a = { access: ['staff', 'admin'] }
  assert.ok(visibleOn({ access: ['admin', 'staff'] }, a))
  assert.ok(!visibleOn({ access: ['admin'] }, a))
  assert.ok(!visibleOn({ access: 'authenticated' }, { access: 'public' }))
  assert.ok(visibleOn({ access: 'public' }, a))
})

test('graph: node 0 is the page, edges are directed index pairs, neighbours interlink', () => {
  const g = graphFor('guide/code.md', build())
  assert.deepEqual(g.nodes[0], { text: 'Code', link: '/guide/code', rel: 'self' })
  assert.deepEqual(g.nodes.slice(1).map((n) => [n.text, n.rel]), [['FHIR basics', 'in'], ['Guide', 'in']])
  assert.deepEqual(g.edges.sort(), [[1, 0], [2, 0]])
  const home = graphFor('index.md', build())
  assert.equal(home.nodes.find((n) => n.text === 'Guide').rel, 'both')
})

test('graph: capped, with the remainder counted; null without neighbours', () => {
  const many = [{ dest: 'hub.md' }, ...Array.from({ length: 30 }, (_, i) => ({ dest: `p${i}.md` }))]
  const ix = buildLinkIndex(many, { readText: (f) => (f.dest === 'hub.md' ? '' : '[hub](hub.md)') })
  const g = graphFor('hub.md', ix)
  assert.equal(g.nodes.length, 25)
  assert.equal(g.more, 6)
  assert.equal(graphFor('x.md', buildLinkIndex([{ dest: 'x.md' }], { readText: () => '' })), null)
})

test('links config: true enables both, an object picks, off is null', () => {
  assert.deepEqual(normalizeLinks(true), { backlinks: true, graph: true })
  assert.deepEqual(normalizeLinks({ graph: false }), { backlinks: true, graph: false })
  assert.equal(normalizeLinks({ graph: false, backlinks: false }), null)
  assert.equal(normalizeLinks(undefined), null)
})

// End to end through staging: the rule above is only worth anything if the
// build resolves access the same way for the index as it does for the page.
test('staging: a gated page is never named in a public page\'s frontmatter', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdbook-links-'))
  const files = {
    '.mdbook/config.yml':
      'site:\n  title: T\nlinks: true\nauth:\n  enabled: true\n  issuer: https://example.invalid/realms/demo\n' +
      '  clientId: demo\n  access: public\n  rules:\n    - path: internal/**\n      access: [admin]\n',
    'README.md': '# Home\n\n[Guide](guide.md)\n',
    'guide.md': '# Guide\n\nText.\n',
    'internal/plan.md': '# Secret plan\n\n[Guide](../guide.md) [Home](../README.md)\n',
    'internal/other.md': '# Other secret\n\n[Plan](plan.md)\n'
  }
  for (const [rel, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
    fs.writeFileSync(path.join(dir, rel), content)
  }
  const cfg = loadConfig(dir)
  const staging = stageContent(cfg, ingestGitbook(cfg))
  const staged = (rel) => fs.readFileSync(path.join(staging, rel), 'utf8')
  assert.match(staged('guide.md'), /^backlinks: \[\{"text":"Home","link":"\/"\}\]$/m)
  assert.ok(!staged('guide.md').includes('Secret'))
  assert.ok(!staged('index.md').includes('Secret'))
  // Inside the gated section, pages under the same rule do see each other.
  assert.match(staged('internal/plan.md'), /^backlinks: .*Other secret/m)
  assert.match(staged('internal/plan.md'), /^graph: .*"Guide"/m)
})
