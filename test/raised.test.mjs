import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { JSDOM } from 'jsdom'
import { createMarkdownRenderer } from 'vitepress'
import { readMeta } from '../src/ingest/gitbook.mjs'
import { applySeoFrontmatter, deriveDescription } from '../src/ingest/seo.mjs'
import { buildPrerequisites } from '../src/ingest/prerequisites.mjs'
import { buildPdfManifest } from '../src/pdf/manifest.mjs'
import { renderSection } from '../src/pdf/document.mjs'
import { lowered, raised, raisedHeading, raisedInHtml, raisedInMarkdown } from '../src/raised.mjs'
import { createMdbookConfig, outlinePlugin, outlineSource } from '../src/vitepress.mjs'

// A raised number keeps its meaning where a page's text is shown without markup:
// 10<sup>9</sup> is never "109", and 10<sub>3</sub> is never "103".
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
  ['10<sup>−6</sup>', '10⁻⁶', '10-6'],
  ['**10<sup>12</sup>** x', '10¹² x', '10-12-x'],
  ['10<sup>**3**</sup>', '10³', '10-3'],
  ['10<sup>2.5</sup>', '10^2.5', '10-2-5'],
  ['e<sup>x</sup>', 'e^x', 'e-x'],
  ['2<sup>n</sup>', '2ⁿ', '2-n'],
  ['1<sup>st</sup> day', '1st day', '1st-day'],
  ['Khan<sup>1</sup>', 'Khan¹', 'khan-1'],
  ['log 10<sub>3</sub>', 'log 10₃', 'log-10-3'],
  ['log 10~3~ x', 'log 10₃ x', 'log-10-3-x'],
  ['10<SUB>**2.5**</SUB>', '10_2.5', '10-2-5'],
  ['10<sub>n</sub> and 5~x~', '10_n and 5_x', '10n-and-5x'],
  ['**10**<sub>n</sub> x<sub>i</sub>', '10_n xi', '10n-xi'],
  // No number changes here, so the anchor stays as it was.
  ['H~2~O', 'H₂O', 'h2o'],
  ['CO<sub>2</sub> in SO<sub>4</sub><sup>2−</sup>', 'CO₂ in SO₄²⁻', 'co2-in-so4-2'],
  ['C<sub>max</sub>, V<sub>d</sub> and C<sub>max,ss</sub>', 'Cmax, Vd and Cmax,ss', 'cmax-vd-and-cmax-ss'],
  ['AUC<sub>0-24</sub>', 'AUC₀₋₂₄', 'auc0-24'],
  ['x<sup>1<sub>2</sub></sup>', 'x^1₂', 'x-1-2'],
  ['x<sub>1<sup>2</sup></sub>', 'x_1²', 'x1-2']
]

for (const [src, text, anchor] of CASES)
  test(`raised: ${src} in a title and an anchor`, () => {
    const { html, title } = render(`# A ${src}`)
    assert.equal(title, `A ${text}`)
    assert.ok(html.includes(`id="a-${anchor}"`), html)
    assert.match(html, /<su[bp]>/i)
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
  assert.equal(
    deriveDescription('Log 10<sub>3</sub>, 10~2.5~ and H~2~O with C<sub>max</sub>, ~5 mg or ~~10~~ and \\~2\\~.'),
    'Log 10₃, 10_2.5 and H₂O with Cmax, 5 mg or 10 and \\2\\.'
  )
  assert.match(deriveDescription('Log 10<sub>2.5</sub> of the count.'), /10_2\.5/)
  assert.equal(raisedInMarkdown('a~1~ ~~b~~ ~c d~ \\~3~'), 'a₁ ~~b~~ ~c d~ \\~3~')
  assert.match(applySeoFrontmatter('x', { title: 'Cells 10^9^' }), /title: "Cells 10⁹"/)
  const own = applySeoFrontmatter('---\ntitle: Own 10<sup>4</sup>\nnote: 10<sup>5</sup>\n---\n\n# H\n', { title: 'H' })
  assert.match(own, /^title: Own 10⁴$/m)
  assert.match(own, /^note: 10<sup>5<\/sup>$/m)
  const dir = fs.mkdtempSync('/tmp/raised-')
  fs.writeFileSync(`${dir}/a.md`, '# Cells 10<sup>9</sup>/L\n')
  assert.equal(readMeta(`${dir}/a.md`).label, 'Cells 10⁹/L')
  fs.writeFileSync(`${dir}/b.md`, '# Log 10<sub>3</sub> of H~2~O\n')
  assert.equal(readMeta(`${dir}/b.md`).label, 'Log 10₃ of H₂O')
  fs.rmSync(dir, { recursive: true })
})

