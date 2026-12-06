// Plugins: optional features that live in `plugins/<name>/` beside `src/`, each
// behind a switch that is OFF unless a site turns it on.
//
// `plugins/plugins.yml` lists every bundled plugin with its default (false).
// A site's `.mdbook/config.yml` carries the same `plugins:` section to turn one
// on — `name: true`, or `name: { …options }`.
//
// A plugin is a folder with an `index.mjs` whose default export may define:
//
//   name                     the folder name
//   content(text, ctx)       build: rewrite a page's Markdown (its body, without
//                            frontmatter) before anything else reads it; ctx adds
//                            { page, pages, shared, warn, readFile, bodyOf,
//                            mayInclude, keep } — `pages` is every page as
//                            { dest, link, names, aliases, access, lang, mount }
//   markdown(md, ctx)        build: add markdown-it rules
//   theme: './theme.mjs'     browser: a module, relative to the folder, whose
//                            default export is { slots?, onPage? }
//   clientOptions(options)   build: the part of the options the browser may see
//   serve(ctx)               `mdbook serve` only: returns the handler for
//                            /_plugin/<name>/…; ctx adds { auth, store, log,
//                            kept, events } (see src/plugin-store.mjs)
//
// `ctx` is { name, options, base }. A plugin imports nothing from `src/`: these
// hooks are the whole interface. With every switch off, no plugin code is
// loaded, imported into the site, or served.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import yaml from 'js-yaml'
import { createStore } from './plugin-store.mjs'

// Folder of the built site for what plugins keep for the server (ctx.keep).
// `mdbook serve` never serves it.
export const PRIVATE_DIR = '_private'

export const PLUGINS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'plugins')

// { name: defaultEnabled } from plugins/plugins.yml.
export function bundledPlugins(dir = PLUGINS_DIR) {
  const file = path.join(dir, 'plugins.yml')
  if (!fs.existsSync(file)) return {}
  const data = yaml.load(fs.readFileSync(file, 'utf8')) || {}
  return Object.fromEntries(Object.entries(data.plugins || {}).map(([k, v]) => [k, v === true]))
}

// The site's `plugins:` section + the defaults -> the plugins that are ON, as
// plain data: [{ name, dir, options }]. Throws on a name mdbook does not ship.
export function resolvePlugins(setting, dir = PLUGINS_DIR) {
  const known = bundledPlugins(dir)
  if (setting != null && (typeof setting !== 'object' || Array.isArray(setting))) {
    throw new Error('plugins: expected a section of `name: true|false` entries, e.g. `plugins: { http-run: true }`.')
  }
  const site = setting || {}
  for (const name of Object.keys(site)) {
    if (!(name in known)) {
      const list = Object.keys(known).sort().join(', ') || '(none)'
      throw new Error(`plugins: unknown plugin "${name}". mdbook ships: ${list}.`)
    }
  }
  const on = []
  for (const [name, byDefault] of Object.entries(known)) {
    const v = name in site ? site[name] : byDefault
    if (v == null || v === false) continue
    if (v !== true && typeof v !== 'object') {
      throw new Error(`plugins: "${name}" must be true, false, or a section of options.`)
    }
    const { enabled, ...options } = v === true ? {} : v
    if (enabled === false) continue
    on.push({ name, dir: path.join(dir, name), options })
  }
  return on
}

export const pluginEntry = (p) => path.join(p.dir, 'index.mjs')

// Import the enabled plugins: [{ name, dir, options, plugin, themeFile, clientOptions }].
export async function loadPlugins(enabled = []) {
  const loaded = []
  for (const p of enabled) {
    const mod = await import(pathToFileURL(pluginEntry(p)).href)
    const plugin = mod.default
    if (!plugin || typeof plugin !== 'object') {
      throw new Error(`plugin "${p.name}": index.mjs must default-export an object.`)
    }
    const themeFile = plugin.theme ? path.resolve(p.dir, plugin.theme) : null
    if (themeFile && !fs.existsSync(themeFile)) {
      throw new Error(`plugin "${p.name}": theme file ${plugin.theme} not found.`)
    }
    loaded.push({
      ...p,
      plugin,
      themeFile,
      // Options reach the browser only through this hook; without it, none do.
      clientOptions: typeof plugin.clientOptions === 'function' ? plugin.clientOptions(p.options) || {} : {}
    })
  }
  return loaded
}

