// {{csc:}} / {{vsc:}} tables are fetched at build time and written into staged pages.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fillTables } from '../plugins/terminology/tables.mjs'
import plugin from '../plugins/terminology/index.mjs'
import { mapProse } from '../src/ingest/sanitize.mjs'

const CS = {
  resourceType: 'CodeSystem',
  content: 'complete',
  concept: [
    { code: '1', display: 'Immediate' },
    { code: '2', display: 'Very urgent' }
  ]
}

async function expand(page, { status = 200, warnings = [] } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdbook-csc-'))
  fs.writeFileSync(path.join(dir, 'page.md'), page)
  const asked = []
  const real = globalThis.fetch
  globalThis.fetch = async (url) => {
    asked.push(String(url))
    return new Response(JSON.stringify(CS), { status, headers: { 'Content-Type': 'application/fhir+json' } })
  }
  try {
    await fillTables([path.join(dir, 'page.md')], 'https://tx.example/fhir/', {
      mapProse,
      warn: (m) => warnings.push(m),
      name: (f) => path.basename(f)
    })
  } finally {
    globalThis.fetch = real
  }
  return { out: fs.readFileSync(path.join(dir, 'page.md'), 'utf8'), asked }
}

test('concept tables: an include in prose becomes a table', async () => {
  const { out, asked } = await expand('# T\n\n{{csc:triage}}\n')
  assert.match(out, /<div class="mdbook-concept-matrix" data-kind="csc" data-code="triage">/)
  assert.match(out, /<td>Very urgent<\/td>/)
  assert.deepEqual(asked, ['https://tx.example/fhir/CodeSystem/triage'])
})

test('concept tables: an include shown in a code block or inline code stays as written', async () => {
  const page = [
    '# T',
    '',
    'Write `{{csc:triage}}` on its own line:',
    '',
    '```',
    '{{csc:triage; properties=code,display}}',
    '```',
    '',
    '~~~md',
    '{{vsc:urgent}}',
    '~~~',
    ''
  ].join('\n')
  const { out, asked } = await expand(page)
  assert.equal(out, page, 'nothing in code is replaced')
  assert.deepEqual(asked, [], 'and nothing is fetched for it')
})

test('concept tables: the same include in prose and in code — only the prose one is replaced', async () => {
  const { out, asked } = await expand('{{csc:triage}}\n\n```\n{{csc:triage}}\n```\n')
  assert.match(out, /^<div class="mdbook-concept-matrix"/)
  assert.match(out, /```\n\{\{csc:triage\}\}\n```/)
  assert.equal(asked.length, 1)
})

test('concept tables: a table whose text holds a $ pattern is written as is', async () => {
  CS.concept.push({ code: '3', display: "costs $& or $1" })
  try {
    const { out } = await expand('{{csc:triage}}\n')
    assert.match(out, /<td>costs \$&amp; or \$1<\/td>/)
  } finally {
    CS.concept.pop()
  }
})

test('terminology: an include the server cannot answer stays, and the build says which and why', async () => {
  const warnings = []
  const { out } = await expand('{{csc:nope}}\n\n{{csc:nope}}\n', { status: 404, warnings })
  assert.equal(out, '{{csc:nope}}\n\n{{csc:nope}}\n')
  assert.equal(warnings.length, 2, 'once per place it appears')
  assert.match(warnings[0], /^page\.md: \{\{csc:nope\}\} was not filled: https:\/\/tx\.example\/fhir\/CodeSystem\/nope answered 404$/)
})

test('terminology: the plugin needs a server, from its options or from tx-server', async () => {
  const ctx = (options, txServer) => ({ options, txServer, files: [], mapProse, warn() {}, log() {}, nameOf: (f) => f })
  await assert.rejects(plugin.staged(ctx({}, null)), /needs a terminology server: set plugins\.terminology\.server/)
  await assert.rejects(plugin.staged(ctx({ server: 'tx.example/fhir' }, null)), /must be an http\(s\) address/)
  await plugin.staged(ctx({}, 'https://tx.example/fhir'))
  await plugin.staged(ctx({ server: 'https://tx.example/fhir' }, null))
})
