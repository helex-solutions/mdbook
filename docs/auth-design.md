# Authentication — design

Status: **implemented** — config, build-time ACL + `acl.json`, `mdbook serve` with verify and
trust-proxy modes, theme widget, Action deploy target, multi-space portal ingest
(`source.spaces`). Still tracked: silent session renewal, title-leak-free menus. This document specifies the `auth:`
capability: gating a built site behind OpenID Connect (Keycloak being the primary target) with
per-section rules and per-page overrides. The wider architecture — how this fits the Owlexicon wiki, the Helex suite
and the `wiki-ssg` export — lives in the helex-tx spec series (`OWLEXICON.01`); this document is
the mdbook-level contract the implementation follows.

## Goals and non-goals

**Goals**

- Real, server-side enforcement: an unauthorized visitor never receives a protected page's HTML,
  its images, or its text via the search index.
- Per-section access rules plus per-page frontmatter overrides (Confluence-style restrictions).
- Helex/Keycloak SSO: pointing `auth.issuer` at the same realm an existing app uses means a user
  signed in there reaches the docs without a second login (the IdP's SSO cookie completes the
  redirect silently).
- A site with no `auth:` block builds and behaves exactly as today.

**Non-goals**

- **GitHub Pages (or any dumb static host) cannot enforce anything.** Client-side gating on such
  a host is cosmetic — the files are world-readable. A gated site's production entry point is
  `mdbook serve` (below), behind a TLS-terminating reverse proxy.
- No privilege vocabulary. The site checks **role names** from the token; mapping organizational
  privileges to roles is the identity provider's (or the authoring system's) job.
- No user management, no self-registration, no session UI beyond sign-in/out.

## Config

```yaml
# .mdbook/config.yml
auth:
  issuer: https://sso.example.org/realms/htx
  clientId: owlexicon
  # clientSecret: ${AUTH_OIDC_CLIENT_SECRET}  # optional — confidential client; env-resolved
  scopes: [openid, profile]
  logout: idp                             # idp (default) | local — see `mdbook serve`
  reauthAfterLogout: true                 # logout: local only — prompt after a deliberate sign-out
  roleClaims: roles                       # dotted paths, comma-separated fallbacks
                                          # e.g. "realm_access.roles,resource_access.owlexicon.roles"
  access: public                          # site default: public | authenticated | [role, …]
  rules:                                  # per-section rules; longest path match wins
    - path: internal/**
      access: [editor, admin]
    - path: handbook/**
      access: [wiki-handbook, admin]
  session:
    secret: ${AUTH_SESSION_SECRET}        # cookie-signing key; env-resolved
    maxAge: 8h
  # Alternative to issuer verification — trust an authenticating gateway instead (see below):
  # trustProxy:
  #   userHeader: X-Auth-Request-User
  #   rolesHeader: X-Auth-Request-Groups
  # Accept tokens from more than one IdP (verify mode):
  # issuers:
  #   public:   { issuer: https://idp-a.example.org }
  #   internal: { issuer: https://idp-b.example.org, jwksUrl: https://…/jwks, audience: docs }
```

Normalization follows the `normalizeOpenapi` pattern in `src/config.mjs` (dual
`clientId`/`client-id` naming, `enabled: false` kill switch, `${VAR}` resolved from the build/run
environment and never written into the site — the `openapi.specs.*.headers` precedent).
`openapi.auth` falls back to the top-level `auth` block, so the try-it console and the site gate
share one realm and client configured once.

Every key falls back to the environment variable its ecosystem already uses, so a container is
fully configured from env alone:

| Config key | Env fallback |
|---|---|
| `issuer` | `AUTH_OIDC_AUTHORITY` (also `OAUTH_ISSUER`) |
| `clientId` | `AUTH_OIDC_CLIENT_ID` (also `OAUTH_CLIENT_ID`) |
| `clientSecret` | `AUTH_OIDC_CLIENT_SECRET` |
| `scopes` | `AUTH_OIDC_SCOPE` (space-separated; also `OAUTH_SCOPE`) |
| `roleClaims` | `AUTH_ROLE_CLAIMS` |
| `access` | `GUEST_DISABLED=true` forces at least `authenticated` |
| `session.secret` | `AUTH_SESSION_SECRET` |

(`AUTH_OIDC_*` are the Helex runtime-config names; `OAUTH_*` and `AUTH_ROLE_CLAIMS`/`GUEST_DISABLED`
are the legacy ones. The `issuers` map mirrors the Helex backend's
`…auth.oidc.issuers.<name>.{issuer-uri, jwk-set-uri, audience}` semantics.)

Per-page override, in frontmatter:

```yaml
---
access: [admin]        # or: authenticated | public
---
```

