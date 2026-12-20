// Raised text where a page is shown without markup: its title, description, anchors,
// menu label, search index, outline and the contents of a PDF. Without the tag,
// 10<sup>9</sup> would read "109", which is another number.
//
// This file also runs in the browser, for the outline.

const SIGNS = {
  0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹',
  '+': '⁺', '-': '⁻', '−': '⁻', '–': '⁻', '=': '⁼', '(': '⁽', ')': '⁾', n: 'ⁿ', i: 'ⁱ'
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

// An anchor is made of letters and digits only, and there ⁹ would become 9 again.
// The `^` becomes a hyphen: 10<sup>9</sup> gives `10-9`.
const raisedInAnchor = (text) => {
  const s = text.trim().replace(/[−–]/g, '-')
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

/** `html` with each piece of raised text given to `write`. */
function replaceRaised(html, write) {
  const opening = /<sup(?=[\s>])/gi
  const closing = /<\/sup\s*>/gi
  let out = ''
  let at = 0
  for (let m; (m = opening.exec(html)); ) {
    const end = html.indexOf('>', m.index)
    if (end === -1) break
    opening.lastIndex = end + 1
    // The number of a footnote is a link, not a part of the text before it.
    if (/\bfootnote-ref\b/.test(html.slice(m.index, end))) continue
    closing.lastIndex = end + 1
    const last = closing.exec(html)
    if (!last) break
    out += html.slice(at, m.index) + write(html.slice(end + 1, last.index))
    at = opening.lastIndex = closing.lastIndex
  }
  return out + html.slice(at)
}

/** HTML with its raised text written as plain text. */
export const raisedInHtml = (html) => replaceRaised(String(html), (s) => raised(withoutTags(s)))

/** Markdown with its raised text, as a tag or as `^9^`, written as plain text. */
export const raisedInMarkdown = (text) =>
  replaceRaised(
    String(text).replace(/(?<![[\\])\^([^\s^]+)\^/g, (_, s) => `<sup>${s}</sup>`),
    (s) => raised(withoutTags(s).replace(/[*_`]/g, '').replace(/\\([!-/:-@[-`{-~])/g, '$1'))
  )

const SHOWN = new Set(['text', 'code_inline', 'emoji'])

/** The text of a heading's tokens, with each piece of raised text given to `write`. */
function textOfTokens(tokens, write) {
  let text = ''
  let up = null // the raised text being read
  for (const t of tokens || []) {
    const open = t.type === 'sup_open' || (t.type === 'html_inline' && /^<sup[\s>]/i.test(t.content))
    const close = t.type === 'sup_close' || (t.type === 'html_inline' && /^<\/sup[\s>]/i.test(t.content))
    if (open && up === null) up = ''
    else if (close && up !== null) {
      text += write(up)
      up = null
    } else if (SHOWN.has(t.type)) {
      if (up === null) text += t.content
      else up += t.content
    }
  }
  return up === null ? text : text + write(up)
}

/** What markdown-it-anchor makes an anchor from. */
export const anchorText = (tokens) => textOfTokens(tokens, raisedInAnchor)

/** The page title that VitePress reads from the first heading. */
export function raisedTitle(md) {
  const render = md.renderer.render.bind(md.renderer)
  md.renderer.render = (tokens, options, env) => {
    const html = render(tokens, options, env)
    const h1 = tokens.findIndex((t) => t.tag === 'h1')
    if (env && h1 !== -1) env.title = textOfTokens(tokens[h1 + 1].children, raised).trim()
    return html
  }
}

/** A copy of a heading in the page, with its raised text written as plain text. */
export function raisedHeading(el) {
  if (!el.querySelector('sup:not(.footnote-ref)')) return el
  const copy = el.cloneNode(true)
  for (const sup of copy.querySelectorAll('sup:not(.footnote-ref)')) sup.replaceWith(raised(sup.textContent))
  return copy
}
