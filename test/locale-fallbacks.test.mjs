// The language switcher swaps only the locale prefix; where that lands on no page,
// a redirect stub sends the reader to the nearest page above it in that language.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { addLocaleFallbacks } from '../src/locale-fallbacks.mjs'

const page = (dest, lang, extra = {}) => ({ dest, lang, src: `/x/${dest}`, ...extra })
const stubs = (model) => Object.fromEntries(model.contentFiles.filter((f) => f.fallback).map((f) => [f.dest, f.redirect]))

test('locale fallbacks: a page with no translation gets a stub in each other language', () => {
  const model = {
    langs: ['en', 'lt'],
    defaultLang: 'en',
    contentFiles: [
      page('index.md', 'en'),
      page('guide/index.md', 'en'),
      page('guide/start.md', 'en'),
      page('lt/index.md', 'lt'),
      page('lt/gidas/pradzia.md', 'lt')
    ]
  }
  addLocaleFallbacks(model)
  assert.deepEqual(stubs(model), {
    'lt/guide/index.md': '/lt/', //        a folder's index: one level up
    'lt/guide/start.md': '/lt/', //        no lt/guide/ folder page: the home
    'gidas/pradzia.md': '/' //             and the other way round
  })
  assert.equal(model.contentFiles.find((f) => f.dest === 'lt/guide/start.md').lang, 'lt')
})

test('locale fallbacks: the nearest folder page in that language wins over the home', () => {
  const model = {
    langs: ['en', 'lt'],
    defaultLang: 'en',
    contentFiles: [
      page('index.md', 'en'),
      page('handbook/index.md', 'en', { mount: 'handbook' }),
      page('handbook/booking.md', 'en', { mount: 'handbook' }),
      page('api/appointments.md', 'en', { mount: 'api' }),
      page('lt/index.md', 'lt'),
      page('lt/handbook/index.md', 'lt', { mount: 'handbook' })
    ]
  }
  addLocaleFallbacks(model)
  const s = stubs(model)
  assert.equal(s['lt/handbook/booking.md'], '/lt/handbook/')
  assert.equal(s['lt/api/appointments.md'], '/lt/')
  assert.equal(model.contentFiles.find((f) => f.dest === 'lt/api/appointments.md').mount, 'api')
})

test('locale fallbacks: existing pages and redirects are left alone, in any case', () => {
  const model = {
    langs: ['en', 'lt'],
    defaultLang: 'en',
    contentFiles: [
      page('index.md', 'en'),
      page('Build.md', 'en'),
      page('lt/index.md', 'lt'),
      page('lt/build.md', 'lt'),
      page('about.md', 'en'),
      { dest: 'lt/about.md', lang: 'lt', redirect: '/lt/apie' }, // ingest's own: a translation under another slug
      page('lt/apie.md', 'lt')
    ]
  }
  const added = addLocaleFallbacks(model)
  assert.deepEqual(added.map((f) => f.dest), ['apie.md'])
  assert.equal(model.contentFiles.find((f) => f.dest === 'lt/about.md').redirect, '/lt/apie')
})

test('locale fallbacks: a single-language site gets none', () => {
  const model = { langs: ['en'], defaultLang: 'en', contentFiles: [page('index.md', 'en'), page('a.md', 'en')] }
  assert.deepEqual(addLocaleFallbacks(model), [])
  assert.equal(model.contentFiles.length, 2)
})

test('locale fallbacks: stubs are left out of sitemap.xml, as entries and as alternate links', async () => {
  const { sitemapConfig } = await import('../src/vitepress.mjs')
  const { transformItems } = sitemapConfig({ siteUrl: 'https://x.example/', redirectPages: ['lt/guide/start.md', 'lt/api/index.md'] })
  const items = transformItems([
    { url: 'guide/start', links: [{ url: 'guide/start', lang: 'en' }, { url: 'lt/guide/start', lang: 'lt' }] },
    { url: 'lt/guide/start', links: [{ url: 'guide/start', lang: 'en' }, { url: 'lt/guide/start', lang: 'lt' }] },
    { url: 'lt/api/' },
    { url: 'lt/' }
  ])
  assert.deepEqual(items, [
    { url: 'guide/start', links: [{ url: 'guide/start', lang: 'en' }] },
    { url: 'lt/' }
  ])
})

