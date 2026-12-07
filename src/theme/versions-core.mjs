// Where the version switcher lands. No imports, so tests can load it.
//
// The same page in the other version when it has one; otherwise the nearest page
// above it there (a folder's index, then that version's home), as the language
// switcher does for a page with no translation.
//   pathname: where the reader is, e.g. /docs/v1/guide/start
//   from, to: the two versions' addresses, e.g. /docs/v1/ and /docs/
//   routes:   the target version's routes ('guide/start', 'guide/', ''), or null
//             when they could not be read: then its home
export function switchTarget({ pathname, from, to, routes, cleanUrls = true }) {
  if (!routes || !String(pathname).startsWith(from)) return to
  let rel = decodeURIComponent(String(pathname).slice(from.length))
    .replace(/(^|\/)index(\.html)?$/, '$1')
    .replace(/\.html$/, '')
  const has = new Set(routes)
  const href = (r) => to + (r && !r.endsWith('/') && !cleanUrls ? `${r}.html` : r)
  if (has.has(rel)) return href(rel)
  if (rel && has.has(`${rel}/`)) return href(`${rel}/`) // /guide for /guide/
  // a/b/c -> a/b/ -> a/ -> ''
  const parts = rel.replace(/\/$/, '').split('/').filter(Boolean)
  for (let n = parts.length - 1; n >= 0; n--) {
    const up = n ? `${parts.slice(0, n).join('/')}/` : ''
    if (has.has(up)) return href(up)
  }
  return to
}
