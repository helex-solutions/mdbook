# Preview mode, hidden data and variables — design

Status: **proposed** — design only, nothing implemented yet. This document specifies three
things that arrive together:

1. **Preview mode** — rendering one Markdown string inside a host application, with the same
   markdown-it pipeline a site build uses, as an npm export and a web component.
2. **Two Markdown tokens** — `{{obf:LABEL}}` for hidden data and `$<uuid>` for variables —
   rendered in both preview and site builds.
3. **Drawing standards** — which diagram formats a reviewer redraws into, and how each one is
   rendered without contacting a server nobody chose.

The first host is the HealthBeat/EMR React micro-frontends. There, documents uploaded in many
formats are converted to Markdown and a reviewer compares the original with the converted
text side by side: original on one side, this preview (with a Markdown editor) on the other.
A saved correction becomes a new version of the document in the host's document module. The
wider platform contract — virus vault, conversion, the variable registry, the `$resolve` API,
and the host widgets that wrap this component — lives in the platform specs. This document is
the mdbook-level contract the implementation follows. mdbook neither stores documents nor
resolves anything: it renders, and it calls a function the host gives it.

## Goals and non-goals

**Goals**

- **One renderer.** A preview of a Markdown string looks like that string would look as a page
  of a site built by mdbook. "The same" is defined precisely in §1.2.
- **Untrusted input is safe.** Preview input is machine-converted text from uploaded files.
  No script, event handler or `javascript:` URL in it ever runs, and nothing in it makes the
  viewer's browser contact a host the host application did not configure.
- **Hidden data stays hidden.** A `{{obf:…}}` token carries no value. It is never resolved, in
  any mode, by anyone.
- **Variables resolve only in the host's context.** mdbook never holds a variable value
  outside the DOM of one preview element. A value never reaches a static build, a search
  index, a PDF export or `renderMarkdown`'s return value.
- **Scroll sync.** Block elements carry their source line, so an editor and the preview can
  follow each other.
- A site that contains no tokens builds byte-for-byte as it does today, apart from the
  stylesheet that adds the chip styles.

**Non-goals**

- No editor. The host brings its own Markdown editor. mdbook renders and reports lines.
- No storage, no versioning and no variable registry. Those belong to the host's document
  module.
- No automatic redrawing of drawings in source documents. Images stay images (§4).
- Site plugins (`math`, `quiz`, …) do not run in preview in v1 (§1.2).

## 1. Preview mode

### 1.1 Deliverables

Two package exports, added to `package.json` `exports` beside `.`, `./vitepress` and
`./theme`:

| Export | Module | What it is | Needs a DOM |
|---|---|---|---|
| `./preview` | `src/preview/index.mjs` | `renderMarkdown(markdown, options)`: a synchronous, pure function returning HTML and metadata | Only for sanitising (see §1.5); it works in Node with a supplied `window` |
| `./preview-element` | `src/preview/element.mjs` | Defines the `<mdbook-preview>` custom element on import, unless the tag is already defined | Yes |

The preview modules import nothing from `vitepress`, `node:*`, `src/build.mjs`,
`src/config.mjs` or any plugin folder. A unit test (A-21) bundles `./preview` for the browser
and fails if one of those appears in the module graph. Mermaid is loaded lazily, as a
separate chunk, only when a document contains a ```` ```mermaid ```` fence.

#### `renderMarkdown(markdown, options) → result`

```js
import { renderMarkdown } from '<package>/preview'

