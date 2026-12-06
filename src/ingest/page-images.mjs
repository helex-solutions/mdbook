// Images kept beside the pages, as in an Obsidian vault or a plain folder of
// notes: `![](img/wave.png)` next to `lessons/sampling.md`. The assets folder
// (`.gitbook/assets`) is copied whole; an image anywhere else is copied into the
// site only when a page shows it, from where the page says it is.
//
// An image shown on a page reaches every reader of that page — once built it is
// a file of the site like any other. So an image under a stricter access rule
// than the page is not copied for it, and the build says so.
import fs from 'node:fs'
import path from 'node:path'
import { walkFiles } from './util.mjs'

export const IMAGE_EXT = /\.(png|jpe?g|gif|svg|webp|avif|bmp|ico)$/i
const MD_IMAGE = /!\[[^\]]*\]\(\s*(<[^>]+>|[^)\s]+)(?:\s+"[^"]*")?\s*\)(?:\{[^}]*\})?/g
const HTML_IMAGE = /<img\b[^>]*?\bsrc\s*=\s*(["'])([^"']+)\1/gi
const SKIP = /^([a-z][a-z0-9+.-]*:|\/\/|\/|#|files\/)/i

const inside = (root, abs) => {
  const r = path.relative(root, abs)
  return r && !r.startsWith('..') && !path.isAbsolute(r)
}
const isFile = (p) => {
  try {
    return fs.statSync(p).isFile()
  } catch {
    return false
  }
}

// The local image addresses a page's text uses, as written.
export function imageRefs(text) {
  const out = new Set()
  for (const m of text.matchAll(MD_IMAGE)) out.add(m[1].replace(/^<|>$/g, ''))
  for (const m of text.matchAll(HTML_IMAGE)) out.add(m[2])
  return [...out].filter((u) => !SKIP.test(u) && !u.startsWith('data:'))
}

// Copy what one page shows into staging. `allow(rel)` says whether the image at
// project path `rel` may be shown to this page's readers.
export function copyPageImages(text, { srcDir, stagedDir, root, staging, allow = () => true, warn = () => {} }) {
  for (const ref of imageRefs(text)) {
    let rel
    try {
      rel = decodeURI(ref.split(/[?#]/)[0])
    } catch {
      continue
    }
    if (!IMAGE_EXT.test(rel)) continue
    const from = path.resolve(srcDir, rel)
    const to = path.resolve(stagedDir, rel)
    if (!inside(root, from) || !inside(staging, to) || fs.existsSync(to) || !isFile(from)) continue
    const projectRel = path.relative(root, from).split(path.sep).join('/')
    if (!allow(projectRel)) {
      warn(`the image ${projectRel} is under a stricter access rule than this page; it is not shown`)
      continue
    }
    fs.mkdirSync(path.dirname(to), { recursive: true })
    fs.copyFileSync(from, to)
  }
}

// Find a file by the name an Obsidian embed gives it: a path (from the page,
// then from the project root), or a bare file name anywhere in the project —
// the nearest to the page wins. Returns a project-relative path, or null.
export function makeFileFinder(root, { isExcluded, exclude = ['.mdbook', 'node_modules'] } = {}) {
  let byName = null
  const index = () => {
    byName = new Map()
    for (const abs of walkFiles(root, { match: () => true, exclude, isExcluded, skipDotDirs: true })) {
      const rel = path.relative(root, abs).split(path.sep).join('/')
      const key = path.posix.basename(rel).toLowerCase()
      if (!byName.has(key)) byName.set(key, [])
      byName.get(key).push(rel)
    }
  }
  return (name, fromRel) => {
    const want = String(name).trim().replace(/\\/g, '/')
    if (!want) return null
    const fromDir = path.posix.dirname(fromRel || '')
    if (want.includes('/')) {
      for (const cand of [path.posix.join(fromDir, want), path.posix.normalize(want.replace(/^\//, ''))]) {
        const abs = path.resolve(root, cand)
        if (inside(root, abs) && isFile(abs)) return path.relative(root, abs).split(path.sep).join('/')
      }
      return null
    }
    if (!byName) index()
    const hits = byName.get(want.toLowerCase()) || []
    if (!hits.length) return null
    // Nearest: the most folders in common with the page, then the shortest path.
    const shared = (rel) => {
      const a = path.posix.dirname(rel).split('/')
      const b = fromDir.split('/')
      let n = 0
      while (n < a.length && n < b.length && a[n] === b[n]) n++
      return n
    }
    return [...hits].sort((x, y) => shared(y) - shared(x) || x.length - y.length || x.localeCompare(y))[0]
  }
}
