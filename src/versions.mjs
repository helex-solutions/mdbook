// Several versions of one site, each under its own address, with a switcher.
//
//   versions:
//     - name: v2              this project, served at the site's base
//       label: v2 (current)   what the switcher shows; the name when left out
//     - name: v1              another project folder, served at <base>v1/
//       path: versions/v1
//
// Each version is a project of its own (its own .mdbook/config.yml, if any) and is
// built by a separate mdbook process into a folder of this site's output, so no
// plugin, cache or setting of one version reaches another. The theme shows a
// version switcher and, on an older version, a note pointing at the current one.
//
// Older versions are static: `mdbook serve` enforces the access rules, PDF export
// and plugin routes of the site at the base only, so an older version that needs
// any of them stops the build rather than being served without them.

import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/
const BIN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../bin/mdbook.mjs')

// The `versions:` list from config.yml, checked. Returns null when there is none.
export function normalizeVersions(data, projectRoot) {
  if (data == null || data === false) return null
  if (!Array.isArray(data) || !data.length) throw new Error('versions: must be a list, one entry per version')
  const seen = new Set()
  const entries = data.map((v, i) => {
    const entry = typeof v === 'string' ? { name: v } : v || {}
    const name = String(entry.name ?? '')
    if (!NAME.test(name)) {
      throw new Error(`versions[${i}]: name "${name}" must be letters, digits, ".", "_" or "-" (it becomes the address /${name}/)`)
    }
    if (seen.has(name.toLowerCase())) throw new Error(`versions: "${name}" is listed twice`)
    seen.add(name.toLowerCase())
    let dir = null
    if (entry.path != null && entry.path !== '.') {
      dir = path.resolve(projectRoot, String(entry.path))
      if (dir === path.resolve(projectRoot)) dir = null
      else if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
        throw new Error(`versions: ${name}'s path ${entry.path} is not a folder`)
      }
    }
    return { name, label: String(entry.label ?? name), dir }
  })
  const current = entries.filter((e) => !e.dir)
  if (current.length !== 1) {
    throw new Error(
      current.length
        ? `versions: only one entry can be this project (no path); ${current.map((e) => e.name).join(' and ')} both are`
        : 'versions: one entry must be this project itself, with no path'
    )
  }
  return { entries }
}

// Folders of other versions inside this project, as `source.exclude` patterns,
// so their pages are not read as pages of this version too.
export function nestedVersionExcludes(versions, projectRoot) {
  const root = path.resolve(projectRoot)
  return (versions?.entries || [])
    .filter((e) => e.dir && e.dir.startsWith(root + path.sep))
    .map((e) => path.relative(root, e.dir).split(path.sep).join('/'))
}

// What the theme needs: every version's address, which one this build is (name),
// and which is current. `root` is the site's base, where the current version lives.
export function versionContext(versions, base) {
  const current = versions.entries.find((e) => !e.dir)
  return {
    root: base,
    name: current.name,
    current: current.name,
    list: versions.entries.map((e) => ({ name: e.name, label: e.label, path: e.dir ? `${base}${e.name}/` : base }))
  }
}

// The routes a built version has, relative to its own folder: 'guide/start',
// 'guide/' for a folder's index, '' for the home. Other versions' folders inside
// it are left out.
export function routesIn(dist, skip = []) {
  const out = []
  const skipped = new Set(skip)
  const walk = (dir, rel) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const r = rel ? `${rel}/${entry.name}` : entry.name
      if (entry.isDirectory()) {
        if (!rel && (skipped.has(entry.name) || entry.name === 'assets' || entry.name.startsWith('_'))) continue
        walk(path.join(dir, entry.name), r)
      } else if (entry.name.endsWith('.html') && r !== '404.html') {
        out.push(r === 'index.html' ? '' : r.replace(/(^|\/)index\.html$/, '$1').replace(/\.html$/, ''))
      }
    }
  }
  walk(dist, '')
  return out.sort()
}

// An older version is served as files only. Stop, naming what it would lose.
export function assertStaticVersion(cfg, plugins = []) {
  const name = cfg.versionOf?.name
  const needs = []
  if (cfg.auth) needs.push('auth (access rules)')
  if (cfg.pdf) needs.push('pdf (PDF export)')
  for (const p of plugins) {
    if (typeof p.plugin?.serve !== 'function') continue
    // A plugin says when its server part is idle, e.g. http-run with no proxy origins.
    const needsServer = typeof p.plugin.needsServer === 'function' ? p.plugin.needsServer(p.options || {}) : true
    if (needsServer) needs.push(`the ${p.name} plugin (server routes)`)
  }
  if (needs.length) {
    throw new Error(
      `version ${name} uses ${needs.join(', ')}, which mdbook serve provides only for the current version. ` +
        `Turn them off in ${name}'s .mdbook/config.yml; an older version is served as plain files.`
    )
  }
}

// Build every other version into <out>/<name>/, one process each, then write
// <out>/versions.json with each version's routes for the switcher.
export async function buildOtherVersions(cfg, log) {
  const ctx = versionContext(cfg.versions, cfg.site.base)
  const names = cfg.versions.entries.filter((e) => e.dir).map((e) => e.name)
  const manifest = { current: ctx.current, versions: [] }
  for (const v of cfg.versions.entries) {
    const out = v.dir ? path.join(cfg.build.out, v.name) : cfg.build.out
    if (v.dir) {
      if (fs.existsSync(out)) {
        throw new Error(`version ${v.name}: this version already has a page or folder at /${v.name}/; rename one of them`)
      }
      log(`version ${v.name}: building ${path.relative(cfg.projectRoot, v.dir) || v.dir}`)
      const url = cfg.site.url ? `${cfg.site.url}${v.name}/` : ''
      await run(process.execPath, [BIN, 'build', '--project', v.dir, '--out', out, '--base', `${cfg.site.base}${v.name}/`], {
        ...process.env,
        MDBOOK_VERSION_CONTEXT: JSON.stringify({ ...ctx, name: v.name, url })
      })
    }
    manifest.versions.push({
      name: v.name,
      label: v.label,
      path: v.dir ? `${cfg.site.base}${v.name}/` : cfg.site.base,
      routes: routesIn(out, v.dir ? [] : names)
    })
  }
  fs.writeFileSync(path.join(cfg.build.out, 'versions.json'), JSON.stringify(manifest))
  log(`versions: ${manifest.versions.map((v) => `${v.name} (${v.routes.length} pages)`).join(', ')}`)
}

function run(cmd, args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { env, stdio: ['ignore', 'inherit', 'inherit'] })
    child.on('error', reject)
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`building ${args[3]} failed (exit ${code})`))))
  })
}
