// Raised text where a page is shown without markup: its title, description, anchors,
// menu label, search index, outline and the contents of a PDF. Without the tag,
// 10<sup>9</sup> would read "109", which is another number, and so would 10<sub>3</sub>.
// What is said of raised text here holds for lowered text too, unless it says otherwise.
//
// This file also runs in the browser, for the outline.

const SIGNS = {
  0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹',
  '+': '⁺', '-': '⁻', '−': '⁻', '–': '⁻', '=': '⁼', '(': '⁽', ')': '⁾', n: 'ⁿ', i: 'ⁱ'
}

const LOW_SIGNS = {
  0: '₀', 1: '₁', 2: '₂', 3: '₃', 4: '₄', 5: '₅', 6: '₆', 7: '₇', 8: '₈', 9: '₉',
  '+': '₊', '-': '₋', '−': '₋', '–': '₋', '=': '₌', '(': '₍', ')': '₎'
}

// The raised letters of a word, as in 1<sup>st</sup>. Joined, they change no number.
const WORD = /^\p{L}{2,}$/u

/** Raised text in plain text: in Unicode when every sign has a raised form, else after a `^`. */
export function raised(text) {
  const s = String(text).trim()
  if (!s || WORD.test(s)) return s
  const signs = [...s].map((c) => SIGNS[c])
  return signs.every(Boolean) ? signs.join('') : `^${s}`
}

/**
 * Lowered text in plain text, after a `_` when a sign has no lowered form. Without a digit, as in Cmax, it is joined,
 * but not behind a digit: 10<sub>n</sub> is not 10n.
 */
export function lowered(text, before = '') {
  const s = String(text).trim()
  if (!s || (!/\p{N}/u.test(s) && /\p{L}/u.test(s) && !/\p{N}$/u.test(before))) return s
  const signs = [...s].map((c) => LOW_SIGNS[c])
  return signs.every(Boolean) ? signs.join('') : `_${s}`
}

const WRITE = { sup: raised, sub: lowered }
const inText = (text, kind, before) => WRITE[kind](text, before)

// An anchor is made of letters and digits only, and there ⁹ would become 9 again.
// The `^` becomes a hyphen: 10<sup>9</sup> gives `10-9`.
// Lowered text gets it only behind a digit, so the anchor of H<sub>2</sub>O stays `h2o`.
const inAnchor = (text, kind, before) => {
  const s = text.trim().replace(/[−–]/g, '-')
  if (kind === 'sub') return /\p{N}$/u.test(before) && /^[^\p{L}]/u.test(s) ? `_${s}` : s
  return !s || WORD.test(s) ? s : `^${s}`
}

// Both read the text once from front to back. A pattern would start anew at every tag that
// is never closed, and a long page of those would hold up the build.
function withoutTags(html) {
  let out = ''
  let at = 0
  for (;;) {
    const open = html.indexOf('<', at)
    const close = open === -1 ? -1 : html.indexOf('>', open)
    if (close === -1) return out + html.slice(at)
    out += html.slice(at, open)
    at = close + 1
  }
}

/** The last sign of `html` that is not in a tag, or `known` when there is none. */
function lastSign(html, known) {
  for (let end = html.length; end > 0; ) {
    if (html[end - 1] !== '>') return html.slice(Math.max(0, end - 2), end)
    const open = html.lastIndexOf('<', end - 1)
    if (open === -1) return '>'
    end = open
  }
  return known
}

