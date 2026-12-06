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
// Forgejo and Gitea runners also set GITHUB_ACTIONS and GITHUB_REPOSITORY, so
// GitHub is recognised by GITHUB_SERVER_URL, not by those two alone. Older
// GitHub runners did not always set GITHUB_SERVER_URL; unset means github.com.
export function forgeTarget(env = process.env) {
  const gh = env.GITHUB_ACTIONS === 'true' && env.GITHUB_REPOSITORY?.includes('/')
  const server = hostOf(env.GITHUB_SERVER_URL || (gh ? 'https://github.com' : ''))

  if (env.GITLAB_CI === 'true' && env.CI_PAGES_URL) {
    try {
      const u = new URL(env.CI_PAGES_URL)
      return { forge: 'gitlab', origin: u.origin, base: u.pathname }
    } catch {
      return null
    }
  }

  if (gh && server === 'github.com') {
    const [owner, name] = env.GITHUB_REPOSITORY.split('/')
    const userPage = name.toLowerCase() === `${owner.toLowerCase()}.github.io`
    return { forge: 'github', origin: `https://${owner.toLowerCase()}.github.io`, base: userPage ? '/' : `/${name}/` }
  }

  // Forgejo Actions (GITHUB_* as above) or Woodpecker (CI_REPO_*, CI_FORGE_URL).
  const repo = gh
    ? env.GITHUB_REPOSITORY.split('/')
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