Effective ACL = page frontmatter → longest-matching rule → site default. For `owliki`-format
projects the same value can arrive per page node in `pages.json` (`access` field — an additive
extension of the wiki-ssg contract) and as site defaults in `space.json`'s `ssg.auth` block; the
repo's own config wins, as with every other `ssg` field.

## Build-time changes

The build stays static-host-compatible; auth adds metadata, it does not change page output:

1. **ACL resolution** — during staging (`stageContent`, `src/build.mjs`), compute each page's
   effective ACL and emit **`acl.json`** next to the dist:

   ```json
   {
     "default": "public",
     "rules": [ { "path": "internal/**", "access": ["editor", "admin"] } ],
     "pages": { "/internal/keys": ["admin"] },
     "assets": [ { "prefix": "/attachments/42/", "access": ["editor", "admin"] } ]
   }
   ```

   The `assets` block covers attachments belonging to protected wiki pages (attachments are
   keyed by page id), so images embedded in a protected page inherit its ACL.
2. **Search exclusion** — VitePress emits one local search chunk for the whole site
   (`assets/chunks/@localSearchIndex*.js`), so whoever can fetch that chunk can read the title
   and body text of every page in it. The chunk's prefix is pinned in `acl.json` at the site
   default, which makes its audience exactly "sessions that satisfy the site default"; a page is
   then indexed only when that audience can also open the page (`isSearchable`, `auth/acl.mjs`).
   Pages that fail the test get `search: false` frontmatter — the existing lever, already used
   for redirect stubs and the OAuth callback page.

   So on a public site only public pages are indexed; on a site gated at `viewer` every `viewer`
   page is indexed and an `admin`-only page is not. The first cut excluded every protected page
   outright, which was safe but left a wholly gated site with an empty index — nothing was
   public, so nothing was indexed, and search returned no results for anything.

   The cost is that a stricter page stays unsearchable even for readers who *can* open it. The
   fix is per-audience index chunks (one index per distinct access set, the matching one served
   per session); it needs the theme to stop importing VitePress's hardcoded index path.
3. **Auth pages are not built** — the 403 body and the post-logout landing are rendered by
   `serve` itself, self-contained (inline CSS, no scripts), from `src/auth/pages.mjs`.

   They have to be. Both are shown to someone the ACL is currently refusing: a reader without
   the role, or a reader who has just signed out and is anonymous again. Under a role
   site-default, `/assets/` is protected like everything else, so a built page reaches them with
   its stylesheet and scripts 403'd and renders as raw markup. Publishing `/assets/` instead is
   not available — VitePress emits one content chunk per page there, so that would publish every
   gated page.

   Routes under `/auth/` are also always `public` in the manifest: they hold no documentation,
   and inheriting a role site-default meant a reader who had just signed out was bounced from
   the "Signed out" page back to the login page.

   The 403 page offers "Back to the site" only when the site root is readable by that session —
   on a wholly gated site it is not, and the link would return to the same denial.

### Leak model (v1)

Content, assets and search: never leak — enforced per request. A page's text is also in
its JavaScript chunk under `/assets/` (`staff_marking-guide.md.<hash>.js` and its
`.lean.js` twin), which client-side navigation fetches; `mdbook build` adds each protected
page's chunks to `acl.json` at the page's own access. Until v1.14 they were not, and any
reader the site default let in could fetch a gated page's text by its chunk name. A site
built with an older version must be rebuilt. The chunk *names* of all pages are in
`hashmap.json` and in every page's HTML, so the paths of protected pages are visible, as
their titles already are. Search additionally never
carries text a reader of the index chunk could not open directly. Sidebar/nav **titles** of
protected pages are baked into the JS bundle and hidden client-side per session — a known,
accepted v1 leak (documented to users). Follow-ups that remove it: per-session menu delivery,
or fully separate per-audience builds.

## `mdbook serve`

A third CLI command beside `build` and `dev`: a small Node server (dependency: `jose`) that
serves the built dist and enforces `acl.json`. Deployed behind nginx (TLS); it is the production
entry point for any site with protected content.

### Verify mode (default)

- **Server-side Authorization Code + PKCE** against `auth.issuer` (discovery via
  `/.well-known/openid-configuration`). A `clientSecret` is honoured if configured (it never
  reaches a browser); PKCE alone is sufficient for a public client.
- Endpoints:
  - `GET /auth/login?returnTo=…` — starts the redirect;
  - `GET /auth/callback` — server-side code exchange; sets the session; redirects to `returnTo`;
  - `GET /auth/logout` — drops this site's session and lands on the generated
    `signed-out` page. **Global by default** (`auth.logout: idp`): RP-initiated
    logout via `end_session_endpoint` ends the realm session, so the reader is
    signed out of every application sharing it — what "sign out" is normally
    taken to mean.

    `auth.logout: local` keeps it to this site, for a deployment whose sibling
    applications must not be disturbed. That mode never contacts the provider,
    so it still works when the provider is down — but the realm session
    survives, and the next login would complete silently as the same person,
    making "sign out, then sign in as someone else" impossible. So a deliberate
    local sign-out leaves a short-lived marker and the next login asks for a
    fresh one (`prompt=login`); arriving with a live session from another
    application stays silent, which is the point of sharing a realm.
    `auth.reauthAfterLogout: false` turns that prompt off;
  - `GET /auth/session` — `{ user, roles }` JSON for the theme; `401` when anonymous.
