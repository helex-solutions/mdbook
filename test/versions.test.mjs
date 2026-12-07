// Several versions of one site: config, routes, where the switcher lands, and a build.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { normalizeVersions, nestedVersionExcludes, versionContext, routesIn, assertStaticVersion } from '../src/versions.mjs'
import { switchTarget } from '../src/theme/versions-core.mjs'

function project(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mdbook-versions-'))
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
    fs.writeFileSync(path.join(root, rel), text)
  }
  return root
}

test('versions: one entry is this project, the others are folders', () => {
  const root = project({ 'versions/v1/README.md': '# v1\n' })
  const v = normalizeVersions([{ name: 'v2', label: 'v2 (current)' }, { name: 'v1', path: 'versions/v1' }], root)
  assert.deepEqual(
    v.entries.map((e) => [e.name, e.label, e.dir && path.relative(root, e.dir)]),
    [['v2', 'v2 (current)', null], ['v1', 'v1', 'versions/v1']]
  )
  assert.deepEqual(nestedVersionExcludes(v, root), ['versions/v1'])
  assert.deepEqual(versionContext(v, '/docs/'), {
    root: '/docs/',
    name: 'v2',
    current: 'v2',
    list: [
      { name: 'v2', label: 'v2 (current)', path: '/docs/' },
      { name: 'v1', label: 'v1', path: '/docs/v1/' }
    ]
  })
  assert.equal(normalizeVersions(undefined, root), null)
})

test('versions: a wrong list is refused, saying why', () => {
  const root = project({ 'old/README.md': '# old\n' })
  const bad = (data, re) => assert.throws(() => normalizeVersions(data, root), re)
  bad({ v1: 'old' }, /must be a list/)
  bad([{ name: 'v 1' }], /must be letters/)
  bad([{ name: '../x' }], /must be letters/)
  bad([{ name: 'v1', path: 'old' }], /one entry must be this project/)
  bad([{ name: 'v2' }, { name: 'v3', path: '.' }], /only one entry can be this project/)
  bad([{ name: 'v2' }, { name: 'V2', path: 'old' }], /listed twice/)
  bad([{ name: 'v2' }, { name: 'v1', path: 'missing' }], /is not a folder/)
})

test('versions: the switcher keeps the page, else the nearest page above it, else the home', () => {
  const routes = ['', 'guide/', 'guide/start', 'lt/', 'lt/guide/start']
  const go = (pathname, extra = {}) => switchTarget({ pathname, from: '/docs/v1/', to: '/docs/', routes, ...extra })
  assert.equal(go('/docs/v1/guide/start'), '/docs/guide/start')
  assert.equal(go('/docs/v1/guide/start.html'), '/docs/guide/start')
  assert.equal(go('/docs/v1/guide/gone'), '/docs/guide/')
  assert.equal(go('/docs/v1/guide'), '/docs/guide/')
  assert.equal(go('/docs/v1/old/deep/page'), '/docs/')
  assert.equal(go('/docs/v1/lt/guide/start'), '/docs/lt/guide/start')
  assert.equal(go('/docs/v1/lt/guide/gone'), '/docs/lt/')
  assert.equal(go('/docs/v1/'), '/docs/')
  assert.equal(go('/docs/v1/guide/start', { routes: null }), '/docs/', 'no versions.json: the home')
  assert.equal(go('/docs/v1/guide/start', { cleanUrls: false }), '/docs/guide/start.html')
  // From the current version (at the base) to an older one.
  assert.equal(switchTarget({ pathname: '/docs/guide/start', from: '/docs/', to: '/docs/v1/', routes }), '/docs/v1/guide/start')
})

test('versions: routes of a built version leave out assets, private data and other versions', () => {
  const dist = project({
    'index.html': '',
    '404.html': '',
    'guide/index.html': '',
    'guide/start.html': '',
    'assets/app.html': '',
    '_private/x.html': '',
    'v1/index.html': ''
  })
  assert.deepEqual(routesIn(dist, ['v1']), ['', 'guide/', 'guide/start'])
})

