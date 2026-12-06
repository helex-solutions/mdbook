// math: formulas written as TeX.
//
//   The area is $\pi r^2$.            inline
//
//   $$                                on lines of their own: displayed
//   \int_0^1 x^2 \, dx = \frac{1}{3}
//   $$
//
// Formulas are typeset while the site is built, so the page carries finished
// HTML (with MathML beside it for screen readers): nothing is computed in the
// reader's browser, and the formula reaches search, print and the PDF export.
//
// A dollar sign is a formula only when it hugs its content: `$x$` is math,
// "from $5 to $10" is not. Write `\$` for a dollar sign that would otherwise
// pair up. Formulas inside code are left alone.
//
// A formula KaTeX cannot read is shown in red with the reason as its tooltip,
// and reported once in the build log.
import katex from 'katex'

// Staging escapes `<Tag` and `{{ }}` in prose so Vue does not trip on them;
// inside a formula those are TeX, so the escapes are undone before typesetting.
const unescape = (s) =>
  s
    .replace(/&#123;/g, '{')
    .replace(/&#125;/g, '}')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')

export function typeset(tex, display, macros = {}, onError = () => {}) {
  const src = unescape(tex).trim()
  let html
  try {
    html = katex.renderToString(src, { displayMode: display, throwOnError: true, strict: 'ignore', macros: { ...macros } })
  } catch (e) {
    onError(String(e?.message || e).replace(/^KaTeX parse error:\s*/, ''), src)
    html = katex.renderToString(src, { displayMode: display, throwOnError: false, strict: 'ignore', macros: { ...macros } })
  }
  // v-pre: TeX braces come back in KaTeX's annotation, and Vue must not read them.
  return display
    ? `<div class="mdbook-math is-display" v-pre>${html}</div>\n`
    : `<span class="mdbook-math" v-pre>${html}</span>`
}

// Inline: $…$ on one paragraph line run.
function inlineRule(state, silent) {
  const src = state.src
  const start = state.pos
  if (src.charCodeAt(start) !== 0x24 /* $ */) return false
  if (src.charCodeAt(start + 1) === 0x24) return false
  const first = src[start + 1]
  if (!first || /\s/.test(first)) return false
  let end = start + 1
  for (;;) {
    end = src.indexOf('$', end)
    if (end === -1 || end >= state.posMax) return false
    // An odd run of backslashes before it means this dollar is escaped.
    let slashes = 0
    while (src[end - 1 - slashes] === '\\') slashes++
    if (slashes % 2 === 0) break
    end++
  }
  if (/\s/.test(src[end - 1])) return false
  if (/[0-9]/.test(src[end + 1] || '')) return false
  const content = src.slice(start + 1, end)
  // A backtick means the run crosses inline code: that is prose, not a formula.
  if (!content.trim() || content.includes('`') || /\n\s*\n/.test(content)) return false
  if (!silent) {
    const token = state.push('mdbook_math_inline', 'span', 0)
    token.content = content
  }
  state.pos = end + 1
  return true
}

// Display: a block that opens with $$ and closes with $$ at the end of a line.
function blockRule(state, startLine, endLine, silent) {
  let pos = state.bMarks[startLine] + state.tShift[startLine]
  const max = state.eMarks[startLine]
  if (state.sCount[startLine] - state.blkIndent >= 4) return false
  if (state.src.slice(pos, pos + 2) !== '$$') return false
  pos += 2
  let firstLine = state.src.slice(pos, max)
  let lastLine = ''
  let next = startLine
  let found = false
  if (firstLine.trim().endsWith('$$')) {
    firstLine = firstLine.trim().slice(0, -2)
    found = true
  }
  while (!found) {
    next++
    if (next >= endLine) return false // never closed: not a formula
    const line = state.src.slice(state.bMarks[next] + state.tShift[next], state.eMarks[next])
    if (line.trim().endsWith('$$')) {
      lastLine = line.slice(0, line.lastIndexOf('$$'))
      found = true
    }
  }
  if (silent) return true
  const middle = next > startLine + 1 ? state.getLines(startLine + 1, next, state.tShift[startLine], true) : ''
  const token = state.push('mdbook_math_block', 'div', 0)
  token.block = true
  token.content = [firstLine, middle, lastLine].filter((s) => s && s.trim()).join('\n')
  token.map = [startLine, next + 1]
  state.line = next + 1
  return true
}

export default {
  name: 'math',

  markdown(md, ctx = {}) {
    const macros = ctx.options?.macros && typeof ctx.options.macros === 'object' ? ctx.options.macros : {}
    const warn = typeof ctx.warn === 'function' ? ctx.warn : (m) => console.warn(m)
    const seen = new Set()
    const onError = (message, tex) => {
      const key = `${tex}\0${message}`
      if (seen.has(key)) return
      seen.add(key)
      warn(`math: a formula did not resolve — ${message}: ${tex.length > 60 ? tex.slice(0, 57) + '…' : tex}`)
    }
    md.inline.ruler.after('escape', 'mdbook_math_inline', inlineRule)
    md.block.ruler.after('blockquote', 'mdbook_math_block', blockRule, {
      alt: ['paragraph', 'reference', 'blockquote', 'list']
    })
    md.renderer.rules.mdbook_math_inline = (tokens, idx) => typeset(tokens[idx].content, false, macros, onError)
    md.renderer.rules.mdbook_math_block = (tokens, idx) => typeset(tokens[idx].content, true, macros, onError)
  },

  theme: './theme.mjs'
}
