// A site's own plugins (.mdbook/plugins/<name>/) and pages a plugin adds.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { resolvePlugins, loadPlugins, placeSitePlugins, sitePlugins } from '../src/plugins.mjs'
import { addPluginPages, checkPagePath } from '../src/plugin-pages.mjs'
import { stageContent, loadConfig, pageDescriber } from '../src/build.mjs'
import { ingestGitbook } from '../src/ingest/gitbook.mjs'

function site(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdbook-site-plugin-'))
  for (const [rel, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
    fs.writeFileSync(path.join(dir, rel), content)
  }
  return dir
}
const PLUGIN = (body) => `export default { ${body} }\n`

// ------------------------------------------------------------ site plugins ---

test('site plugins: off unless named; run after the bundled ones, in the order named', () => {
  const dir = site({
    '.mdbook/plugins/zeta/index.mjs': PLUGIN(''),
    '.mdbook/plugins/alpha/index.mjs': PLUGIN('')
  })
  assert.deepEqual(resolvePlugins({}, undefined, dir), [])
  const on = resolvePlugins({ zeta: true, math: true, alpha: { level: 2 } }, undefined, dir)
  assert.deepEqual(on.map((p) => p.name), ['math', 'zeta', 'alpha'])
  assert.deepEqual(on[2].options, { level: 2 })
  assert.equal(on[2].local, true)
  assert.equal(on[2].dir, path.join(dir, '.mdbook', 'plugins', 'alpha'))
})

test('site plugins: a folder named like a bundled plugin fails, switched on or not', () => {
  const dir = site({ '.mdbook/plugins/quiz/index.mjs': PLUGIN('') })
  assert.throws(() => resolvePlugins({}, undefined, dir), /has the name of a plugin mdbook ships/)
})

test('site plugins: a name that is not a plain slug, or a folder without index.mjs, fails', () => {
  assert.throws(() => sitePlugins(site({ '.mdbook/plugins/My Plugin/index.mjs': PLUGIN('') })), /lower-case letters/)
  assert.throws(() => sitePlugins(site({ '.mdbook/plugins/empty/readme.md': 'x' })), /has no index.mjs/)
})

test('site plugins: an unknown name says where a site plugin would live', () => {
  assert.throws(() => resolvePlugins({ glossary: true }, undefined, site({})), /\.mdbook[/\\]plugins[/\\]glossary\/ with an index.mjs/)
})

test('site plugins: run from a copy beside mdbook\'s own dependencies, so a bare import resolves', async () => {
  const dir = site({
    '.mdbook/plugins/uses-yaml/index.mjs': "import yaml from 'js-yaml'\nexport default { name: 'uses-yaml', content: (t) => t + yaml.dump({ a: 1 }) }\n"
  })
  const into = path.join(dir, '.mdbook', '.cache', 'plugins')
  const placed = placeSitePlugins(resolvePlugins({ 'uses-yaml': true }, undefined, dir), into)
  assert.equal(placed[0].dir, path.join(into, 'uses-yaml'))
  assert.equal(placed[0].source, path.join(dir, '.mdbook', 'plugins', 'uses-yaml'))
  const [p] = await loadPlugins(placed)
  assert.equal(p.plugin.content('x:'), 'x:a: 1\n')
})

// ------------------------------------------------------------ plugin pages ---

const model = () => ({
  langs: ['en', 'lt'],
  defaultLang: 'en',
  sidebars: { en: [{ text: 'Home', link: '/' }], lt: [] },
  contentFiles: [
    { dest: 'index.md', content: '# Home\n', lang: 'en' },
    { dest: 'Guide/intro.md', content: '# Intro\n', lang: 'en' }
  ]
})
const withPages = (name, pages) => ({ name, plugin: { pages: typeof pages === 'function' ? pages : () => pages }, options: {} })

test('plugin pages: added as pages, with a sidebar entry when asked', async () => {
  const m = model()
  const added = await addPluginPages(m, [
    withPages('gloss', [
      { path: 'glossary.md', content: '# Glossary\n', sidebar: true },
      { path: 'lt/zodynas.md', content: '# Žodynas\n', title: 'Žodynas', sidebar: true },
      { path: 'hidden/index.md', content: '# Only by link\n' }
    ])
  ])
  assert.deepEqual(added.map((a) => a.dest), ['glossary.md', 'lt/zodynas.md', 'hidden/index.md'])
  assert.deepEqual(m.contentFiles.at(-2), { dest: 'lt/zodynas.md', content: '# Žodynas\n', lang: 'lt', plugin: 'gloss', title: 'Žodynas' })
  assert.deepEqual(m.sidebars.en.at(-1), { text: 'Glossary', link: '/glossary' })
  assert.deepEqual(m.sidebars.lt, [{ text: 'Žodynas', link: '/lt/zodynas' }])
  assert.equal(m.sidebars.en.length, 2, 'a page without sidebar: true is not in the sidebar')
})

test('plugin pages: replacing a page of the site or of another plugin fails, whatever the case', async () => {
  await assert.rejects(addPluginPages(model(), [withPages('a', [{ path: 'guide/INTRO.md', content: '' }])]), /already a page of the site/)
  await assert.rejects(
    addPluginPages(model(), [withPages('a', [{ path: 'x.md', content: '' }]), withPages('b', [{ path: 'X.md', content: '' }])]),
    /plugin "b": page "X.md" is already a page of plugin "a"/
  )
})

test('plugin pages: a path outside the site or in a reserved folder fails', async () => {
  for (const [p, why] of [
    ['../up.md', /"\.\."/],
    ['/abs.md', /inside the site/],
    ['a\\b.md', /inside the site/],
    ['page.html', /end in \.md/],
    ['public/x.md', /under public\//],
    ['_private/x.md', /under _private\//],
    ['.vitepress/x.md', /under \.vitepress\//],
    ['a//b.md', /empty/]
  ]) {
    assert.match(checkPagePath(p), why, p)
  }
  assert.equal(checkPagePath('guide/glossary.md'), null)
  await assert.rejects(addPluginPages(model(), [withPages('a', [{ path: 'x.md', content: 1 }])]), /has no content/)
  await assert.rejects(addPluginPages(model(), [withPages('a', [{ path: 'x.md', content: '', lang: 'lt' }])]), /goes under lt\//)
  await assert.rejects(addPluginPages(model(), [withPages('a', [{ path: 'lt/x.md', content: '', lang: 'en' }])]), /a page there is in "lt"/)
  await assert.rejects(addPluginPages(model(), [withPages('a', [{ path: 'x.md', content: '', lang: 'de' }])]), /does not match/)
  await assert.rejects(addPluginPages(model(), [withPages('a', 'nope')]), /must return a list/)
})

test('plugin pages: the hook sees every page with its access, and may be async', async () => {
  const dir = site({
    '.mdbook/config.yml': 'site:\n  title: T\nauth:\n  enabled: true\n  issuer: https://example.invalid/r\n  clientId: c\n  access: public\n  rules:\n    - path: staff/**\n      access: [teacher]\n',
    'README.md': '# Home\n',
    'SUMMARY.md': '* [Home](README.md)\n* [Key](staff/key.md)\n',
    'staff/key.md': '# Answer key\n'
  })
  const cfg = loadConfig(dir)
  const m = ingestGitbook(cfg)
  let seen = null
  await addPluginPages(
    m,
    [
      withPages('index', async (ctx) => {
        seen = ctx.pages.map((p) => [p.dest, p.access])
        return [
          { path: 'all.md', content: '# All\n' + ctx.pages.filter((p) => p.access === 'public').map((p) => `- ${p.names[0]}`).join('\n') },
          { path: 'staff/summary.md', content: '# Staff summary\n' }
        ]
      })
    ],
    { describe: pageDescriber(cfg).describe }
  )
  assert.deepEqual(seen, [['index.md', 'public'], ['staff/key.md', ['teacher']]])
  stageContent(cfg, m, {}, [])
  // The rules apply to a plugin's page like any other: under staff/, teachers only.
  assert.deepEqual(Object.entries(cfg.aclManifest.pages).find(([k]) => k.includes('staff/summary'))?.[1], ['teacher'])
  const all = fs.readFileSync(path.join(cfg.build.staging, 'all.md'), 'utf8')
  assert.match(all, /- Home/)
  assert.ok(!all.includes('Answer key'), 'the public list leaves the gated page out')
})

test('plugin pages: a relative image is found from the page\'s path; prerequisites work both ways', async () => {
  const png = fs.readFileSync(new URL('../docs/assets/mdbook-hl7lt.png', import.meta.url))
  const dir = site({
    '.mdbook/config.yml': 'site:\n  title: T\n',
    'README.md': '# Home\n',
    'SUMMARY.md': '* [Home](README.md)\n* [Code](guide/code.md)\n',
    'guide/code.md': '# Code\n'
  })
  fs.mkdirSync(path.join(dir, 'guide/img'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'guide/img/chart.png'), png)
  const cfg = loadConfig(dir)
  const m = ingestGitbook(cfg)
  await addPluginPages(m, [withPages('g', [{ path: 'guide/terms.md', content: '---\nprerequisites: [code.md]\n---\n\n# Terms\n\n![Chart](img/chart.png)\n' }])], {
    describe: pageDescriber(cfg).describe
  })
  const staging = stageContent(cfg, m, {}, [])
  assert.ok(fs.existsSync(path.join(staging, 'guide/img/chart.png')))
  assert.match(fs.readFileSync(path.join(staging, 'guide/terms.md'), 'utf8'), /prerequisiteLinks: \{"before":\[\{"text":"Code","link":"\/guide\/code"\}\]\}/)
  assert.match(fs.readFileSync(path.join(staging, 'guide/code.md'), 'utf8'), /prerequisiteLinks: .*"next":\[\{"text":"Terms","link":"\/guide\/terms"\}\]/)
})
