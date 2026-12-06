// Storage for plugins under `mdbook serve`: small JSON documents by key, on the
// server's disk. A plugin gets a store of its own (a folder per plugin) through
// `serve(ctx)`; nothing here is reachable over HTTP except through the plugin.
//
//   await store.get(key)                 the value, or null
//   await store.update(key, fn)          fn(value | null) -> the new value;
//                                        returning null deletes the document
//   await store.entries()                [{ key, value }]
//
// A key is any string — a page route, usually. The file name is a hash of it,
// so nothing a browser sends ever becomes part of a path. Writes go through
// one queue per store and replace the file whole (temp file, then rename), so
// two requests cannot interleave and a crash leaves the old document or the
// new one, never half of each. A delete removes the text from disk.
//
// This is sized for a course, not a forum: every document is read and written
// whole. Keep one document per page, not one per site.
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'

export function createStore(dir) {
  let queue = Promise.resolve()
  const fileOf = (key) => path.join(dir, crypto.createHash('sha256').update(String(key)).digest('hex') + '.json')
  const read = (file) => {
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8'))
    } catch (e) {
      if (e.code === 'ENOENT') return null
      throw e
    }
  }
  // Run after everything already queued, whether that succeeded or not.
  const inOrder = (fn) => {
    const run = queue.then(fn, fn)
    queue = run.catch(() => {})
    return run
  }
  return {
    dir,
    get: (key) => inOrder(() => read(fileOf(key))?.value ?? null),
    update: (key, fn) =>
      inOrder(async () => {
        const file = fileOf(key)
        const next = await fn(read(file)?.value ?? null)
        if (next === undefined) return read(file)?.value ?? null
        if (next === null) {
          fs.rmSync(file, { force: true })
          return null
        }
        fs.mkdirSync(dir, { recursive: true })
        const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`
        fs.writeFileSync(tmp, JSON.stringify({ key: String(key), value: next }))
        fs.renameSync(tmp, file)
        return next
      }),
    entries: () =>
      inOrder(() => {
        if (!fs.existsSync(dir)) return []
        return fs
          .readdirSync(dir)
          .filter((f) => /^[0-9a-f]{64}\.json$/.test(f))
          .map((f) => read(path.join(dir, f)))
          .filter((d) => d && typeof d.key === 'string')
      })
  }
}