/** `html` with each piece of raised text given to `write`, with what stands before it. One kind may stand in the other, as in x<sup>1<sub>2</sub></sup>. */
function replaceRaised(html, write) {
  const opening = /<(su[bp])(?=[\s>])/gi
  const closings = { sup: /<\/sup\s*>/gi, sub: /<\/sub\s*>/gi }
  let out = ''
  let before = ''
  let at = 0
  for (let m; (m = opening.exec(html)); ) {
    const end = html.indexOf('>', m.index)
    if (end === -1) break
    opening.lastIndex = end + 1
    // The number of a footnote is a link, not a part of the text before it.
    if (/\bfootnote-ref\b/.test(html.slice(m.index, end))) continue
    const kind = m[1].toLowerCase()
    const closing = closings[kind]
    if (!closing) continue
    closing.lastIndex = end + 1
    const last = closing.exec(html)
    if (!last) {
      closings[kind] = null // no other is closed either
      continue
    }
    const between = html.slice(at, m.index)
    before = lastSign(between, before)
    const written = write(replaceRaised(html.slice(end + 1, last.index), write), kind, before)
    before = lastSign(written, before)
    out += between + written
    at = opening.lastIndex = closing.lastIndex
  }
  return out + html.slice(at)
}

/** HTML with its raised text written as plain text. */
export const raisedInHtml = (html) => replaceRaised(String(html), (s, kind, before) => inText(withoutTags(s), kind, before))

/** Markdown with its raised text, as a tag or as `^9^` or `~3~`, written as plain text. */
export const raisedInMarkdown = (text) =>
  replaceRaised(
    String(text)
      .replace(/(?<![[\\])\^([^\s^]+)\^/g, (_, s) => `<sup>${s}</sup>`)
      .replace(/(?<![~\\])~([^\s~]+)~(?!~)/g, (_, s) => `<sub>${s}</sub>`),
    (s, kind, before) => inText(withoutTags(s).replace(/[*_`]/g, '').replace(/\\([!-/:-@[-`{-~])/g, '$1'), kind, before)
  )

const SHOWN = new Set(['text', 'code_inline', 'emoji'])

/** The text of a heading's tokens, with each piece of raised text given to `write`. */
function textOfTokens(tokens, write) {
  // The text, and on top of it the raised text being read.
  const open = [{ kind: null, text: '' }]
  const close = () => {
    const { kind, text } = open.pop()
    open.at(-1).text += write(text, kind, open.at(-1).text)
  }
  for (const t of tokens || []) {
    const tag = /^(su[bp])_(open|close)$/.exec(t.type) || (t.type === 'html_inline' && /^<(?:\/)?(su[bp])(?=[\s>])/i.exec(t.content))
    if (!tag) {
      if (SHOWN.has(t.type)) open.at(-1).text += t.content
      continue
    }
    const kind = tag[1].toLowerCase()
    const at = open.findIndex((o) => o.kind === kind)
    const closes = tag[2] ? tag[2] === 'close' : t.content.startsWith('</')
    if (!closes && at === -1) open.push({ kind, text: '' })
    else if (closes && at !== -1) while (open.length > at) close()
  }
  while (open.length > 1) close()
  return open[0].text
}

/** What markdown-it-anchor makes an anchor from. */
export const anchorText = (tokens) => textOfTokens(tokens, inAnchor)

/** The page title that VitePress reads from the first heading. */
export function raisedTitle(md) {
  const render = md.renderer.render.bind(md.renderer)
  md.renderer.render = (tokens, options, env) => {
    const html = render(tokens, options, env)
    const h1 = tokens.findIndex((t) => t.tag === 'h1')
    if (env && h1 !== -1) env.title = textOfTokens(tokens[h1 + 1].children, inText).trim()
    return html
  }
}

/** The text before `part` in the heading, or in the raised text around it. */
function textBefore(part, heading) {
  for (let n = part; n !== heading && (n === part || !/^su[bp]$/.test(n.localName)); n = n.parentNode)
    for (let p = n.previousSibling; p; p = p.previousSibling) if (p.textContent) return p.textContent
  return ''
}

/** A copy of a heading in the page, with its raised text written as plain text. */
export function raisedHeading(el) {
  const what = 'sup:not(.footnote-ref), sub'
  if (!el.querySelector(what)) return el
  const copy = el.cloneNode(true)
  // From the last to the first, so that one inside another is written before it.
  for (const part of [...copy.querySelectorAll(what)].reverse()) part.replaceWith(inText(part.textContent, part.localName, textBefore(part, copy)))
  return copy
}
