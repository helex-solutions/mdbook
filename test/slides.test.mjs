// Slides from one page: how a page is cut, shown and given back.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { contentRoot, splitSlides, showSlide, clearSlides, slideFromHash, keyIsForField, OFF, BREAK } from '../src/theme/slides.mjs'

const page = (inner) => new JSDOM(`<div class="VPDoc"><div class="vp-doc"><div>${inner}</div></div></div>`).window.document
const visible = (doc) => [...contentRoot(doc).children].filter((el) => !el.classList.contains(OFF) && !el.classList.contains(BREAK)).map((el) => el.textContent)

test('slides: cut at each top-level --- line; a rule inside a quote does not cut', () => {
  const doc = page('<h1>Title</h1><p>by me</p><hr><h2>One</h2><blockquote><hr></blockquote><hr><h2>Two</h2><p>x</p>')
  const root = contentRoot(doc)
  assert.equal(splitSlides(root), 3)
  showSlide(root, 0)
  assert.deepEqual(visible(doc), ['Title', 'by me'])
  showSlide(root, 2)
  assert.deepEqual(visible(doc), ['Two', 'x'])
})

test('slides: without a rule, cut before each ## heading', () => {
  const doc = page('<h1>Title</h1><h2>One</h2><p>a</p><h3>sub</h3><h2>Two</h2>')
  const root = contentRoot(doc)
  assert.equal(splitSlides(root), 3)
  showSlide(root, 1)
  assert.deepEqual(visible(doc), ['One', 'a', 'sub'])
})

test('slides: rules at the start or the end make no empty slide; one part is not slides', () => {
  assert.equal(splitSlides(contentRoot(page('<hr><p>a</p><hr><p>b</p><hr>'))), 2)
  assert.equal(splitSlides(contentRoot(page('<p>only</p>'))), 1)
  assert.equal(splitSlides(contentRoot(page('<h2>Only</h2><p>a</p>'))), 1)
  assert.equal(splitSlides(null), 0)
})

test('slides: leaving the mode gives the page back as it was', () => {
  const html = '<h1>T</h1><hr><p>a</p><hr><p>b</p>'
  const doc = page(html)
  const root = contentRoot(doc)
  splitSlides(root)
  showSlide(root, 1)
  clearSlides(root)
  assert.equal(root.innerHTML.replace(/ class=""/g, ''), html)
})

test('slides: the address names a slide; nonsense is ignored', () => {
  assert.equal(slideFromHash('#slide-2', 3), 1)
  assert.equal(slideFromHash('#slide-4', 3), null)
  assert.equal(slideFromHash('#slide-0', 3), null)
  assert.equal(slideFromHash('#intro', 3), null)
})

test('slides: arrow keys in a field or a group of choices stay with it', () => {
  const doc = new JSDOM('<form><input id="t"><div role="radiogroup"><label><input type="radio" id="r"></label></div><textarea id="a"></textarea></form><p id="p">x</p><div contenteditable="true" id="e"></div>').window.document
  for (const id of ['t', 'r', 'a']) assert.equal(keyIsForField(doc.getElementById(id)), true, id)
  assert.equal(keyIsForField(doc.getElementById('p')), false)
  assert.equal(keyIsForField(doc.body), false)
  assert.equal(keyIsForField(null), false)
})