- Session: **signed HttpOnly cookie** carrying subject, display name, roles, expiry. No token in
  browser storage, and no `?token=` query parameters on asset URLs — the cookie is what lets a
  plain `<img>` load a protected attachment.
- Session lifetime is fixed in v1 (expiry re-runs the redirect, invisible while the IdP's SSO
  session is alive). **Silent renewal is designed-for, post-v1**: the code exchange is
  server-side, so `serve` can keep the refresh token and extend sessions sliding-window-style —
  server state only, no cookie-format or endpoint change.
- Per request: route → `acl.json` → serve | `302` to `/auth/login` (anonymous) | self-contained
  `403` page naming the missing role (authenticated, missing role).
- Multi-issuer: `auth.issuers` maps issuer → JWKS; keys selected by issuer + `kid`, JWKS cached
  per issuer, failed fetches never cached.
- Access log includes the username and the ACL decision — the attachment point for
  deployment-side audit forwarding.

### Trust-proxy mode

For deployments where a gateway already authenticates (oauth2-proxy, Cloudflare Access, nginx
`auth_request`): `auth.trustProxy` names the identity/roles headers and `serve` skips
verification. Mutually exclusive with verify mode, and safe **only** when `serve` is unreachable
except through the gateway. (This mirrors the verify-vs-trust split in the Helex backend:
`tedy.auth.oidc.*` vs `tedy.auth.jwt.enabled`.)

## Theme

A new `src/theme/auth.mjs`, registered in `src/theme/index.mjs` and configured through the same
config → bundle → `themeConfig` path as `openapi`:

- fetches `/auth/session`; renders sign-in/sign-out and a user badge in the nav bar;
- hides sidebar/nav entries the session's roles cannot access (cosmetic layer over server
  enforcement, never instead of it);
- after login, returns the reader to the page they originally requested.

The OpenAPI try-it console keeps its own in-browser PKCE flow (`src/theme/oidc.mjs`) — it needs a
real access token for cross-origin API calls; it simply inherits issuer/client from the shared
config.

## Deployment recipes

- **Linux server, published from the build (the primary target)** — CI builds the site and ships
  the dist + `acl.json` to an own Linux server over SSH (rsync), where a **systemd-managed
  `mdbook serve`** runs behind nginx. The GitHub Action grows a deploy target for this
  (host/path/key inputs), so a repo goes content-push → built → live on its own server with no
  third-party hosting in the path — explicitly replacing Cloudflare Pages + Access setups.
- **nginx + serve** — nginx terminates TLS and proxies to `mdbook serve` (the shape the suite's own
  quick-start nginx configs use). The `serve` port must not be reachable directly.
- **Docker** — one image running `mdbook serve --project /site`; config via env
  (`AUTH_OIDC_AUTHORITY`, `AUTH_OIDC_CLIENT_ID`, `AUTH_SESSION_SECRET`, optionally
  `AUTH_OIDC_CLIENT_SECRET` — see the env table above).
- **Same-origin with a Helex suite** — mount the docs under a path of the suite origin and point
  `auth.issuer` at the suite's `AUTH_OIDC_AUTHORITY`; the Keycloak SSO cookie makes sign-in
  invisible for suite users.
- **Gateway-fronted** — oauth2-proxy or similar in front, `serve` in trust-proxy mode. The
  gateway alone is hostname-granular; per-section rules still come from `serve`.

When `auth:` is configured, `serve` **is** the deployment — there is no supported gated
deployment without it. Multi-space portals (several wiki spaces under one origin, Confluence
style) are first-class: `source.spaces` mounts each wiki-ssg export under its own section,
portal rules match mounted paths (`api/**`), a space's exported `ssg.auth` becomes rules scoped
to its mount, attachments are namespaced per mount — one `acl.json`, one `serve` process, one
login for the whole portal.

## Macro parity contract

mdbook's build-time renderers are the static half of the Owlexicon macro registry: diagrams
(`src/markdown/diagrams.mjs`), wiki links (`src/markdown/owliki-links.mjs`), structure
definitions (`src/ingest/structure-definition.mjs`), concept matrices
(`src/ingest/concept-matrix.mjs`), tabsets/collapsibles/cards, OpenAPI blocks. A macro added to
the wiki editor must either reduce to one of the canonical syntaxes in
[`owliki-compatibility.md`](owliki-compatibility.md) or land its static renderer here in
the same change — that compatibility matrix is the contract document between the two codebases.
