// Code fences whose info string is a source citation rather than a language.
//
// Documentation that quotes real code often names the file (and the lines) in
// the fence info:
//
//     ```43:58:emr-repo/modules/uma/.../MembershipController.java
//     ```src/db/07-worm.sql:3
//
// Shiki reads that whole string as a language, fails to load it, warns on every
// build and falls back to plain text — so precisely the blocks that quote real
// code are the ones that lose highlighting. Recognise the citation, highlight by
// the file's extension, and show the path above the block instead of discarding
// it.
//
// Also maps a few languages Shiki has no grammar for onto their closest match,
// which silences the remaining "not loaded" warnings.

// File extension -> Shiki language id.
const EXT_LANG = {
  java: 'java', kt: 'kotlin', kts: 'kotlin', groovy: 'groovy', gradle: 'groovy', scala: 'scala',
  js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'jsx',
  ts: 'typescript', mts: 'typescript', cts: 'typescript', tsx: 'tsx',
  vue: 'vue', svelte: 'svelte',
  py: 'python', rb: 'ruby', go: 'go', rs: 'rust', php: 'php', pl: 'perl', lua: 'lua',
  cs: 'csharp', c: 'c', h: 'c', cpp: 'cpp', cc: 'cpp', hpp: 'cpp', swift: 'swift',
  sql: 'sql', sh: 'bash', bash: 'bash', zsh: 'bash', ps1: 'powershell',
  json: 'json', jsonc: 'jsonc', json5: 'json5', yaml: 'yaml', yml: 'yaml', toml: 'toml',
  xml: 'xml', html: 'html', htm: 'html', css: 'css', scss: 'scss', less: 'less',
  md: 'markdown', markdown: 'markdown', ini: 'ini', properties: 'properties',
  dockerfile: 'dockerfile', tf: 'terraform', graphql: 'graphql', gql: 'graphql',
  proto: 'proto', csv: 'csv', txt: 'text'
}

// Languages with no Shiki grammar -> the closest one that renders sensibly.
// Without this each occurrence prints a "not loaded" warning on every build.
const LANG_ALIAS = {
  fsh: 'text', // FHIR Shorthand
  fhirpath: 'text',
  promql: 'text',
  gradle: 'groovy',
  cql: 'text' // Clinical Quality Language
}

const langForExt = (ext) => EXT_LANG[String(ext).toLowerCase()] || null

// `43:58:path/to/File.java` or `43-58:path/to/File.java` -> lines 43–58 of it.
const RANGE_RE = /^(\d+)[:-](\d+):(\S+\.([A-Za-z0-9]+))$/
// `path/to/File.java:34` -> that file at line 34.
const AT_LINE_RE = /^(\S+\.([A-Za-z0-9]+)):(\d+)$/
// `path/to/File.java` -> just the file.
const BARE_RE = /^(\S+\.([A-Za-z0-9]+))$/

// Parse a fence info string into { lang, label }, or null if it isn't a citation.
export function parseCitation(info) {
  const raw = String(info || '').trim()
  if (!raw) return null

  let m = raw.match(RANGE_RE)
  if (m) {
    const lang = langForExt(m[4])
    return lang ? { lang, label: `${m[3]}:${m[1]}-${m[2]}` } : null
  }

  m = raw.match(AT_LINE_RE)
  if (m) {
    const lang = langForExt(m[2])
    return lang ? { lang, label: `${m[1]}:${m[3]}` } : null
  }

  // A bare filename. Only treated as a citation when the extension is one we
  // know, so a genuine language id (which has no dot) is never captured.
  m = raw.match(BARE_RE)
  if (m) {
    const lang = langForExt(m[2])
    return lang ? { lang, label: m[1] } : null
  }

  return null
}

// Resolve a plain fence language through the alias table (returns null when the
// language needs no rewriting).
export function aliasLang(info) {
  const raw = String(info || '').trim()
  if (!raw || /\s/.test(raw)) return null
  return LANG_ALIAS[raw.toLowerCase()] || null
}

