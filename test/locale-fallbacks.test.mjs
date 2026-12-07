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