// Source of the generated `.vitepress/config.mjs`. Functions cannot travel in
// the JSON bundle, so each enabled plugin is imported there by absolute path.
export function configSource(factory, bundle, enabled = []) {
  const withMarkdown = enabled
  const imports = withMarkdown.map((p, i) => `import plugin${i} from ${JSON.stringify(pluginEntry(p))}\n`).join('')
  const list = withMarkdown
    .map((p, i) => `{ name: ${JSON.stringify(p.name)}, plugin: plugin${i}, options: ${JSON.stringify(p.options)} }`)
    .join(', ')
  return (
    `import { createMdbookConfig } from ${JSON.stringify(factory)}\n` +
    imports +
    `export default createMdbookConfig(${JSON.stringify(bundle, null, 2)}` +
    (withMarkdown.length ? `, { plugins: [${list}] }` : '') +
    `)\n`
  )
}

// Source of the generated theme entry.
export function themeSource(themeIndex, skinFile, loaded = [], registry = null) {
  const themed = loaded.filter((p) => p.themeFile)
  let src = `import theme from ${JSON.stringify(themeIndex)}\nimport ${JSON.stringify(skinFile)}\n`
  if (themed.length) {
    src += `import { usePlugins } from ${JSON.stringify(registry)}\n`
    src += themed.map((p, i) => `import pluginTheme${i} from ${JSON.stringify(p.themeFile)}\n`).join('')
    const list = themed
      .map((p, i) => `{ name: ${JSON.stringify(p.name)}, theme: pluginTheme${i}, options: ${JSON.stringify(p.clientOptions)} }`)
      .join(', ')
    src += `usePlugins([${list}])\n`
  }
  return src + `export default theme\n`
}

// markdown-it plugins for the enabled plugins, for `applyMarkdown`'s extraPlugins.
export function markdownHooks(plugins = [], base = '/') {
  return plugins
    .filter((p) => typeof p.plugin?.markdown === 'function')
    .map((p) => (md) => p.plugin.markdown(md, { name: p.name, options: p.options || {}, base }))
}

// Handlers for `mdbook serve`: { name: async (req, res, ctx) => … }.
export async function serveHandlers(loaded = [], { base = '/', log = () => {}, dataDir = null, auth = false, dist = null } = {}) {
  const handlers = {}
  // One plugin telling the others that something happened (a score was
  // recorded). A listener that throws does not undo what the teller did.
  const listeners = new Map()
  const events = {
    on: (event, fn) => listeners.set(event, [...(listeners.get(event) || []), fn]),
    emit: async (event, data) => {
      for (const fn of listeners.get(event) || []) {
        try {
          await fn(data)
        } catch (e) {
          log(`plugin event "${event}": ${e?.message || e}`)
        }
      }
    }
  }
  const keptOf = (name) => {
    if (!dist) return {}
    try {
      return JSON.parse(fs.readFileSync(path.join(dist, PRIVATE_DIR, `${name}.json`), 'utf8'))
    } catch {
      return {}
    }
  }
  for (const p of loaded) {
    if (typeof p.plugin.serve !== 'function') continue
    const handler = await p.plugin.serve({
      name: p.name,
      options: p.options,
      base,
      log,
      // What the plugin kept at build time (ctx.keep in the content hook).
      kept: keptOf(p.name),
      events,
      // Whether the site has sign-in at all: without it no reader has a name.
      auth: Boolean(auth),
      // A folder of its own per plugin; created on the first write.
      store: dataDir ? createStore(path.join(dataDir, p.name)) : null
    })
    if (typeof handler === 'function') handlers[p.name] = handler
  }
  return handlers
}