const { html, meta } = renderMarkdown(markdownText, {
  locale: 'en',                      // UI strings of chips and notes; default 'en'
  variableLabels: { '3fa85f64-…': 'Patient name' },   // id → label; optional
  assetResolver: (ref, { kind }) => url | null,       // optional, synchronous (§1.4)
  linkResolver: (ref) => url | null,                  // optional: page:/cs:/vs:/concept: links
  diagrams: { plantumlServer: null, drawioViewer: null },  // §1.4, both off by default
  sourceLines: true,                 // data-source-line attributes (§1.6); default true
  window                             // optional: a DOM window for sanitising outside a browser
})
```

`result.html` is a sanitised HTML string (§1.5) for the body of one article. `result.meta` is:

| Field | Content |
|---|---|
| `variables` | The distinct variable ids in document order, e.g. `['3fa85f64-5717-4562-b3fc-2c963f66afa6']` |
| `hiddenLabels` | The distinct `{{obf:…}}` labels in document order, e.g. `['PERSON-2', 'ADDRESS-1']` |
| `headings` | `[{ level, text, id, line }]` — `text` holds labels for tokens; `id` is computed from text and code only, so tokens contribute nothing to it (§2.5) |
| `diagrams` | `{ mermaid, plantuml, drawio }` counts, and `plantumlRendered: boolean` |
| `warnings` | `[{ line, code, message }]` — e.g. `PLANTUML_NO_SERVER`, `ASSET_UNRESOLVED`, `REMOTE_IMAGE_BLOCKED` |
| `lineCount` | The number of lines of the input, for scroll mapping |

`renderMarkdown` takes **no resolver** and never sees a variable value. Its output depends
only on its arguments, so the same arguments give the same HTML. This is what makes the
no-leak rules in §2 testable: whatever `renderMarkdown` returns can be stored, cached or logged
by a host without exposing a value.

#### `<mdbook-preview>`

A framework-neutral custom element with an open shadow root. The skin stylesheet is adopted
into the shadow root, so host styles do not leak in and preview styles do not leak out.

| Name | Attribute | Property | Type | Meaning |
|---|---|---|---|---|
| markdown | `markdown` | `markdown` | string | The text to render. Large documents should be set as a property. |
| locale | `locale` | `locale` | string (BCP 47) | UI strings of chips and notes. Falls back to `en`. |
| skin | `skin` | `skin` | `default` \| `ocean` \| `paper` \| `helex` \| `taltech` | The site skin used for the article styles. Default `default`. |
| assetResolver | — | `assetResolver` | function | As in `renderMarkdown` (§1.4). |
| linkResolver | — | `linkResolver` | function | As in `renderMarkdown`. |
| variableLabels | — | `variableLabels` | object id → label | Labels for variable chips. |
| variableResolver | — | `variableResolver` | async function | Host-provided resolver (§2.4). Unset means variables show labels. |
| diagrams | — | `diagrams` | `{ plantumlServer, drawioViewer }` | §1.4. Both off by default. |
| printVariables | `print-variables` | `printVariables` | `shown` \| `labels` | What prints for a variable (§2.6). Default `shown`. |
| debounce | `debounce` | `debounce` | number (ms) | Input debounce. Default `250`, minimum `0`. |

| Method / event | Detail |
|---|---|
| `scrollToLine(line)` | Scrolls so the block whose `data-source-line` is the greatest value ≤ `line` is at the top. |
| event `mdbook-preview-rendered` | `detail: { meta, durationMs }` after each render (before variables resolve). |
| event `mdbook-preview-variables` | `detail: { resolved: n, unresolved: n, error: null \| string }` after each resolver call. |
| event `mdbook-preview-scroll` | `detail: { line }` — the source line of the topmost visible block, throttled to one event per animation frame. |

A property change to `markdown`, `locale`, `variableLabels`, `assetResolver`, `linkResolver` or
`diagrams` schedules a re-render after `debounce` ms. Changes inside that window coalesce into
one render. A re-render keeps the reader in place: the element records the topmost visible
`data-source-line` before swapping the content and scrolls back to it afterwards.

### 1.2 "The same pipeline"

A site build does not render Markdown straight through markdown-it. Before markdown-it runs,
staging rewrites each page (`src/build.mjs`): plugin `content()` hooks, Owliki
`{{drawio:name}}` expansion (`src/ingest/drawio.mjs`) and the Vue-safety hardening in
`src/ingest/sanitize.mjs`. Preview has no staging step, so "the same pipeline" means exactly
this:

| Stage | Site build | Preview |
|---|---|---|
| markdown-it setup | `applyMarkdown(md, opts)` (`src/markdown/index.mjs`) | The same `applyMarkdown`, with the same markdown-it options (`html: true`, `linkify`, `typographer` as VitePress sets them) |
| Owliki smart text, tables, callouts, tabsets, collapsibles, card grids, footnotes, task lists | markdown-it rules | The same rules |
| Tokens `{{obf:…}}` and `$<uuid>` | Core markdown-it rules (§2) | The same rules |
| Mermaid | Client-side, `mermaidOptions()` from `src/theme/mermaid.mjs` | The same options (`securityLevel: 'strict'`, `htmlLabels: false`), loaded lazily |
| PlantUML | `diagrams.plantumlServer` from `.mdbook/config.yml` | Only `options.diagrams.plantumlServer` from the host (§1.4) |
| `{{drawio:name}}` | Expanded during staging against exported attachments | Recognised by a preview-only inline rule and resolved by `assetResolver(name, { kind: 'drawio' })` |
| `files/…` and relative images | Attachment pipeline | `assetResolver(ref, { kind: 'image' })` |
| `page:`/`cs:`/`vs:`/`concept:` links | Site link index | `linkResolver(ref)`; without one, the link text renders as plain text with class `mdbook-link-unresolved` |
| Vue-safety (`v-pre`, `&#123;` escapes, `<Tag` escapes) | Needed: VitePress compiles pages as Vue templates | Not applied: preview HTML is never compiled as a template. Unknown tags are removed by the sanitiser instead (§1.5) |
| Plugin hooks | `content`, `markdown`, `pages`, `staged`, `serve` | None in v1. A plugin's syntax renders as plain Markdown |
| VitePress's own markdown-it layer: heading anchors | `id` from VitePress's `slugify` (`@mdit-vue/shared`) plus an `a.header-anchor` link | The same `slugify` and the same anchor markup, imported from `@mdit-vue/shared` (no `vitepress` import) |
| VitePress: `:::` custom containers and GitHub-style alerts | VitePress container plugin | Replicated with `markdown-it-container`, with the same class names and titles |
| VitePress: emoji shortcodes | `markdown-it-emoji` | The same plugin |
| VitePress: Shiki highlighting, line numbers | Highlighted `<div class="language-x"><pre class="shiki">…` | **Differs**: plain `<pre><code class="language-x">`. Shiki is too large for an embedded preview. |
| VitePress: `[[toc]]`, code groups (`::: code-group`) | Rendered | **Differs**: `[[toc]]` is plain text, and a code group renders as consecutive fences |
| `breaks` (single newline → `<br>`) | `bundle.breaks` | Option `breaks`, default `false`, so a host previewing Owliki-format text can match its site |
| Sanitising | None (site authors are trusted) | Always (§1.5) |