test('versions: an older version that needs mdbook serve stops the build', () => {
  const ok = { versionOf: { name: 'v1' } }
  assert.doesNotThrow(() => assertStaticVersion(ok, [{ name: 'quiz', plugin: {} }]))
  assert.throws(() => assertStaticVersion({ ...ok, auth: {} }), /v1 uses auth/)
  assert.throws(() => assertStaticVersion({ ...ok, pdf: {} }), /pdf \(PDF export\)/)
  assert.throws(
    () => assertStaticVersion(ok, [{ name: 'comments', plugin: { serve() {} } }]),
    /the comments plugin \(server routes\)/
  )
})

test('versions: http-run without proxy origins runs in the browser, so an older version may use it', async () => {
  const { default: httpRun } = await import('../plugins/http-run/index.mjs')
  const ok = { versionOf: { name: 'v1' } }
  assert.doesNotThrow(() => assertStaticVersion(ok, [{ name: 'http-run', plugin: httpRun, options: {} }]))
  assert.throws(
    () => assertStaticVersion(ok, [{ name: 'http-run', plugin: httpRun, options: { proxy: ['https://api.example.org'] } }]),
    /the http-run plugin \(server routes\)/
  )
})

test('versions: an older version is kept out of search engines; the current one is not', async () => {
  const { isOlderVersion } = await import('../src/vitepress.mjs')
  const versions = (name) => ({ versions: { name, current: 'v2', root: '/', list: [] } })
  assert.equal(isOlderVersion(versions('v1')), true)
  assert.equal(isOlderVersion(versions('v2')), false)
  assert.equal(isOlderVersion({}), false)
})

test('versions: a build puts each version under its own address, with versions.json', { timeout: 240000 }, async () => {
  const root = project({
    '.mdbook/config.yml': 'site:\n  title: Two versions\n  base: /docs/\n  url: https://docs.example.org/docs/\nversions:\n  - name: v2\n  - name: v1\n    label: v1 (old)\n    path: versions/v1\n',
    'README.md': '# Home v2\n',
    'SUMMARY.md': '# Summary\n\n* [Home](README.md)\n* [New](new.md)\n',
    'new.md': '# Only in v2\n',
    'versions/v1/.mdbook/config.yml': 'site:\n  title: Two versions\n',
    'versions/v1/README.md': '# Home v1\n',
    'versions/v1/SUMMARY.md': '# Summary\n\n* [Home](README.md)\n* [Old](old.md)\n',
    'versions/v1/old.md': '# Only in v1\n'
  })
  const { buildSite } = await import('../src/build.mjs')
  const out = await buildSite(root, { out: path.join(root, 'dist') })
  assert.ok(fs.existsSync(path.join(out, 'new.html')))
  assert.ok(fs.existsSync(path.join(out, 'v1/old.html')))
  assert.ok(!fs.existsSync(path.join(out, 'versions')), 'the older version is not also a folder of pages')
  const manifest = JSON.parse(fs.readFileSync(path.join(out, 'versions.json'), 'utf8'))
  assert.equal(manifest.current, 'v2')
  assert.deepEqual(manifest.versions.map((v) => [v.name, v.path]), [['v2', '/docs/'], ['v1', '/docs/v1/']])
  assert.ok(manifest.versions[0].routes.includes('new'))
  assert.ok(!manifest.versions[0].routes.some((r) => r.startsWith('v1')))
  assert.ok(manifest.versions[1].routes.includes('old'))
  // The older version's pages live at its own base and know which version they are.
  const old = fs.readFileSync(path.join(out, 'v1/old.html'), 'utf8')
  assert.match(old, /\/docs\/v1\/assets\//)
  assert.match(old, /<option value="v1" selected>v1 \(old\)<\/option>/)
  assert.match(old, /class="mdbook-older-version"/)
  assert.match(old, /<meta name="robots" content="noindex, follow">/)
  const current = fs.readFileSync(path.join(out, 'new.html'), 'utf8')
  assert.match(current, /<option value="v2" selected>v2<\/option>/)
  assert.doesNotMatch(current, /mdbook-older-version/)
  assert.doesNotMatch(current, /name="robots"/)
  assert.ok(fs.existsSync(path.join(out, 'sitemap.xml')), 'the current version has a sitemap')
  assert.ok(!fs.existsSync(path.join(out, 'v1/sitemap.xml')), 'an older version has none')
  assert.doesNotMatch(fs.readFileSync(path.join(out, 'sitemap.xml'), 'utf8'), /\/v1\//)
})
