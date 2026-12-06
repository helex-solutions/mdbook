import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseBibtex, formatEntry, applyBibliography, loadBibliography } from '../src/ingest/bibliography.mjs'
import { hardenMarkdown } from '../src/ingest/sanitize.mjs'

const BIB = `
@comment{ignored @article{nope, title={x}}}
@string{jamia = "JAMIA"}
@article{bender2013,
  author  = {Bender, Duane and Sartipi, Kamran},
  title   = {{HL7 FHIR}: An Agile and {RESTful} Approach},
  journal = "Proc. CBMS",
  year    = 2013,
  pages   = {326--331},
  doi     = {10.1109/CBMS.2013.6627810},
}
@book{knuth84, author = "Donald E. Knuth", title = "The {\\TeX}book", publisher = {Addison-Wesley}, year = {1984}}
@misc{who:icd, organization = {World Health Organization}, title = {ICD-11 & \\"Uberblick}, url = {https://icd.who.int/}, year = {2022}}
`
const bib = { title: 'References', entries: parseBibtex(BIB) }

test('parses braces, quotes, bare numbers and skips @comment/@string', () => {
  assert.deepEqual([...bib.entries.keys()], ['bender2013', 'knuth84', 'who:icd'])
  const e = bib.entries.get('bender2013')
  assert.equal(e.type, 'article')
  assert.equal(e.title, 'HL7 FHIR: An Agile and RESTful Approach')
  assert.equal(e.year, '2013')
  assert.equal(e.pages, '326–331')
  assert.equal(bib.entries.get('who:icd').title, 'ICD-11 & Überblick')
})

test('formats an article, a book and an organisation entry', () => {
  assert.equal(
    formatEntry(bib.entries.get('bender2013')),
    'Bender, D.; Sartipi, K. (2013). HL7 FHIR: An Agile and RESTful Approach. <em>Proc. CBMS</em>, 326–331. ' +
      '<a href="https://doi.org/10.1109/CBMS.2013.6627810" target="_blank" rel="noopener">doi:10.1109/CBMS.2013.6627810</a>'
  )
  assert.equal(formatEntry(bib.entries.get('knuth84')), 'Knuth, D. E. (1984). <em>The book</em>. Addison-Wesley.')
  assert.match(formatEntry(bib.entries.get('who:icd')), /^World Health Organization \(2022\)\. <em>ICD-11 &amp; Überblick<\/em>\./)
})

test('numbers citations by first use and appends the reference list', () => {
  const { text, unknown } = applyBibliography('# T\n\nA [@knuth84]. B [@bender2013, p. 3; @knuth84].\n', bib)
  assert.deepEqual(unknown, [])
  assert.match(text, /A <span class="mdbook-cite">\[<a href="#ref-knuth84">1<\/a>\]<\/span>\./)
  assert.match(text, /\[<a href="#ref-bender2013">2<\/a>, p\. 3; <a href="#ref-knuth84">1<\/a>\]/)
  assert.match(text, /\n## References\n\n<ol class="mdbook-references">\n<li id="ref-knuth84">/)
  assert.ok(text.indexOf('ref-knuth84">Knuth') < text.indexOf('ref-bender2013">Bender'))
})

test('leaves an unknown key as written and reports it', () => {
  const { text, unknown } = applyBibliography('See [@nope] and [@knuth84; @typo].', bib)
  assert.deepEqual(unknown, ['nope', 'typo'])
  assert.equal(text, 'See [@nope] and [@knuth84; @typo].')
})

test('does not touch code, link text, or pages without citations', () => {
  const src = 'Use `[@knuth84]` or\n\n```md\n[@knuth84]\n```\n\n[@knuth84](https://x.org) mail [a@b.c]'
  assert.equal(applyBibliography(src, bib).text, src)
  assert.equal(applyBibliography('plain', bib).text, 'plain')
})

test('keys with punctuation get a safe anchor; output survives hardening', () => {
  const { text } = applyBibliography('X [@who:icd].', bib)
  assert.match(text, /href="#ref-who-icd"/)
  assert.match(text, /<li id="ref-who-icd">/)
  assert.equal(hardenMarkdown(text), text)
})

test('loads from the project root or .mdbook/, and fails clearly when missing', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdbook-bib-'))
  fs.mkdirSync(path.join(dir, '.mdbook'))
  fs.writeFileSync(path.join(dir, '.mdbook', 'refs.bib'), BIB)
  const loaded = loadBibliography({ file: 'refs.bib', title: 'Kirjandus' }, dir)
  assert.equal(loaded.title, 'Kirjandus')
  assert.equal(loaded.entries.size, 3)
  assert.equal(loadBibliography(null, dir), null)
  assert.throws(() => loadBibliography('nope.bib', dir), /nope\.bib not found/)
})

test('a page with its own References heading gets the list under it, not a second heading', () => {
  const { text } = applyBibliography('A [@knuth84].\n\n## references {#refs}\n\nMy note.\n', bib)
  assert.equal(text.match(/^#+ references/gim).length, 1)
  assert.match(text, /## references \{#refs\}\n\n<ol class="mdbook-references">[\s\S]*<\/ol>\n\n\nMy note\./)
  // …but a heading shown inside a code fence is not that heading.
  const fenced = applyBibliography('A [@knuth84].\n\n```md\n## References\n```\n', bib).text
  assert.match(fenced, /```\n\n## References\n\n<ol/)
})
