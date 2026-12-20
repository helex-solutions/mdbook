// markdown-it-attrs can't attach a `{.class #id key=val}` block that sits on its
// own line after a multi-column (multimd) table — the multimd table token has a
// different shape, so the curly block is left as a literal paragraph. This rule
// runs after markdown-it-attrs, finds such an orphaned `{…}` paragraph immediately
// after a table, and applies it to the table element instead (then drops the
// paragraph). This is what makes `{.dense}` (and other attrs) work on tables, so
// they render the same as in the wiki. See docs/owliki-compatibility.md §7.1.
import { ALLOWED_ATTRIBUTES } from './attributes.mjs'

const CURLY_ONLY = /^\s*(\{[.#][^}]*\})\s*$/

function applyCurly(token, curly) {
  const inner = curly.slice(1, -1).trim() // drop the surrounding { }
  for (const part of inner.split(/\s+/)) {
    if (!part) continue
    if (part.startsWith('.')) {
      const cls = token.attrGet('class')
      token.attrSet('class', cls ? `${cls} ${part.slice(1)}` : part.slice(1))
    } else if (part.startsWith('#')) {
      token.attrSet('id', part.slice(1))
    } else if (part.includes('=')) {
      const eq = part.indexOf('=')
      const name = part.slice(0, eq)
      if (ALLOWED_ATTRIBUTES.includes(name)) token.attrSet(name, part.slice(eq + 1).replace(/^["']|["']$/g, ''))
    }
  }
}

export function tableAttrs(md) {
  // VitePress overrides the table renderer to emit a fixed `<table tabindex="0">`,
  // which drops any class we attach to the table token. mdbook's markdown `config`
  // hook runs last, so re-render tables from their own attrs while preserving the
  // accessibility tabindex VitePress adds.
  md.renderer.rules.table_open = (tokens, idx, options, _env, self) => {
    const token = tokens[idx]
    if (token.attrIndex('tabindex') < 0) token.attrSet('tabindex', '0')
    return self.renderToken(tokens, idx, options)
  }

  // markdown-it-attrs also does `{colspan=2}` in a cell: after a table it hides
  // the cells a span covers, counting from the header. multimd-table has already
  // merged a `||` or `^^` cell and dropped the cells it covers, so attrs then
  // hides real cells, the merged one included (`| a | b ||` lost `b`). Keep the
  // spans multimd-table made out of attrs' sight and put them back after it;
  // before curly_attributes, any span on a cell is multimd-table's. VitePress
  // registers markdown-it-attrs a second time, after mdbook's, so they go back
  // at the very end of the chain, past both.
  const SPANS = ['colspan', 'rowspan']
  md.core.ruler.before('curly_attributes', 'mdbook_stash_table_spans', (state) => {
    for (const t of state.tokens) {
      if ((t.type !== 'td_open' && t.type !== 'th_open') || !t.attrs) continue
      const spans = t.attrs.filter(([k]) => SPANS.includes(k))
      if (!spans.length) continue
      t.meta = { ...t.meta, mdbookSpans: spans }
      t.attrs = t.attrs.filter(([k]) => !SPANS.includes(k))
    }
    return false
  })
  md.core.ruler.push('mdbook_restore_table_spans', (state) => {
    for (const t of state.tokens) {
      const spans = t.meta?.mdbookSpans
      if (!spans) continue
      for (const [k, v] of spans) if (t.attrIndex(k) < 0) t.attrSet(k, v)
      delete t.meta.mdbookSpans
    }
    return false
  })

  md.core.ruler.after('curly_attributes', 'mdbook_table_attrs', (state) => {
    const t = state.tokens
    for (let i = 0; i < t.length - 2; i++) {
      if (
        t[i].type === 'paragraph_open' &&
        t[i + 1].type === 'inline' &&
        t[i + 2].type === 'paragraph_close' &&
        t[i - 1]?.type === 'table_close'
      ) {
        const m = CURLY_ONLY.exec(t[i + 1].content)
        if (!m) continue
        let k = i - 1
        while (k >= 0 && t[k].type !== 'table_open') k--
        if (k < 0) continue
        applyCurly(t[k], m[1])
        t.splice(i, 3) // remove the orphaned paragraph
        i--
      }
    }
    return false
  })
}