Two rules keep these from drifting:

- Every markdown-it rule lives in `src/markdown/`, is registered only by `applyMarkdown`, and is
  shared. `src/preview/` adds the preview-only rules (`drawio` macro, source lines) through
  `applyMarkdown`'s existing `extraPlugins` option, never by patching shared rules.
- A shared fixture, `test/fixtures/preview/parity.md`, is rendered both ways (A-22). It uses
  every construct in the table above except those marked **Differs**, plus one ```` ```js ````
  fence. Before comparing, the test applies exactly these normalisations:
  1. Remove `data-source-line` and `data-source-line-end`.
  2. Remove `v-pre`.
  3. Strip the `mdp-` prefix from ids and from `#` links.
  4. Replace every `src` and resolved `href` of an asset with its source reference.
  5. Replace every code block, in either form, by `<pre>` + its text content.

### 1.3 Data flow

```
host (React MFE)                          <mdbook-preview>                     host server
 ─ markdown, labels, resolvers ──►  renderMarkdown()  (sync, no values)
                                     sanitise → shadow DOM
                                     mermaid (lazy, local)
                                     meta.variables ─► variableResolver(ids) ──► $resolve (host API)
                                     ◄── { id: value } ────────────────────────── (access-checked, audited)
                                     chip.textContent = value
```

The arrow to the host server is the host's code. mdbook only calls the function it was given.

### 1.4 Diagrams, images and network posture

**Preview makes no network request of its own**, except to URLs that the host returned from
`assetResolver` or configured in `diagrams`. Concretely:

- **Mermaid** renders in the browser. No network.
- **PlantUML** renders only when `options.diagrams.plantumlServer` is set by the host. The
  site's `.mdbook/config.yml` is never read in preview. When it is set, the `<img>` points at
  `{server}/svg/{encoded}` exactly as `src/markdown/diagrams.mjs` does for a site build. A
  server whose hostname is `plantuml.com` or ends in `.plantuml.com` is refused: it is treated
  as unset and a `PLANTUML_PUBLIC_REFUSED` warning is added. When unset or refused, the fence
  renders as its source in a `<pre>`, preceded by a note, "PlantUML diagram not rendered: no
  diagram server is configured", and **no request is made**. Source text sent to a configured
  server contains tokens only as typed (`{{obf:LABEL}}`, `$<uuid>`), never a value.
- **draw.io** has two forms:
  - The `{{drawio:name}}` macro and image references to `.drawio.svg` / `.drawio.png` exports
    render as `<img>` from `assetResolver(…, { kind: 'drawio' })`.
  - A bare `.drawio` (XML) asset renders interactively only when `options.diagrams.drawioViewer`
    is set: the URL of a **self-hosted** copy of the draw.io viewer script. The element loads
    that script once and renders the diagram read-only (no editing, no links followed, no
    external fonts). Without a viewer, or for a hostname under `diagrams.net`, `draw.io` or
    `jgraph.com`, the element shows the exported image when the resolver has one. Otherwise it
    shows a note, "draw.io diagram: viewer not configured", with the file name.
  - The existing ```` ```drawio ```` fence (base64 SVG) renders as today, as a `data:` image.
- **Images**: `![alt](ref)` and `<img src>` are rewritten to `assetResolver(ref, { kind: 'image' })`.
  - A resolver result must be `https:`, same-origin, `blob:` or `data:image/(png|jpeg|gif|webp|svg+xml)`.
    Anything else is treated as `null`.
  - `null` renders a placeholder box with the alt text and an `ASSET_UNRESOLVED` warning.
  - An absolute `http(s)` image URL written in the Markdown is **not** loaded. It renders as the
    same placeholder with `REMOTE_IMAGE_BLOCKED`, because a converted document could carry a
    tracking pixel.
  - Links (`<a href>`) to absolute URLs stay links, with `rel="noopener noreferrer"` and
    `target="_blank"`.

### 1.5 Sanitising

Preview input is untrusted. markdown-it runs with `html: true`, as in the site build, so
authored `<details>`, `<br>`, `<sup>` and tables render the same. Raw HTML,
`markdown-it-attrs` `{…}` attributes (configured with `allowedAttributes: []`, which allows
every attribute) and diagram output all pass through one sanitiser before anything reaches the
DOM. The sanitiser is DOMPurify, with this allow-list:

- **Elements**: the `HTML_TAGS` set of `src/ingest/sanitize.mjs`, minus `script style iframe
  object embed form input button select option optgroup textarea link meta base head html body
  title noscript template slot dialog canvas audio video source track param frame frameset
  math svg`. Two additions:
  - `input` only as `type="checkbox" disabled`, for task lists.
  - Mermaid SVG is inserted after its own DOMPurify pass, never from Markdown.
- **Attributes**: `class id href src alt title width height align colspan rowspan start
  open lang dir role aria-* data-source-line data-source-line-end data-var-id data-var-state
  data-var-label data-obf-label data-src checked disabled`. The `data-var-*` and `data-obf-label`
  attributes are kept only on chips the token rules emit; on any other element they are removed. `on*` attributes and `style` are removed.
  `id` values are prefixed with `mdp-` so they cannot clobber host globals.
- **URLs**: `href` allows `https:`, `http:`, `mailto:`, `tel:`, `#…` and relative references.
  `src` allows only the results of §1.4. `javascript:`, `vbscript:`, `data:` (other than the
  image types above) and `file:` are removed with their attribute.
