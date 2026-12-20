// mdbook markdown layer.
// VitePress uses markdown-it, so Owliki's markdown-it plugins run here
// directly. `applyMarkdown(md, opts)` is called from the VitePress `markdown.config`
// hook. Each plugin is small and independently toggleable.
import attrs from 'markdown-it-attrs'
import multimdTable from 'markdown-it-multimd-table'
import mark from 'markdown-it-mark'
import sub from 'markdown-it-sub'
import sup from 'markdown-it-sup'
import footnote from 'markdown-it-footnote'
import taskLists from 'markdown-it-task-lists'
import { owlikiLinks, mountFromPath } from './owliki-links.mjs'
import { readmeLinks } from './readme-links.mjs'
import { owlikiImages } from './owliki-images.mjs'
import { owlikiEmbeds } from './owliki-embeds.mjs'
import { collapsible } from './collapsible.mjs'
import { tabset } from './tabset.mjs'
import { cardGrid } from './card-grid.mjs'
import { diagrams } from './diagrams.mjs'
import { raisedTitle } from '../raised.mjs'
import { codeSpans } from './code-spans.mjs'
import { codeCitation } from './code-citation.mjs'
import { tableAttrs } from './table-attrs.mjs'
import { attrsOptions } from './attributes.mjs'

export function applyMarkdown(md, opts = {}) {
  md.use(codeSpans) // `code` after a mark that is never closed

  // Community plugins matching the wiki renderer's syntax.
  md.use(attrs, attrsOptions) // {.is-info} {width=800 align=right} …
  md.use(multimdTable, { multiline: true, rowspan: true, headerless: true }) // ^^ ||| headerless tables

  // markdown-it-attrs' table transform reads token.meta.colsnum; multimd-table
  // tokens can have a null meta, which crashes it. Ensure every block token has
  // a meta object before curly_attributes runs.
  md.core.ruler.before('curly_attributes', 'mdbook_ensure_meta', (state) => {
    for (const t of state.tokens) if (t.meta == null) t.meta = {}
    return false
  })
  // Prose written for other renderers often ends a line or heading with a bare
  // `{word}` — an API path like `GET /x/{id}`, a template placeholder like
  // `{recordingId}`, etc. markdown-it-attrs turns those into empty-valued HTML
  // attributes (`{id}` -> id=""), and duplicate empty `id`s crash VitePress's
  // anchor uniqueness check. Real mdbook attrs (`{.foo}`, `{#bar}`, `{k=v}`)
  // always carry a non-empty value, so dropping empty-valued attributes right
  // after curly_attributes removes the accidental ones and keeps the intended.
  md.core.ruler.after('curly_attributes', 'mdbook_drop_empty_attrs', (state) => {
    // `alt` is legitimately empty on `![](x)` images and is required by the
    // image renderer, so it is never dropped; every other empty-valued attribute
    // is an accidental `{word}` artifact.
    const clean = (tok) => {
      if (tok.attrs) tok.attrs = tok.attrs.filter(([k, v]) => v !== '' || k === 'alt')
      if (tok.children) for (const c of tok.children) clean(c)
    }
    for (const t of state.tokens) clean(t)
    return false
  })

  md.use(tableAttrs) // attach an orphaned `{.dense}`/`{…}` after a multimd table to the table
  md.use(mark) // ==highlight==
  md.use(sub) // H~2~O
  md.use(sup) // x^2^
  md.use(raisedTitle) // 10^9^ in a heading -> 10⁹ in the page title
  md.use(footnote) // [^1]
  md.use(taskLists, { label: false })

  // Owliki-specific "smart text".
  md.use(owlikiEmbeds) // {{def:…}} {{csc:…}} {{vsc:…}} -> Vue-safe inline code
  md.use(collapsible) // +++ Title … +++  ->  <details>
  md.use(tabset) // ## {.tabset} + ### tabs  ->  pure-CSS tabs
  md.use(cardGrid) // list {.card-grid}  ->  card grid with cover/title/desc/buttons
  md.use(diagrams, opts) // ```drawio ```plantuml ```mermaid
  md.use(codeCitation) // ```43:58:path/File.java -> highlighted java + a file caption
  md.use(owlikiLinks, opts) // [t](page:slug) [t](cs:code) [t](vs:code) [t](concept:cs|code)
  md.use(readmeLinks) // [t](x/README.md) -> the folder page, not a missing x/README
  md.use(owlikiImages, opts) // ![](files/<pageId>/<file>)

  for (const p of opts.extraPlugins || []) md.use(p, opts)

  // Make inline code Vue-safe: `{{ … }}` inside backticks must not be parsed as
  // interpolation. VitePress marks fenced code v-pre but not inline code.
  const escapeHtml = md.utils.escapeHtml
  md.renderer.rules.code_inline = (tokens, idx) => {
    const t = tokens[idx]
    const cls = t.attrGet('class')
    return `<code v-pre${cls ? ` class="${cls}"` : ''}>${escapeHtml(t.content)}</code>`
  }
}

export { owlikiLinks, owlikiImages, readmeLinks, mountFromPath, collapsible, cardGrid }
