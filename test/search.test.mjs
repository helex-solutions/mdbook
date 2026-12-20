import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { JSDOM } from 'jsdom'
import { createMarkdownRenderer } from 'vitepress'
import { searchHtml, typed } from '../src/search.mjs'
import { createMdbookConfig } from '../src/vitepress.mjs'

// VitePress's own search library, with the settings of its search box.
const vitepress = createRequire(createRequire(import.meta.url).resolve('vitepress/package.json'))
const MiniSearch = vitepress('minisearch')

const config = createMdbookConfig({ title: 'S', langs: ['en'], defaultLang: 'en', search: true })
const md = await createMarkdownRenderer('.', config.markdown, '/')
const PAGES = {
  b12: '# Vitamins\n\nVitamin B<sub>12</sub> is low.',
  water: '# Water\n\nThe formula is H~2~O.',
  gas: '# Level of CO<sub>2</sub>\n\nText.',
  cells: '# Cells\n\nNormal is 250 x 10<sup>9</sup>/L.',
  area: '# Area\n\nThe dose is per m².',
  small: '# Limit\n\nBelow 10^-6^ mol.',
  log: '# Log\n\nThe value is log 10<sub>3</sub>.',
  plain: '# Other\n\nRoom 7 is open.'
}
const index = new MiniSearch({ fields: ['title', 'text'], searchOptions: { fuzzy: 0.2, prefix: true } })
for (const [id, src] of Object.entries(PAGES)) {
  const html = await config.themeConfig.search.options._render(src, { relativePath: `${id}.md` }, md)
  index.add({ id, title: '', text: new JSDOM(html).window.document.body.textContent })
}
const exact = (query) => index.search(query, { fuzzy: false, prefix: false, combineWith: 'AND' }).map((r) => r.id)

for (const [id, ...queries] of [
  ['b12', 'B12', 'b12', 'B₁₂'],
  ['water', 'H2O', 'h2o', 'H₂O'],
  ['gas', 'CO2', 'CO₂'],
  ['cells', '10^9', '10⁹'],
  ['area', 'm2', 'm²'],
  ['small', '10^-6'],
  ['log', '10_3', '10₃']
])
  for (const query of queries) test(`search: ${query} finds its page`, () => assert.deepEqual(exact(query), [id]))

test('search: a raised or lowered number is not found as another number', () => {
  assert.deepEqual(exact('109'), [])
  assert.deepEqual(exact('103'), [])
})

test('search: the typed forms stand in the section they belong to', () => {
  const html = '<h1>B<sub>12</sub></h1><p>a</p><h2>C</h2><p>10<sup>9</sup>, 10<sup>9</sup></p><h2>D</h2><p>d</p>'
  assert.equal(searchHtml(html), '<h1>B₁₂</h1><p>a</p> B12\n<h2>C</h2><p>10⁹, 10⁹</p> 10^9\n<h2>D</h2><p>d</p>')
  assert.equal(searchHtml('<h1>A</h1><p>b</p>'), '<h1>A</h1><p>b</p>')
})

test('search: typed forms', () => {
  for (const [word, form] of [['SO₄²⁻', 'SO42-'], ['AUC₀₋₂₄', 'AUC0-24'], ['10⁻⁶', '10^-6'], ['10₃', '10_3'], ['x', 'x']])
    assert.equal(typed(word), form)
})

test('search: nothing of this is sent to the browser', () => {
  assert.deepEqual(Object.keys(config.themeConfig.search.options), ['_render'])
})