- **Text**: resolved variable values are written with `textContent`, never parsed as HTML.

In Node (tests, server-side rendering by a host), `renderMarkdown` needs a `window` option, for
example from `linkedom`. Without one outside a browser it throws `PREVIEW_NO_DOM` rather than
returning unsanitised HTML.

### 1.6 Source lines

With `sourceLines: true` (the default in preview, never in a site build), every block-level
opening tag whose markdown-it token has a `map` gets two attributes:

- `data-source-line` — the 1-based first line of the block in the input string.
- `data-source-line-end` — its last line.

This covers paragraphs, headings, list items, blockquotes, tables and their rows, fences,
diagram wrappers, collapsibles, tabsets and callouts. Front matter at the top of the input is
skipped and counted, so the numbers always refer to the string the editor holds.

### 1.7 Performance

Measured on the reference machine: a 4-core / 8-thread x86-64 laptop CPU of 2021 or newer
(or an Apple M1 or newer), 16 GB RAM, current stable Chrome, no CPU throttling, one preview
on the page.

The reference document is `test/fixtures/preview/twenty-pages.md`, committed with the
implementation: about 10,000 words and 70 KB, with 40 headings, 12 tables (one of 200 rows),
3 Mermaid diagrams, 1 PlantUML fence, 10 images, 150 `{{obf:…}}` and 60 `$<uuid>` tokens.

| Measure | Target |
|---|---|
| `renderMarkdown` of the reference document (median of 20 runs after 3 warm-ups) | ≤ 60 ms |
| Re-render after an edit, from the end of the debounce to a painted DOM, Mermaid unchanged (median of 20) | ≤ 150 ms |
| First render including loading the Mermaid chunk and drawing 3 diagrams | ≤ 1,500 ms |
| A Mermaid diagram whose source did not change | Not re-rendered (cached by source text) |
| Input debounce | 250 ms default |
| `./preview` + `./preview-element` bundle, minified + gzip, Mermaid excluded | ≤ 200 KB |

`npm run bench:preview` prints the first three figures, and the S4 run records them (A-19).

## 2. Hidden data and variable tokens

### 2.1 The tokens (normative)

This table is shared, unchanged in meaning, by every spec that uses these tokens.

| Token | Syntax | Meaning | Rendered without context | Rendered with a resolver |
|---|---|---|---|---|
| Hidden data | `{{obf:LABEL}}` where LABEL matches `[A-Z][A-Z-]*(-[0-9]+)?` (e.g. `PERSON-2`, `ADDRESS-1`, `PHONE-1`, `DOB-2`) | A value was removed. The Markdown holds no value and no reference that resolves to it. | A masked chip showing LABEL | The same masked chip — never resolved |
| Variable | `$` followed by a lowercase canonical UUID (`$[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}`), not preceded by a backslash or a word character | A value registered in a context (e.g. one HealthBeat application) | A variable chip showing the label the host gives for the id, else "variable" | The resolved value, marked as a variable |

- `\$` escapes a literal dollar. Tokens are not recognised inside code spans or fenced code blocks.
- Variable ids are random (UUID v4), never derived from the value or from patient data.
- Values are resolved only on the server, in the context that registered the variable, for a
  caller the context owner allows. They are never written into an mdbook static build, a
  search index (mdbook local search, doc.document_text) or a request to an AI provider.
- The Markdown never holds cleartext of an obf value or a variable value.

### 2.2 Parsing rules

Both tokens are **core** markdown-it inline rules in `src/markdown/tokens.mjs`, registered by
`applyMarkdown` in every site build and every preview. They are not a plugin, and there is no
switch, because:

- A document must look the same wherever it is rendered. With a switch, a site without it
  would show raw tokens.
- The no-leak rules in §2.5 must not depend on a site's configuration.
- Plugins "import nothing from `src/`" (`src/plugins.mjs`), but the preview export must
  contain these rules.

The rules, in order of precedence:

1. **Code wins.** markdown-it's block rules consume fenced and indented code, and its
   `backticks` rule consumes code spans, before any inline rule sees their text. Diagram fences
   (```` ```mermaid ````, ```` ```plantuml ````, ```` ```drawio ````) are fences too. A token
   inside them is text of the diagram source, rendered as written.
2. **Escapes.** markdown-it's `escape` rule fires at a backslash and consumes it together
   with the next ASCII punctuation character, so `\$` becomes a literal `$` and `\{` a literal
   `{`. The `$` or `{` after a backslash is therefore never a position where another inline
   rule starts, even though the token rules are registered **before** `escape` (rules 3–4).
   So `\$3fa85f64-…` is plain text. In `\{{obf:PERSON-2}}`, the second `{` is followed by
   `o`, so neither `mdbook_obf` nor `owliki_braces` matches there; it is plain text too.
3. **Hidden data** (`mdbook_obf`, registered with `md.inline.ruler.before('owliki_braces', …)`
   — `owliki_braces` itself sits before `escape`, see `src/markdown/owliki-embeds.mjs`)
   matches exactly `{{obf:` + LABEL + `}}`:
   - No whitespace inside the braces, and LABEL is case-sensitive.
   - Anything else that starts with `{{` (`{{obf:person}}`, `{{ obf:PERSON-2 }}`,
     `{{obf:}}`) is left to `owliki_braces`, which shows it literally as inline code, as for
     any unknown `{{…}}` today.
4. **Variable** (`mdbook_var`, registered with `md.inline.ruler.before('escape', …)`) matches
   `$` + 36 characters in the canonical pattern of the token table, and nothing else:
   - The character before `$` (read from the source) is not a backslash and not a word
     character (`[A-Za-z0-9_]`). So `abc$3fa8…` and `US$3fa8…` stay text.
   - Uppercase hex, missing hyphens, a 35-character id, or braces (`${…}`) stay text.
   - What follows the 36th character is not checked, as the contract defines no right
     boundary. `$<uuid>0` is a chip followed by the text `0`. Open question 3 asks whether to
     add one.
   Plugins are applied through `extraPlugins` after every core rule, and the `math` plugin
   anchors its inline rule with `after('escape')`. `mdbook_var` sits before `escape`, so it runs
   before math, whatever order the two are registered in. A `$` consumed by a variable
   never opens or closes a `math` formula. With `math` on,
   `Pay $3fa85f64-5717-4562-b3fc-2c963f66afa6 by $5` renders one variable chip and no formula.
5. **Where tokens render.** In text, emphasis, links, headings, table cells and list items,
   tokens render as chips (§2.3). In places where only text is allowed (image `alt`, link
   `title`), a token becomes text: the LABEL for hidden data, and the variable's label (or
   "variable") for a variable. It is never resolved there. Tokens in a link destination or
   an image source are not recognised.

**Site build staging.** `neutralizeProse` in `src/ingest/sanitize.mjs` escapes every `{{…}}`
except `def|csc|vsc` to `&#123;&#123;…`, which would turn a hidden-data token into literal
text before markdown-it sees it. Its exemption becomes `def|csc|vsc|obf:LABEL`, for the exact
token form only. A chip's HTML contains no `{{`, so it stays Vue-safe. `$<uuid>` needs no
staging change.

### 2.3 Rendering

Hidden data:

```html
<span class="mdbook-obf" data-obf-label="PERSON-2"><span aria-hidden="true">PERSON-2</span><span class="mdbook-sr">Hidden data: PERSON-2</span></span>
```

Variable, as `renderMarkdown` and a site build emit it:

```html
<span class="mdbook-var" data-var-id="3fa85f64-5717-4562-b3fc-2c963f66afa6" data-var-state="label" data-var-label="Patient name"><span class="mdbook-var-text" aria-hidden="true">Patient name</span><span class="mdbook-sr">Variable: Patient name, value not shown</span></span>
```

- The label is `variableLabels[id]` when given, else the localised word "variable". A site
  build has no labels and always shows "variable".
- `data-var-state` is `label` (not resolved), `resolved` or `unresolved` (the resolver
  answered without a value for this id, or failed). After resolution, `mdbook-var-text`
  holds the value, and the screen-reader text becomes "`<value>` (variable: Patient name)".
- Chips are not distinguished by colour alone. Hidden data is a solid-bordered chip with a
  struck-through eye icon drawn in CSS. A variable is a dashed-bordered chip. Text contrast is
  at least 4.5:1 in every skin. In `forced-colors` mode the borders use `CanvasText`.
- `.mdbook-sr` is visually hidden but read by screen readers. The UI strings "Hidden data",
  "Variable", "value not shown" and "variable" ship for `en` and `et`, fall back to `en`, and
  a host may override them through a `strings` property/option.

### 2.4 Resolving variables (preview only)

- `variableResolver(ids, { signal }) → Promise<{ [id]: string | null }>`, provided by the
  host. The host's implementation calls its own server, which checks access and audits. mdbook
  calls it **once per render** with the distinct ids of `meta.variables` that are not already
  cached in this element, in one batch.
- Hidden-data labels are never passed to it, and the element never calls it for anything but
  `meta.variables` ids.
- A value is written with `textContent` into that id's chips, with `data-var-state="resolved"`.
  A `null`, a missing id, a non-string, a rejection or no answer within 5 s (the `signal`
  aborts) leaves the chips showing labels with `data-var-state="unresolved"`. The element then
  emits `mdbook-preview-variables` with the error. The document still renders.
- Values are cached in memory in that element only, keyed by id. The cache is cleared when
  `variableResolver` is replaced or set to `null`, and when the element disconnects. Nothing is
  written to `localStorage`, `sessionStorage`, IndexedDB, cookies, the URL or `console`.
- Values are never written back into the Markdown, and the host's editor never sees them. A
  saved correction contains the tokens it had.

### 2.5 Where values can and cannot appear

| Place | Hidden data | Variable |
|---|---|---|
| Markdown source | Token only | Token only |
| `renderMarkdown` result (`html`, `meta`) | Label | Id and label — never a value |
| Heading `id` / slug | Nothing: `slugify` reads only text and code children, and chips are neither | Nothing (same) |
| Site outline, `meta.headings[].text` | Label | Label — computed before any resolution. The preview element builds no outline from the DOM. |
| Preview DOM, after the resolver answered | Label | Value, in that element only |
| Site build: `dist/**`, including `assets/chunks/@localSearchIndex*.js` | Label | Id and "variable" |
| PDF export (`md2pdf`), Ctrl-P of a site page | Label | "variable" |
| Print of a preview | Label | §2.6 |
| A PlantUML server request | Token as typed | Token as typed |

**The site build never resolves.** It has no resolver option and calls nothing. There is no
config key that supplies values. `normalizeConfig` rejects the **top-level** keys `variables`,
`variableResolver` and `variableValues` (none is used today; plugin options are not checked) with the error "mdbook does not resolve variables; a host
application does", so a value cannot be added to a site by mistake.

### 2.6 Printing and export

- Hidden data always prints as the masked chip with its LABEL. `print.css` keeps the border
  and the icon, so a printout shows that something was removed.
- A variable in a site page or a PDF export prints as "variable". A site never has values.
- A variable in a preview prints as displayed: the value if the host resolved it in this
  element during this session, otherwise its label. A host that must never print values sets
  `print-variables="labels"`. A print stylesheet then shows each chip's label instead of its
  value, read from the chip's `data-var-label` attribute (§2.3).

## 3. Config

`.mdbook/config.yml`, for site builds:

```yaml
diagrams:
  plantumlServer: https://plantuml.example.org   # no default; unset = plantuml fences render as source
  drawioViewer: https://static.example.org/drawio/viewer-static.min.js   # no default; NEW
```

| Key | Status | Default | Meaning |
|---|---|---|---|
| `diagrams.plantumlServer` | unchanged | none | As today. The README example changes from the public server to a self-hosted placeholder, and the text recommends a self-hosted server. A site build may still name the public server, because a static site is the author's own choice; preview never accepts it (§1.4). |
| `diagrams.drawioViewer` | new | none | The URL of a self-hosted draw.io viewer script. When set, a `.drawio` asset renders read-only in the browser. Unset means exported images only. Hostnames under `diagrams.net`, `draw.io` or `jgraph.com` are refused with a build warning, for the same reason as the public PlantUML server: every reader's browser would fetch third-party script. |
| `variables`, `variableResolver`, `variableValues` | rejected | — | §2.5. |

No plugin is added and `plugins/plugins.yml` does not change: the tokens are core (§2.2).
Preview reads no config file. The host passes `diagrams` as an option with the same shape,
normalised by the same `normalizeDiagrams()` function, which moves from `src/config.mjs` to
`src/markdown/diagrams.mjs`.

## 4. Drawing standards

These apply to a reviewer who redraws a drawing found in a source document. The converter
keeps every drawing as an image in v1, and nothing is redrawn automatically.

| Drawing | Standard | Rendering | Why |
|---|---|---|---|
| Flowcharts, sequences, states, entity relationships, timelines, simple architecture | **Mermaid** (preferred) | In the browser. No server. | Text that diffs and versions well. Renders the same in a site, a preview and a PDF. Needs no service. |
| Diagram kinds Mermaid lacks (detailed UML class/component/deployment, Gantt with resources) | **PlantUML**, allowed | Only through a self-hosted server set in `diagrams.plantumlServer` (site) or by the host (preview) | Richer UML. The rendering server sees the source, so it must be one the organisation runs. |
| Other drawings: floor plans, anatomical sketches, free layouts, annotated figures | **draw.io**, stored as `.drawio` with an exported `.drawio.svg` or `.drawio.png` beside it | The exported image everywhere. Interactive only with a self-hosted `drawioViewer`. | An open format with a free editor. The exported image works with no viewer at all. |
| Photographs, scans, signatures, charts that are data pictures | **Image** (PNG/JPEG/SVG) | `<img>` | Not a drawing to redraw. Images stay images. |

A drawing must not contain a hidden value or a variable value. A redrawn diagram uses the
tokens as text labels if it must refer to them, and they render as typed (§2.2 rule 1).

## 5. Acceptance criteria

Evidence kinds:

- **E-UNIT** — `node --test` output naming the test.
- **E-BUILD** — a build of a fixture project plus a command on `dist/`, with its output.
- **E-UI** — a Playwright run against `examples/preview/index.html`, served by
  `npm run preview:demo`, with a trace or screenshot.

Stages: **S1** unit, **S2** build/integration, **S4** UI.

In the rows below, `U` stands for `3fa85f64-5717-4562-b3fc-2c963f66afa6`. `SENTINEL-7f3a` is a
value that appears in no fixture Markdown.

| ID | Given | When | Then | Evidence | Stage |
|---|---|---|---|---|---|
| A-01 | Markdown ``x `{{obf:PERSON-2}}` and `$U` y`` | `renderMarkdown` | Output contains `<code>{{obf:PERSON-2}}</code>` and `<code>$U</code>`, no `mdbook-obf` and no `mdbook-var` element | E-UNIT `test/preview-tokens.test.mjs` | S1 |
| A-02 | A fenced block (```` ```text ```` and ```` ```mermaid ````) containing `{{obf:PERSON-2}}` and `$U` | `renderMarkdown` | No `mdbook-obf` / `mdbook-var` element. The fence text contains both tokens literally. | E-UNIT `test/preview-tokens.test.mjs` | S1 |
| A-03 | Markdown `cost \$U` | `renderMarkdown` | Output text is `cost $U`. No `mdbook-var` element. | E-UNIT `test/preview-tokens.test.mjs` | S1 |
| A-04 | Each of: `$3FA85F64-5717-4562-B3FC-2C963F66AFA6`, `$3fa85f64571745621b3fc2c963f66afa6`, `$3fa85f64-5717-4562-b3fc-2c963f66afa`, `a$U` | `renderMarkdown` | Each renders as plain text equal to the input. No `mdbook-var` element. | E-UNIT `test/preview-tokens.test.mjs` | S1 |
| A-05 | Each of: `{{obf:person-2}}`, `{{ obf:PERSON-2 }}`, `{{obf:}}`, `\{{obf:PERSON-2}}` | `renderMarkdown` | No `mdbook-obf` element. The first three render as literal inline code, the fourth as plain text. | E-UNIT `test/preview-tokens.test.mjs` | S1 |
| A-06 | `Name {{obf:PERSON-2}}, id $U` with `variableLabels: { U: 'Patient name' }` | `renderMarkdown` | One `span.mdbook-obf[data-obf-label="PERSON-2"]` with screen-reader text `Hidden data: PERSON-2`. One `span.mdbook-var[data-var-id=U][data-var-state="label"]` showing `Patient name`. `meta.variables = [U]`, `meta.hiddenLabels = ['PERSON-2']`. | E-UNIT `test/preview-tokens.test.mjs` | S1 |
| A-07 | `<mdbook-preview>` with the A-06 Markdown and a `variableResolver` spy that returns `SENTINEL-7f3a` for **any** key it is given | Rendered and resolver settled | The spy was called exactly once, with `[U]` only. The obf chip shows `PERSON-2`. The shadow root's text contains `SENTINEL-7f3a` exactly once, inside the `mdbook-var` chip. | E-UI `test-ui/preview.spec.mjs` | S4 |
| A-08 | The A-07 element, but the resolver rejects (and, separately, never settles) | Rendered | Chips show `Patient name` with `data-var-state="unresolved"`. `mdbook-preview-variables` reports an error. For the never-settling case, this is within 5.5 s. The rest of the document is rendered. | E-UI `test-ui/preview.spec.mjs` | S4 |
| A-09 | The A-06 Markdown, with options that also carry an extra `variableResolver` key holding a spy that returns `SENTINEL-7f3a` | `renderMarkdown` | The spy is never called. `html` and `meta` are identical to a call without that key, and neither contains `SENTINEL-7f3a`. | E-UNIT `test/preview-tokens.test.mjs` | S1 |
| A-10 | Fixture site `test/fixtures/tokens-site/` whose pages contain `{{obf:PERSON-2}}` and `$U`, a `.mdbook/variables.json` holding `{"U": "SENTINEL-7f3a"}`, and search on | `mdbook build`, then `grep -rl "SENTINEL-7f3a" dist` | The build succeeds. `grep` finds nothing, including in `dist/assets/chunks/@localSearchIndex*.js`. `grep -l 'data-obf-label="PERSON-2"' dist` and `grep -l 'data-var-id="U"' dist` each find the page. | E-BUILD `test/tokens-build.test.mjs` | S2 |
| A-11 | The A-10 site with `variableValues: { U: SENTINEL-7f3a }` added to `.mdbook/config.yml` | `mdbook build` | The build fails with "mdbook does not resolve variables; a host application does". No `dist/` is written. | E-BUILD `test/tokens-build.test.mjs` | S2 |
| A-12 | A site page with `{{obf:PERSON-2}}` in prose (staging runs) | `mdbook build` | The built page contains the `mdbook-obf` chip and does not contain `&#123;&#123;obf` or the literal `{{obf:PERSON-2}}`. | E-BUILD `test/tokens-build.test.mjs` | S2 |
| A-13 | A site with the `math` plugin on and the line `Pay $U by $5` | `mdbook build` | The page has one `mdbook-var` chip and no `.katex` element on that line. | E-BUILD `test/tokens-build.test.mjs` | S2 |
| A-14 | `<mdbook-preview>` with a ```` ```plantuml ```` fence and `diagrams` unset (and, separately, `plantumlServer: 'https://www.plantuml.com/plantuml'`) | Rendered, with request interception on | The fence source is shown in a `<pre>` after the note "PlantUML diagram not rendered: no diagram server is configured". Zero network requests leave the page after load. `meta.warnings` contains `PLANTUML_NO_SERVER` (or `PLANTUML_PUBLIC_REFUSED`). | E-UI `test-ui/preview.spec.mjs` | S4 |
| A-15 | `<mdbook-preview>` with `plantumlServer: 'https://plantuml.test.local'` (intercepted) | Rendered | Exactly one request goes to `https://plantuml.test.local/svg/…` and none to any other host. | E-UI `test-ui/preview.spec.mjs` | S4 |
| A-16 | The XSS corpus `test/fixtures/preview/xss.md`: `<script>`, `<img src=x onerror=…>`, `![a](x){onerror=alert(1)}`, `[a](javascript:alert(1))`, `<a href="JaVaScRiPt:…">`, `<iframe>`, `<svg onload>`, `<style>`, `<form>`, `<math>`, `data:text/html` link, `<div style="background:url(…)">`, `<a id="location">` | `renderMarkdown` (Node, `linkedom` window) | The output contains no `<script`, `<iframe`, `<style`, `<form`, `<svg`, `<math`, no attribute starting `on`, no `style=`, no `javascript:`/`vbscript:`/`data:text`, and no `id` without the `mdp-` prefix | E-UNIT `test/preview-sanitize.test.mjs` | S1 |
| A-17 | The A-16 corpus in `<mdbook-preview>` with a `window.__xss` trap set by every payload | Rendered, then every element clicked and hovered | `window.__xss` is undefined and no dialog opened. | E-UI `test-ui/preview.spec.mjs` | S4 |
| A-18 | Markdown with front matter (3 lines), a heading at input line 5, a paragraph at line 7, a 4-row table at line 9, a list, a mermaid fence and a collapsible | `renderMarkdown` | Every block-level element has `data-source-line` equal to the 1-based input line of its first source line (heading 5, paragraph 7, table 9, each row its own line), and `data-source-line-end` ≥ it. A site build of the same page has no `data-source-line`. | E-UNIT `test/preview-lines.test.mjs`; E-BUILD grep on `dist` | S1, S2 |
| A-19 | The reference document `twenty-pages.md` on the reference machine | `npm run bench:preview` and the S4 timing test | Median `renderMarkdown` ≤ 60 ms. Median re-render ≤ 150 ms. First render ≤ 1,500 ms. An edit outside the Mermaid fences re-renders no Mermaid diagram (render counter unchanged). | E-UI `test-ui/preview-perf.spec.mjs` with the printed figures | S4 |
| A-20 | An image `![scan](https://evil.example/p.png)` and `![x](files/1/a.png)` with an `assetResolver` returning `null` for both | Rendered in `<mdbook-preview>` | Two placeholders showing the alt text. `meta.warnings` contains `REMOTE_IMAGE_BLOCKED` and `ASSET_UNRESOLVED`. No request goes to `evil.example`. | E-UI `test-ui/preview.spec.mjs` | S4 |
| A-21 | The `./preview` and `./preview-element` entries | Bundled for the browser by the test | The module graph contains no `vitepress`, `node:` module, `src/build.mjs`, `src/config.mjs` or `plugins/` file. Gzip size without Mermaid ≤ 200 KB. | E-UNIT `test/preview-bundle.test.mjs` | S1 |
| A-22 | `test/fixtures/preview/parity.md` | Rendered by a site build and by `renderMarkdown` | After exactly the five normalisations listed in §1.2, the article HTML of both is equal. | E-BUILD `test/preview-parity.test.mjs` | S2 |
| A-23 | `<mdbook-preview print-variables="labels">` with a resolved variable | `page.emulateMedia({ media: 'print' })` | The chip's visible text is its label, not the value. Without the attribute, the value is visible. The obf chip shows `PERSON-2` in both. | E-UI `test-ui/preview.spec.mjs` | S4 |
| A-24 | A resolved element | `variableResolver` set to `null`, then the element removed | After the first step the chips show labels. After removal, no storage API was written (spies on `localStorage`, `sessionStorage`, `indexedDB.open`, `document.cookie`, `console.*`). | E-UI `test-ui/preview.spec.mjs` | S4 |

## 6. Deliberately absent

- **Variable labels in a site build.** A site shows "variable". Labels are host knowledge
  (the variable's kind in a registry), and a static build has no host.
- **Resolving in `renderMarkdown`.** This would put values into a string that hosts cache and
  log. Resolution stays in the element's DOM.
- **A switch to turn the tokens off.** See §2.2.
- **Editing.** The element is read-only. Scroll sync is the only coupling to an editor.

## Open questions

1. **Package name and registry.** `package.json` names the package `mdbook`, and it is not
   published to an npm registry today. The host micro-frontends need to install it. Either it
   is published as-is, or it is published under the Helex scope (e.g. `@helex/mdbook`) to the
   registry the Helex frontends already use. The Product owner decides the name; the export
   paths in §1.1 do not change.
2. **Who hosts the draw.io viewer.** `diagrams.drawioViewer` needs a self-hosted copy of the
   viewer script. Whether the platform serves it beside the micro-frontend bundles, or each
   host decides, is not yet settled. Until it is, preview shows draw.io exports as images only.
3. **A right boundary for variables.** The shared token table bounds a variable only on the
   left, so `$<uuid>0` and `$<uuid>-x` are a variable followed by text. A right boundary (the
   next character is not `[0-9A-Za-z_-]`) would make such text plain, and catch a mistyped
   id. This spec follows the contract as written. Changing it means amending the shared
   contract, so the converter, the platform and this renderer keep agreeing on which ids a
   document contains. The Product owner decides.
