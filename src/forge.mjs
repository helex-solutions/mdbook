// Where a CI build will be published, read from the environment of the forge
// that runs it. Used only to guess the site's base path and canonical URL when
// the site does not set them (`--base`, `site.base`, `site.url`, MDBOOK_BASE).
//
// Returns { forge, origin, base } or null when nothing can be guessed:
//
//   GitHub Actions      https://<owner>.github.io/<repo>/  (user page: /)
//   GitLab CI           CI_PAGES_URL, which GitLab computes itself
//   Codeberg            https://<owner>.codeberg.page/<repo>/  (repo `pages`: /)
//                       from Forgejo Actions or Woodpecker running for codeberg.org
//   other Forgejo/Gitea a self-hosted instance has no fixed Pages host: null
//
// Forgejo and Gitea runners may also set GITHUB_ACTIONS and GITHUB_REPOSITORY,
// so GitHub is recognised by its server URL and by FORGEJO_ACTIONS being unset,
// not by those two alone. Unset GITHUB_SERVER_URL on GitHub means github.com.
export function forgeTarget(env = process.env) {
  // Forgejo Runner v7+ documents FORGEJO_ACTIONS, FORGEJO_SERVER_URL and
  // FORGEJO_REPOSITORY; earlier runners set only the GITHUB_* names.
  const forgejo = env.FORGEJO_ACTIONS === 'true'
  const repoName = (forgejo && env.FORGEJO_REPOSITORY) || env.GITHUB_REPOSITORY
  const gh = (forgejo || env.GITHUB_ACTIONS === 'true') && Boolean(repoName?.includes('/'))
  const server = hostOf((forgejo && env.FORGEJO_SERVER_URL) || env.GITHUB_SERVER_URL || (gh && !forgejo ? 'https://github.com' : ''))

  if (env.GITLAB_CI === 'true' && env.CI_PAGES_URL) {
    try {
      const u = new URL(env.CI_PAGES_URL)
      return { forge: 'gitlab', origin: u.origin, base: u.pathname }
    } catch {
      return null
    }
  }

  if (gh && server === 'github.com') {
    const [owner, name] = repoName.split('/')
    const userPage = name.toLowerCase() === `${owner.toLowerCase()}.github.io`
    return { forge: 'github', origin: `https://${owner.toLowerCase()}.github.io`, base: userPage ? '/' : `/${name}/` }
  }

  // Forgejo Actions (GITHUB_* as above) or Woodpecker (CI_REPO_*, CI_FORGE_URL).
  const repo = gh
    ? repoName.split('/')
    : env.CI === 'woodpecker' && env.CI_REPO_OWNER && env.CI_REPO_NAME
      ? [env.CI_REPO_OWNER, env.CI_REPO_NAME]
      : null
  const host = gh ? server : hostOf(env.CI_FORGE_URL || '')
  if (repo && host === 'codeberg.org') {
    const [owner, name] = repo
    return { forge: 'codeberg', origin: `https://${owner.toLowerCase()}.codeberg.page`, base: name === 'pages' ? '/' : `/${name}/` }
  }
  return null
}

function hostOf(url) {
  try {
    return new URL(url).host.toLowerCase()
  } catch {
    return ''
  }
}