test('locale fallbacks: a stub remembers the page it was offered from, for the note', () => {
  const model = { langs: ['en', 'lt'], defaultLang: 'en', contentFiles: [page('index.md', 'en'), page('a/b.md', 'en'), page('lt/index.md', 'lt')] }
  addLocaleFallbacks(model)
  const stub = model.contentFiles.find((f) => f.dest === 'lt/a/b.md')
  assert.equal(stub.fallbackFrom, '/a/b')
  assert.equal(stub.redirect, '/lt/')
})

// ------------------------------------------------------------ translation pairs ---

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { addTranslationPairs } from '../src/locale-fallbacks.mjs'

function gitbook(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mdbook-pairs-'))
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
    fs.writeFileSync(path.join(root, rel), text)
  }
  const at = (dest, lang, rel = dest) => ({ dest, lang, src: path.join(root, rel) })
  return { root, at }
}

test('translation pairs: translationOf links a page to its original, both ways, then the fallbacks fill the rest', () => {
  const { root, at } = gitbook({
    'README.md': '# Home\n',
    'guide/start.md': '# Start\n',
    'guide/writing.md': '# Writing\n',
    'lt/README.md': '# Pradžia\n',
    'lt/gidas/pradzia.md': '---\ntranslationOf: ../../guide/start.md   # the original\n---\n# Pradžia\n',
    'lt/gidas/rasymas.md': "---\ntranslationOf: '/guide/writing.md#top'\n---\n# Rašymas\n"
  })
  const model = {
    langs: ['en', 'lt'],
    defaultLang: 'en',
    contentFiles: [
      at('index.md', 'en', 'README.md'),
      at('guide/start.md', 'en'),
      at('guide/writing.md', 'en'),
      at('lt/index.md', 'lt', 'lt/README.md'),
      at('lt/gidas/pradzia.md', 'lt'),
      at('lt/gidas/rasymas.md', 'lt')
    ]
  }
  assert.deepEqual(addTranslationPairs(model, { root }), [])
  addLocaleFallbacks(model)
  const redirects = Object.fromEntries(model.contentFiles.filter((f) => f.redirect).map((f) => [f.dest, f.redirect]))
  assert.deepEqual(redirects, {
    'lt/guide/start.md': '/lt/gidas/pradzia',
    'gidas/pradzia.md': '/guide/start',
    'lt/guide/writing.md': '/lt/gidas/rasymas',
    'gidas/rasymas.md': '/guide/writing'
  })
  assert.ok(!model.contentFiles.some((f) => f.fallback), 'every page is paired, so no fallback is needed')
})

test('translation pairs: two translations of one original are paired with each other too', () => {
  const { root, at } = gitbook({
    'a.md': '# A\n',
    'lt/b.md': '---\ntranslationOf: ../a.md\n---\n',
    'de/c.md': '---\ntranslationOf: ../a.md\n---\n'
  })
  const model = { langs: ['en', 'lt', 'de'], defaultLang: 'en', contentFiles: [at('a.md', 'en'), at('lt/b.md', 'lt'), at('de/c.md', 'de')] }
  addTranslationPairs(model, { root })
  const r = Object.fromEntries(model.contentFiles.filter((f) => f.redirect).map((f) => [f.dest, f.redirect]))
  assert.equal(r['de/b.md'], '/de/c')
  assert.equal(r['lt/c.md'], '/lt/b')
  assert.equal(r['lt/a.md'], '/lt/b')
})

test('translation pairs: a wrong translationOf is reported, not guessed', () => {
  const { root, at } = gitbook({
    'a.md': '# A\n',
    'lt/b.md': '---\ntranslationOf: ../nope.md\n---\n',
    'lt/c.md': '---\ntranslationOf: ./b.md\n---\n',
    'lt/d.md': '---\ntranslationOf: ../a.md\n---\n',
    'lt/e.md': '---\ntranslationOf: ../a.md\n---\n'
  })
  const model = {
    langs: ['en', 'lt'],
    defaultLang: 'en',
    contentFiles: [at('a.md', 'en'), at('lt/b.md', 'lt'), at('lt/c.md', 'lt'), at('lt/d.md', 'lt'), at('lt/e.md', 'lt')]
  }
  assert.deepEqual(addTranslationPairs(model, { root }), [
    'lt/b.md: translationOf ../nope.md is not a page of this site',
    'lt/c.md: translationOf ./b.md is a page in the same language (lt)',
    'lt/e.md: ../a.md already has a lt translation (lt/d.md)'
  ])
})
