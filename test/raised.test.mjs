import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import { JSDOM } from 'jsdom'
import { createMarkdownRenderer } from 'vitepress'
import { readMeta } from '../src/ingest/gitbook.mjs'
import { applySeoFrontmatter, deriveDescription } from '../src/ingest/seo.mjs'
import { buildPdfManifest } from '../src/pdf/manifest.mjs'
import { renderSection } from '../src/pdf/document.mjs'
import { raised, raisedHeading, raisedInHtml, raisedInMarkdown } from '../src/raised.mjs'
import { createMdbookConfig, outlineSource } from '../src/vitepress.mjs'

// A raised number keeps its meaning where a page's text is shown without markup:
// 10<sup>9</sup> is never "109".
const config = createMdbookConfig({ title: 'S', langs: ['en'], defaultLang: 'en', search: true })
const md = await createMarkdownRenderer('.', config.markdown, '/')
const render = (src) => {
  const env = { relativePath: 'a.md' }
  return { html: md.render(src, env), title: env.title }
}

const CASES = [
  ['10<sup>9</sup>/L', '10⁹/L', '10-9-l'],
  ['10^9^/L', '10⁹/L', '10-9-l'],
  ['10<SUP>-6</SUP>', '10⁻⁶', '10-6'],
  ['10<sup>−6</sup>', '10⁻⁶', '10-−6'],
  ['**10<sup>12</sup>** x', '10¹² x', '10-12-x'],
  ['10<sup>**3**</sup>', '10³', '10-3'],
  ['10<sup>2.5</sup>', '10^2.5', '10-2-5'],
  ['e<sup>x</sup>', 'e^x', 'e-x'],
  ['2<sup>n</sup>', '2ⁿ', '2-n'],
  ['1<sup>st</sup> day', '1st day', '1st-day'],
  ['Khan<sup>1</sup>', 'Khan¹', 'khan-1']
]

for (const [src, text, anchor] of CASES)
  test(`raised: ${src} in a title and an anchor`, () => {
    const { html, title } = render(`# A ${src}`)
    assert.equal(title, `A ${text}`)
    assert.ok(html.includes(`id="a-${anchor}"`), html)
    assert.match(html, /<sup>/i)
  })

test('raised: a page without raised text keeps its title and anchor', () => {
  const { html, title } = render('# A `b` 10 ^ 9 [^1]\n\n[^1]: x')
  assert.equal(title, 'A b 10 ^ 9')
  assert.ok(html.includes('id="a-b-10-9"'), html)
})

test('raised: descriptions, menu labels and frontmatter titles', () => {
  assert.equal(
    deriveDescription('Normal is 250 x 10<sup>9</sup>/L and 5 x 10^-3^ g, note[^1] and[^2] on the 1<sup>st</sup> day.'),
    'Normal is 250 x 10⁹/L and 5 x 10⁻³ g, note[^1] and[^2] on the 1st day.'
  )
  assert.equal(raisedInMarkdown('Cells 10<sup>9</sup>'), 'Cells 10⁹')
  assert.match(applySeoFrontmatter('x', { title: 'Cells 10^9^' }), /title: "Cells 10⁹"/)
  const own = applySeoFrontmatter('---\ntitle: Own 10<sup>4</sup>\nnote: 10<sup>5</sup>\n---\n\n# H\n', { title: 'H' })
  assert.match(own, /^title: Own 10⁴$/m)
  assert.match(own, /^note: 10<sup>5<\/sup>$/m)
  const dir = fs.mkdtempSync('/tmp/raised-')
  fs.writeFileSync(`${dir}/a.md`, '# Cells 10<sup>9</sup>/L\n')
  assert.equal(readMeta(`${dir}/a.md`).label, 'Cells 10⁹/L')
  fs.rmSync(dir, { recursive: true })
})

test('raised: the search index', async () => {
  const render = config.themeConfig.search.options._render
  const html = await render('# C 10<sup>9</sup>\n\nText 10^6^ and[^1] m<sup>2</sup>.\n\n[^1]: n', { relativePath: 'a.md' }, md)
  const text = html.replace(/<[^>]*>/g, '')
  assert.match(text, /C 10⁹/)
  assert.match(text, /Text 10⁶ and\[1\] m²\./)
  assert.doesNotMatch(text, /109|106/)
})

test('raised: a page kept out of search stays out', async () => {
  const render = config.themeConfig.search.options._render
  assert.equal(await render('---\nsearch: false\n---\n\n# Secret\n', { relativePath: 'a.md' }, md), '')
})

test('raised: the contents of a PDF', () => {
  const page = (body) => `<html><head><title>T | S</title></head><body><main><div class="vp-doc"><div>${body}</div></div></main></body></html>`
  const html = page(render('# C 10<sup>9</sup>\n\n## 10<sup>3</sup> cells\n\n## R **10^6^** &amp; 1<sup>st</sup>\n').html)
  const toc = (numbered) => renderSection(html, { dist: '.', numbered }).toc.map((t) => t.text.replace(/\u200b/g, '').trim())
  assert.deepEqual(toc(true), ['C 10⁹', '1. 10³ cells', '2. R 10⁶ & 1st'])
  assert.deepEqual(toc(false), ['C 10⁹', '10³ cells', 'R 10⁶ & 1st'])
  const { locales } = buildPdfManifest({ sidebars: { en: [{ text: '<img src="x"> C 10<sup>9</sup>', link: '/c' }] } })
  assert.equal(locales.en.pages[0].title, 'C 10⁹')
})

test('raised: the outline beside a page', () => {
  const { document } = new JSDOM('<h2 id="a">R <b>10<sup>6</sup></b><sup class="footnote-ref"><a>[1]</a></sup></h2>').window
  const h = document.querySelector('h2')
  assert.equal(raisedHeading(h).textContent, 'R 10⁶[1]')
  assert.equal(h.textContent, 'R 106[1]')
  // The installed VitePress still has the line that mdbook changes.
  const file = createRequire(import.meta.url).resolve('vitepress/package.json')
  const outline = fs.readFileSync(file.replace('package.json', 'dist/client/theme-default/composables/outline.js'), 'utf8')
  assert.match(outlineSource(outline), /title: serializeHeader\(raisedHeading\(el\)\)/)
  assert.equal(outlineSource('other'), null)
})

test('raised: one sign, several, and HTML', () => {
  assert.equal(raised('+2'), '⁺²')
  assert.equal(raised(''), '')
  assert.equal(raised('1,2'), '^1,2')
  assert.equal(raisedInHtml('a<sup>2</sup> <sup class="footnote-ref"><a href="#fn1">[1]</a></sup>'), 'a² <sup class="footnote-ref"><a href="#fn1">[1]</a></sup>')
})
