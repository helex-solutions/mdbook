// Prerequisites: what to read first, resolved when the site is built.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import yaml from 'js-yaml'
import { readPrerequisites, buildPrerequisites } from '../src/ingest/prerequisites.mjs'
import { stageContent, loadConfig } from '../src/build.mjs'
import { ingestGitbook } from '../src/ingest/gitbook.mjs'

test('prerequisites: read as a list, a single value, or Obsidian links', () => {
  assert.deepEqual(readPrerequisites('---\nprerequisites: [A, "[[B]]", "[[C|shown]]"]\n---\n'), ['A', 'B', 'C'])
  assert.deepEqual(readPrerequisites('---\nprerequisites:\n  - [[D]]\n  - ../e.md\n---\n'), ['D', '../e.md'], 'an unquoted [[D]] is YAML for a nested list')
  assert.deepEqual(readPrerequisites('---\nprerequisites: Only one\n---\n'), ['Only one'])
  assert.deepEqual(readPrerequisites('---\ntitle: x\n---\nprerequisites: [nope]\n'), [])
  assert.deepEqual(readPrerequisites('---\nprerequisites: [unclosed\n---\n'), [])
})

const page = (dest, { names = [path.basename(dest, '.md')], aliases = [], access = 'public', lang = null, mount = null } = {}) => ({ dest, names, aliases, access, lang, mount })
const build = (pages, texts) => buildPrerequisites(pages, { readText: (d) => texts[d] || '' })
const fm = (list) => `---\nprerequisites: ${JSON.stringify(list)}\n---\n# x\n`

test('prerequisites: by name, alias or path; the whole path in an order that works; what leads on', () => {
  const pages = [page('basics/units.md', { names: ['Units'] }), page('sampling.md', { names: ['Sampling theorem', 'sampling'] }), page('aliasing.md', { names: ['Aliasing'], aliases: ['folding'] }), page('filters.md', { names: ['Filters'] })]
  const r = build(pages, {
    'sampling.md': fm(['units']),
    'aliasing.md': fm(['Sampling Theorem', 'basics/units.md']),
    'filters.md': fm(['FOLDING'])
  })
  assert.deepEqual(r.warnings, [])
  assert.deepEqual(r.of('filters.md'), {
    before: [{ text: 'Aliasing', link: '/aliasing' }],
    path: [{ text: 'Units', link: '/basics/units' }, { text: 'Sampling theorem', link: '/sampling' }, { text: 'Aliasing', link: '/aliasing' }]
  })
  assert.deepEqual(r.of('aliasing.md').before.map((x) => x.text), ['Sampling theorem', 'Units'])
  assert.equal(r.of('aliasing.md').path, undefined, 'no longer than what it names itself')
  assert.deepEqual(r.of('basics/units.md'), { next: [{ text: 'Aliasing', link: '/aliasing' }, { text: 'Sampling theorem', link: '/sampling' }] })
  assert.equal(build(pages, {}).of('sampling.md'), null, 'nothing named, nothing written')
})

test('prerequisites: an unknown name, itself, and a circle are reported, and nothing loops', () => {
  const pages = ['a.md', 'b.md', 'c.md', 'd.md'].map((d) => page(d))
  const r = build(pages, { 'a.md': fm(['b', 'nowhere']), 'b.md': fm(['c']), 'c.md': fm(['a', 'c']), 'd.md': fm(['a']) })
  assert.deepEqual(r.warnings.sort(), [
    'a.md: prerequisite "nowhere" matches no page',
    'c.md: lists itself as a prerequisite',
    'prerequisites go round in a circle: a.md → b.md → c.md → a.md'
  ].sort())
  assert.deepEqual(r.of('d.md').path.map((x) => x.text), ['c', 'b', 'a'])
})

test('prerequisites: same language and space; a gated title is not shown on a wider page', () => {
  const pages = [
    page('en/intro.md', { names: ['Intro'], lang: 'en' }),
    page('et/intro.md', { names: ['Intro'], lang: 'et' }),
    page('en/next.md', { names: ['Next'], lang: 'en' }),
    page('en/key.md', { names: ['Key'], lang: 'en', access: ['teacher'] }),
    page('en/staff.md', { names: ['Staff'], lang: 'en', access: ['teacher'] })
  ]
  const r = build(pages, { 'en/next.md': fm(['Intro', 'Key']), 'en/staff.md': fm(['Key', 'Next']) })
  assert.deepEqual(r.of('en/next.md'), { before: [{ text: 'Intro', link: '/en/intro' }] }, 'the teachers-only title is left out')
  assert.deepEqual(r.of('en/staff.md').before.map((x) => x.text), ['Key', 'Next'], 'a public page may be named anywhere')
  assert.deepEqual(r.of('en/key.md').next.map((x) => x.text), ['Next', 'Staff'], 'on a teachers-only page, public and teachers-only titles may both be shown')
  assert.equal(r.of('et/intro.md'), null)
})

test('staging: the frontmatter carries before / path / next as prerequisiteLinks, and the build reports what it could not follow', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdbook-prereq-'))
  const files = {
    '.mdbook/config.yml': 'site:\n  title: T\n',
    'README.md': '# Home\n',
    'one.md': '# One\n',
    'two.md': '---\nprerequisites: [One]\n---\n# Two\n',
    'three.md': '---\nprerequisites: ["[[Two]]", Missing]\n---\n# Three\n'
  }
  for (const [rel, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
    fs.writeFileSync(path.join(dir, rel), content)
  }
  const logs = []
  const was = console.log
  console.log = (...a) => logs.push(a.join(' '))
  let staging
  try {
    staging = stageContent(loadConfig(dir), ingestGitbook(loadConfig(dir)))
  } finally {
    console.log = was
  }
  const front = (rel) => yaml.load(fs.readFileSync(path.join(staging, rel), 'utf8').match(/^---\n([\s\S]*?)\n---/)?.[1] || '') || {}
  assert.deepEqual(front('three.md').prerequisiteLinks, {
    before: [{ text: 'Two', link: '/two' }],
    path: [{ text: 'One', link: '/one' }, { text: 'Two', link: '/two' }]
  })
  assert.deepEqual(front('one.md').prerequisiteLinks, { next: [{ text: 'Two', link: '/two' }] })
  assert.equal(front('index.md').prerequisiteLinks, undefined)
  assert.deepEqual(front('three.md').prerequisites, ['[[Two]]', 'Missing'], "the author's own list stays as written")
  assert.ok(logs.some((l) => l.includes('three.md: prerequisite "Missing" matches no page')), logs.join('\n'))
})
