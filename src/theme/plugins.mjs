// Browser side of the plugin interface (see src/plugins.mjs). The generated
// theme entry calls `usePlugins` with the enabled plugins' theme modules; on a
// site with no plugin enabled nothing registers and every call here is a no-op.
//
// A plugin's theme module default-exports:
//   slots:  { 'doc-after': Component, … }   mounted into the page layout
//   onPage({ options, base })               after each page is shown
import { h } from 'vue'

const registered = []

export const SLOTS = ['nav-bar-content-after', 'doc-before', 'doc-after', 'layout-bottom']

export function usePlugins(list) {
  registered.splice(0, registered.length, ...list)
}

// Components the plugins mount into one layout slot.
export function pluginSlot(name) {
  return registered
    .filter((p) => p.theme?.slots?.[name])
    .map((p) => h(p.theme.slots[name], { options: p.options, key: `plugin-${p.name}` }))
}

// Run every plugin's onPage. One plugin failing must not break the page.
export function pluginsOnPage(base = '/') {
  for (const p of registered) {
    try {
      p.theme?.onPage?.({ options: p.options || {}, base })
    } catch (e) {
      console.error(`[mdbook] plugin ${p.name}:`, e)
    }
  }
}
