// terminology: concept tables from a FHIR terminology server.
//
//   plugins:
//     terminology:
//       server: https://tx.example.org/fhir
//
//   {{csc:triage-level; properties=code,display; langs=en}}   a code system's concepts
//   {{vsc:urgent-triage; limit=10}}                          a value set's expansion
//
// The tables are fetched while the site is built, so readers never contact the
// server. Without this plugin an include shows as a card naming what it would
// include. `server` must be set; a site that already names one in `tx-server`
// (or whose Owliki export does) may leave it out.
//
// Every include the server cannot answer is reported, with the reason, and stays
// a card. An include inside a code block or inline code is left as written.
import { fillTables } from './tables.mjs'

export default {
  name: 'terminology',

  async staged(ctx) {
    const server = ctx.options.server || ctx.txServer
    if (!server) {
      throw new Error(
        'plugin "terminology" needs a terminology server: set plugins.terminology.server ' +
          '(for example https://tx.example.org/fhir) in .mdbook/config.yml.'
      )
    }
    if (!/^https?:\/\//i.test(server)) {
      throw new Error(`plugin "terminology": server must be an http(s) address, not "${server}".`)
    }
    const filled = await fillTables(ctx.files, server, { mapProse: ctx.mapProse, warn: ctx.warn, name: ctx.nameOf })
    if (filled) ctx.log(`terminology: ${filled} table(s) from ${server}`)
  }
}