test('raised: the search index', async () => {
  const render = config.themeConfig.search.options._render
  const html = await render('# C 10<sup>9</sup>\n\nText 10^6^ and[^1] m<sup>2</sup>. Log 10~3~.\n\n[^1]: n', { relativePath: 'a.md' }, md)
  const text = html.replace(/<[^>]*>/g, '')
  assert.match(text, /C 10⁹/)
  assert.match(text, /Text 10⁶ and\[1\] m²\./)
  assert.match(text, /Log 10₃\./)
  assert.doesNotMatch(text, /109|106|103/)
})

test('raised: a page kept out of search stays out', async () => {
  const render = config.themeConfig.search.options._render
  assert.equal(await render('---\nsearch: false\n---\n\n# Secret\n', { relativePath: 'a.md' }, md), '')
})

test('raised: the contents of a PDF', () => {
  const page = (body) => `<html><head><title>T | S</title></head><body><main><div class="vp-doc"><div>${body}</div></div></main></body></html>`
  const html = page(render('# C 10<sup>9</sup>\n\n## 10<sup>3</sup> cells\n\n## R **10^6^** &amp; 1<sup>st</sup>\n\n## Log 10~3~\n').html)
  const toc = (numbered) => renderSection(html, { dist: '.', numbered }).toc.map((t) => t.text.replace(/\u200b/g, '').trim())
  assert.deepEqual(toc(true), ['C 10⁹', '1. 10³ cells', '2. R 10⁶ & 1st', '3. Log 10₃'])
  assert.deepEqual(toc(false), ['C 10⁹', '10³ cells', 'R 10⁶ & 1st', 'Log 10₃'])
  const { locales } = buildPdfManifest({ sidebars: { en: [{ text: '<img src="x"> C 10<sup>9</sup>', link: '/c' }] } })
  assert.equal(locales.en.pages[0].title, 'C 10⁹')
})

test('raised: the outline beside a page', () => {
  const { document } = new JSDOM('<h2 id="a">R <b>10<sup>6</sup></b><sup class="footnote-ref"><a>[1]</a></sup></h2>').window
  const h = document.querySelector('h2')
  assert.equal(raisedHeading(h).textContent, 'R 10⁶[1]')
  assert.equal(h.textContent, 'R 106[1]')
  h.innerHTML = 'Log 10<sub>3</sub>, x<sup>1<sub>2</sub></sup>, C<sub>max</sub>'
  assert.equal(raisedHeading(h).textContent, 'Log 10₃, x^1₂, Cmax')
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
  assert.equal(lowered('2-'), '₂₋')
  assert.equal(lowered(''), '')
  assert.equal(lowered('1,25'), '_1,25')
  assert.equal(lowered('0–24h'), '_0–24h')
  assert.equal(raisedInHtml('a<sup>2</sup> <sup class="footnote-ref"><a href="#fn1">[1]</a></sup>'), 'a² <sup class="footnote-ref"><a href="#fn1">[1]</a></sup>')
})

test('raised: a VitePress without the line of the outline stops the build', () => {
  const error = (m) => {
    throw new Error(m)
  }
  const plugin = (command) => {
    const p = outlinePlugin()
    p.configResolved({ command })
    return p
  }
  const id = '/x/theme-default/composables/outline.js'
  const good = 'const h = { title: serializeHeader(el) }'
  // Another line.
  assert.throws(() => plugin('build').transform.call({ error }, 'other', id), /serializeHeader.*outline\.js/)
  // Another file: the line is never asked for.
  assert.throws(() => plugin('build').buildEnd.call({ error }), /serializeHeader.*outline\.js/)
  const p = plugin('build')
  assert.equal(p.transform.call({ error }, 'other', '/x/other.js'), null)
  assert.match(p.transform.call({ error }, good, id), /raisedHeading\(el\)/)
  p.buildEnd.call({ error })
  // A fault of another kind is not hidden, and the dev server may stop before any page is open.
  plugin('build').buildEnd.call({ error }, new Error('x'))
  plugin('serve').buildEnd.call({ error })
})