// The words behind the opening marks of a fence, without what could be markup.
// VitePress writes the language into the page, and into an attribute, as it stands.
// A title in brackets is kept: VitePress uses it for the tabs of a code group.
export function plainInfo(info) {
  const plain = (s) => s.replace(/[^\p{L}\p{M}\p{N}\s{}:=,+#._/-]/gu, '')
  const raw = String(info || '')
  const title = raw.match(/\[.*\]/)
  if (!title) return plain(raw)
  return plain(raw.slice(0, title.index)) + title[0] + plain(raw.slice(title.index + title[0].length))
}

// Text for a page that Vue compiles: it would read {{ }} as an expression.
const plainText = (md, text) => md.utils.escapeHtml(text).replace(/\{/g, '&#123;').replace(/\}/g, '&#125;')

// The tabs of a code group show the titles of its fences, or their languages. They are
// text too. The fences themselves keep what they have, for the plugins that read it.
function plainTabs(md) {
  const name = 'container_code-group_open'
  const open = md.renderer.rules[name]
  if (!open) return
  md.renderer.rules[name] = (tokens, idx, ...rest) => {
    const fences = []
    for (let i = idx + 1; i < tokens.length && tokens[i].type !== 'container_code-group_close'; i++)
      if (tokens[i].type === 'fence') fences.push([tokens[i], tokens[i].info])
    for (const [token, info] of fences)
      token.info = plainInfo(info).replace(/\[.*\]/, (title) => plainText(md, title))
    const html = open(tokens, idx, ...rest)
    for (const [token, info] of fences) token.info = token.info.endsWith(' active') ? `${info} active` : info
    return html
  }
}

// The lines to mark, as in ```js {1,3-4}. markdown-it-attrs reads them as an attribute, and
// the list of allowed attributes drops it. They are kept aside before that, on a fence only.
const LINES = /\{(\d[\d,-]*)\}/
// VitePress lists every line of a range, so the numbers have an end. Beyond it nothing is marked.
const MOST_LINES = 10_000

function withinLimit(lines) {
  let count = 0
  for (const range of lines.split(',')) {
    const [from, to = from] = range.split('-').map(Number)
    if (from > MOST_LINES || to > MOST_LINES) return false
    count += Math.max(1, to - from + 1)
  }
  return count <= MOST_LINES
}

function markedLines(md) {
  // VitePress's own markdown-it-attrs comes first, so before the first rule of that name.
  if (!md.core.ruler.__rules__.some((r) => r.name === 'curly_attributes')) return
  md.core.ruler.before('curly_attributes', 'mdbook_marked_lines', (state) => {
    for (const t of state.tokens) {
      const lines = t.type === 'fence' && LINES.exec(t.info)
      if (lines && withinLimit(lines[1])) t.meta = { ...t.meta, lines: lines[1] }
    }
  })
}

export function codeCitation(md) {
  markedLines(md)
  // VitePress has already wrapped the fence renderer (copy button, language
  // badge); wrap that in turn so the citation sits above the whole block.
  const fence = md.renderer.rules.fence || ((tokens, idx, o, e, self) => self.renderToken(tokens, idx, o))
  plainTabs(md)

  md.renderer.rules.fence = (tokens, idx, options, env, self) => {
    const token = tokens[idx]
    // VitePress takes the lines from the first attribute. The others stay behind it.
    if (token.meta?.lines) token.attrs = [[token.meta.lines, ''], ...(token.attrs || [])]
    const cite = parseCitation(token.info)
    if (!cite) {
      const alias = aliasLang(token.info)
      token.info = alias || plainInfo(token.info)
      return fence(tokens, idx, options, env, self)
    }
    // Rewrite before delegating: the inner renderer derives both the Shiki
    // language and the language badge from `info`.
    token.info = cite.lang
    return (
      `<div class="mdbook-code-cite">` +
      `<div class="mdbook-code-cite-path">${plainText(md, cite.label)}</div>` +
      fence(tokens, idx, options, env, self) +
      `</div>`
    )
  }
}
