import { test } from 'node:test'
import assert from 'node:assert/strict'
import { forgeTarget } from '../src/forge.mjs'

const gh = (repo, server) => ({ GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: repo, ...(server ? { GITHUB_SERVER_URL: server } : {}) })

test('forgeTarget: nothing outside CI', () => {
  assert.equal(forgeTarget({}), null)
})

test('forgeTarget: GitHub project, user page, and an unset server URL', () => {
  assert.deepEqual(forgeTarget(gh('Acme/docs', 'https://github.com')), { forge: 'github', origin: 'https://acme.github.io', base: '/docs/' })
  assert.equal(forgeTarget(gh('acme/Acme.github.io', 'https://github.com')).base, '/')
  assert.equal(forgeTarget(gh('acme/docs')).forge, 'github')
})

test('forgeTarget: Forgejo Actions on Codeberg; the `pages` repo is the user page', () => {
  assert.deepEqual(forgeTarget(gh('acme/docs', 'https://codeberg.org')), { forge: 'codeberg', origin: 'https://acme.codeberg.page', base: '/docs/' })
  assert.equal(forgeTarget(gh('acme/pages', 'https://codeberg.org/')).base, '/')
})

test('forgeTarget: a self-hosted Forgejo or Gitea gives no guess', () => {
  assert.equal(forgeTarget(gh('acme/docs', 'https://git.example.org')), null)
})

test('forgeTarget: Woodpecker for codeberg.org', () => {
  const env = { CI: 'woodpecker', CI_REPO_OWNER: 'acme', CI_REPO_NAME: 'docs', CI_FORGE_URL: 'https://codeberg.org' }
  assert.deepEqual(forgeTarget(env), { forge: 'codeberg', origin: 'https://acme.codeberg.page', base: '/docs/' })
  assert.equal(forgeTarget({ ...env, CI_FORGE_URL: 'https://git.example.org' }), null)
})

test('forgeTarget: GitLab reads CI_PAGES_URL as GitLab computed it', () => {
  assert.deepEqual(forgeTarget({ GITLAB_CI: 'true', CI_PAGES_URL: 'https://group.gitlab.io/docs' }), { forge: 'gitlab', origin: 'https://group.gitlab.io', base: '/docs' })
  assert.deepEqual(forgeTarget({ GITLAB_CI: 'true', CI_PAGES_URL: 'https://docs.example.org' }), { forge: 'gitlab', origin: 'https://docs.example.org', base: '/' })
  assert.equal(forgeTarget({ GITLAB_CI: 'true' }), null)
})

test('forgeTarget: Forgejo Runner v7 names; FORGEJO_ACTIONS is never taken for GitHub', () => {
  const env = { FORGEJO_ACTIONS: 'true', FORGEJO_REPOSITORY: 'acme/docs', FORGEJO_SERVER_URL: 'https://codeberg.org' }
  assert.equal(forgeTarget(env).origin, 'https://acme.codeberg.page')
  assert.equal(forgeTarget({ FORGEJO_ACTIONS: 'true', FORGEJO_REPOSITORY: 'acme/docs' }), null)
  assert.equal(forgeTarget({ ...env, FORGEJO_SERVER_URL: 'https://git.example.org', GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: 'acme/docs' }), null)
})