test('raised: the pages to read first', () => {
  const pages = [
    { dest: 'a.md', names: ['Cells 10<sup>9</sup>'] },
    { dest: 'b.md', names: ['B'] }
  ]
  const readText = (d) => (d === 'b.md' ? '---\nprerequisites: [a.md]\n---\n' : '')
  assert.equal(buildPrerequisites(pages, { readText }).of('b.md').before[0].text, 'Cells 10⁹')
})

test('raised: tags that are never closed take no time', () => {
  const n = 50_000
  const texts = ['<sup>', '<sup class="', '<sup>x', '<sup class="footnote-ref">', '<sup>1</sup', '</sup ', '<', '^', '^a', '<sub>', '<sub><sup>1</sup>', '<sup><sub>', '</sub><sup>', '~', '~a'].map((s) => s.repeat(n))
  texts.push(`<sup>${'<'.repeat(n)}</sup>`, `<sub>${'<sup>1</sup>'.repeat(n)}</sub>`, `<sup>${'<sub>'.repeat(n)}${'</sub>'.repeat(n)}</sup>`)
  for (const s of texts)
    for (const f of [raisedInHtml, raisedInMarkdown]) {
      const start = performance.now()
      f(s)
      const ms = performance.now() - start
      assert.ok(ms < 1000, `${f.name} of ${s.slice(0, 20)}…: ${Math.round(ms)} ms`)
    }
})

// The pattern that the reader replaces, for texts short enough for it.
test('raised: reads tags as a pattern would', () => {
  const SUP = /<sup(?![^>]*\bfootnote-ref\b)(?:\s[^>]*)?>([\s\S]*?)<\/sup\s*>/gi
  const pattern = (html) => html.replace(SUP, (_, s) => raised(s.replace(/<[^>]*>/g, '')))
  const parts = ['<sup>', '<SUP class="x">', '</sup>', '</sup >', '<sup class="footnote-ref">', '<sup', '<supx>', '<b>', '</b>', '<', '>', '9', '-', 'ab', ' ']
  let seed = 1
  const next = (n) => (seed = (seed * 48271) % 2147483647) % n
  for (let i = 0; i < 20_000; i++) {
    const s = Array.from({ length: 1 + next(10) }, () => parts[next(parts.length)]).join('')
    assert.equal(raisedInHtml(s), pattern(s), s)
  }
})

test('raised: a built site, in its search index and outline', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'raised-'))
  try {
    fs.mkdirSync(`${dir}/site/.mdbook`, { recursive: true })
    fs.writeFileSync(`${dir}/site/README.md`, '# Cells 10<sup>9</sup>/L\n\n## Limit 10^-3^ mol\n\n## Log 10~3~ value\n\nText.\n')
    const bin = fileURLToPath(new URL('../bin/mdbook.mjs', import.meta.url))
    const run = spawnSync(process.execPath, [bin, 'build', '--project', `${dir}/site`, '--out', `${dir}/out`], { encoding: 'utf8' })
    assert.equal(run.status, 0, run.stdout + run.stderr)
    const chunks = fs
      .readdirSync(`${dir}/out/assets`, { recursive: true })
      .filter((f) => f.endsWith('.js'))
      .map((f) => [f, fs.readFileSync(`${dir}/out/assets/${f}`, 'utf8')])
    const search = chunks.filter(([f]) => f.includes('localSearchIndex')).map(([, text]) => text).join('')
    assert.match(search, /Cells 10⁹\/L/)
    assert.match(search, /Limit 10⁻³ mol/)
  assert.match(search, /Log 10₃ value/)
    assert.ok(chunks.some(([, text]) => text.includes('sup:not(.footnote-ref)')))
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
