// Per-page SEO frontmatter. Injects a `title` (the page's name) and a
// `description` (derived from the first prose paragraph) so every page gets a
// unique <title> and <meta name="description">, instead of all pages falling
// back to the site-wide defaults. Existing frontmatter keys are never clobbered; raised
// text in an existing title is written as plain text, because a <title> has no markup.

import { raisedInMarkdown } from '../raised.mjs'

const FM_RE = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/

function hasKey(fm, key) {
  return new RegExp(`^${key}\\s*:`, 'm').test(fm)
}

// Reduce a chunk of markdown to a plain-text description (~160 chars). Skips
// headings, images, tables, blockquotes, code fences and raw HTML, then strips
// inline markdown from the first prose it finds.
export function deriveDescription(markdown, max = 160) {
  let s = markdown
    .replace(FM_RE, '') // drop frontmatter
    .replace(/```[\s\S]*?```/g, ' ') // fenced code
    .replace(/~~~[\s\S]*?~~~/g, ' ')
    .replace(/^\+\+\+.*$/gm, ' ') // collapsible markers
    .replace(/^\{[.#][^}]*\}\s*$/gm, ' ') // block-attribute lines ({.is-info})

  const buf = []
  for (let line of s.split(/\r?\n/)) {
    line = line.trim()
    if (!line) {
      if (buf.length) break // blank line ends the first paragraph
      continue
    }
    if (/^#{1,6}\s/.test(line)) {
      if (buf.length) break
      continue // heading
    }
    if (/^(!\[|[|>]|<)/.test(line)) {
      if (buf.length) break
      continue // image-only / table / blockquote / raw HTML
    }
    buf.push(line)
    if (buf.join(' ').length >= max) break
  }

  // Emphasis and code marks go first: 10<sub>2.5</sub> is written as 10_2.5.
  let text = raisedInMarkdown(buf.join(' ').replace(/[*_`]+/g, ''))
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '') // images
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1') // links -> text
    .replace(/~+/g, '') // struck-out text
    .replace(/^[-*+]\s+|^\d+\.\s+/g, '') // leading list marker
    .replace(/\{[.#][^}]*\}/g, '') // inline attributes
    .replace(/<[^>]+>/g, '') // stray HTML tags
    .replace(/\s+/g, ' ')
    .trim()

  if (text.length > max) text = text.slice(0, max).replace(/\s+\S*$/, '').trim() + '…'
  return text
}

// Merge title/description (and any `extra` keys) into the file's YAML
// frontmatter, preserving keys the page already defines. Values are JSON-encoded
// (a valid YAML flow scalar).
export function applySeoFrontmatter(text, { title, description, extra } = {}) {
  const m = text.match(FM_RE)
  const existing = m ? m[1].replace(/^title\s*:.*$/m, raisedInMarkdown) : ''
  const additions = []
  if (title && !hasKey(existing, 'title')) additions.push(`title: ${JSON.stringify(raisedInMarkdown(title))}`)
  if (description && !hasKey(existing, 'description')) {
    additions.push(`description: ${JSON.stringify(description)}`)
  }
  for (const [k, v] of Object.entries(extra || {})) {
    if (v != null && !hasKey(existing, k)) additions.push(`${k}: ${JSON.stringify(v)}`)
  }
  if (!additions.length && existing === (m ? m[1] : '')) return text
  if (m) return text.replace(FM_RE, () => `---\n${[existing, ...additions].join('\n')}\n---\n`)
  return `---\n${additions.join('\n')}\n---\n\n${text}`
}
