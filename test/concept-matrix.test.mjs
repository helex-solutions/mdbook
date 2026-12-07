// {{csc:}} / {{vsc:}} tables are fetched at build time and written into staged pages.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expandConceptMatrices } from '../src/ingest/concept-matrix.mjs'

const CS = {
  resourceType: 'CodeSystem',
  content: 'complete',
  concept: [
    { code: '1', display: 'Immediate' },
    { code: '2', display: 'Very urgent' }
  ]
}

async function expand(page) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdbook-csc-'))
  fs.writeFileSync(path.join(dir, 'page.md'), page)
  const asked = []
  const real = globalThis.fetch
  globalThis.fetch = async (url) => {
    asked.push(String(url))
    return new Response(JSON.stringify(CS), { status: 200, headers: { 'Content-Type': 'application/fhir+json' } })
  }
  try {
    await expandConceptMatrices(dir, 'https://tx.example/fhir')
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
