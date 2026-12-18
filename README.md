# mdbook

A Markdown + metadata static-site generator for tutorials, specifications and books.
It turns **Owliki** wiki exports and **GitBook** repositories into a fast, searchable,
themeable, multilingual website — and ships as a **GitHub Action**.

Built on [VitePress](https://vitepress.dev) (which uses `markdown-it`), so Owliki's
"smart text" runs natively.

## Showcase

Real sites built with mdbook — click a thumbnail for the live site (see
[Reference projects](#reference-projects) for each one's `.mdbook/config.yml`):

<table>
<tr>
<td width="50%" valign="top"><a href="https://hl7.lt"><img src="docs/assets/mdbook-hl7lt.png" alt="HL7 Lithuania Registry built with mdbook"></a></td>
<td width="50%" valign="top"><a href="https://helex-solutions.github.io/ib-portfolio/"><img src="docs/assets/mdbook-portfolio.png" alt="Portfolio built with mdbook"></a></td>
</tr>
<tr>
<td align="center"><a href="https://hl7.lt"><b>HL7 Lithuania Registry</b></a><br><sub>National FHIR IG registry · <code>owliki</code> source</sub></td>
<td align="center"><a href="https://helex-solutions.github.io/ib-portfolio/"><b>Portfolio</b></a><br><sub>Personal site · <code>gitbook</code> source</sub></td>
</tr>
</table>

**Examples to start from.** [mdbook-examples](https://github.com/helex-solutions/mdbook-examples)
has small, complete projects, from a single page to a private course, one per kind of site:
rich pages, two languages, linked notes, a course with quizzes and slides, API references,
a site with its own plugin, and a site built from an Owliki export. Copy a folder and
change the text.

## Features

- 🔎 **Search** — built-in local full-text search (no external service)
- 🎨 **Skins** — swappable themes (`default`, `ocean`, `paper`, plus brand skins `helex`, `taltech`)
- 🧭 **Menu** — nav & sidebar auto-generated from your content; extendable or overridable in config. On a plain folder tree each top-level section gets its own sidebar, folders sort before files, and a page can set `sidebarTitle` to keep its menu label short
- 🧵 **Orientation at scale** — breadcrumbs above every page, a **Related** block cross-linking the same document id across parallel trees (a spec ↔ its validation ↔ the story it traces from), and **prerequisites**: a page names what to read before it, shown above its text with the whole path, and the pages it leads to list it in turn
- 🕸️ **Linked from + graph** — opt-in: under each page, the pages that link to it and a small graph of its neighbourhood, built from the links already in the text (see [Links between pages](#links-between-pages))
- 📚 **Bibliography** — opt-in: `[@key]` citations resolved against a BibTeX file, numbered per page with a reference list (see [Bibliography](#bibliography))
- 🧩 **Plugins** — optional features shipped in `plugins/`, each off until a site turns it on. Nine so far: `http-run` (a request the reader can run), `quiz` (a self-check), `math` (formulas), `wikilinks` (`[[Page]]` links and `![[image]]` embeds), `feedback` ("was this page useful?"), `comments` (a discussion kept on your own server), `questionnaire` (a FHIR Questionnaire as a form, scored in the browser), `grading` (quizzes checked and recorded on the server) and `terminology` (concept tables from a FHIR terminology server). A site can also keep plugins of its own in `.mdbook/plugins/`, and a plugin can add pages, such as a glossary or an index; see [Plugins](#plugins) and [A site's own plugins](#a-sites-own-plugins)
- 🌍 **Multilingual** — first-class locales (default language at `/`, others under `/<lang>/`)
- 🧩 **Owliki smart-text** — callouts, tabsets, links-list/grid-list, `+++` collapsibles, `page:`/`cs:`/`vs:`/`concept:` links, `files/` images, page icons, GitBook card tables
- 📊 **Diagrams** — draw.io (including the wiki's versioned `{{drawio:name}}` macro, which always resolves to the newest saved version), Mermaid, and PlantUML (opt-in server, see `diagrams:`)
- 👁️ **Preview mode, hidden data and variables** (designed, not yet built) — render one Markdown string inside a host application with the site's own pipeline, with `{{obf:LABEL}}` hidden-data chips and `$<uuid>` variables that only the host resolves (see [`docs/preview-design.md`](docs/preview-design.md))
- 💻 **Code** — Shiki highlighting for every fenced block; a fence that cites a source file (```` ```43:58:src/Foo.java ````) is highlighted by the file's extension and captioned with the path
- 📄 **PDFs** — a PDF stored in the repo is published like a page: listed in the menu, previewed inline and downloadable (see [PDFs](#pdfs))
- 🖨️ **PDF export** — the opposite direction: a **Download PDF** control on every page turns the page, a section with all its subpages, or the whole book into a document — numbered, with a cover and contents. Needs the [md2pdf](https://github.com/helex-solutions/md2pdf) service (see [PDF export](#pdf-export)). Every site prints properly from Ctrl-P regardless
- 🌐 **OpenAPI** — render one or many OpenAPI 3.1 / 3.0 / Swagger 2.0 documents into searchable reference pages, from a whole document down to a single operation, with an optional try-it console authenticated via OpenID Connect (see [OpenAPI](#openapi))
- 🔗 **Terminology** — `{{csc:}}`/`{{vsc:}}` concept tables fetched from a FHIR server at build time, with the `terminology` plugin; `{{def:}}` renders an include card naming the definition
- 🏷️ **SEO** — per-page titles/descriptions, `sitemap.xml`, canonical + Open Graph/Twitter tags, JSON-LD and `robots.txt`. Descriptions, languages and site URL are read from the Owliki export when authored (site URL also auto-detected in CI), with first-paragraph/CI inference as the fallback; page **tags** are emitted as `<meta name="keywords">`
- 💬 **Comments** — optional [Giscus](https://giscus.app) (GitHub Discussions) box per page (see [Comments](#comments-github-discussions))
- 🖥️ **Presentation mode** — a fullscreen, chrome-free view with prev/next controls for showing pages to an audience; a page with `slides: true` is shown one slide at a time, so a whole talk can be one page (see [Presentation mode](#presentation-mode))
- 🔍 **Zoom** — a −/+ control in the nav bar scales the article (80–200%, remembered per browser); pair it with `theme.wide` for dense reference tables
- 🔐 **Authentication** — gate the site (or sections of it, or single pages) behind OpenID Connect (Keycloak), enforced server-side by `mdbook serve` (see [Authentication](#authentication))
- 🔢 **Versions** — several versions of one site, each under its own address (`/v1/`, `/v2/`), with a version switcher that keeps the reader on the same page and a note on older versions pointing at the current one (see [Versions](#versions))
- 🗂️ **Multi-space portals** — compose several Owliki wiki-ssg exports into one site, each space mounted under its own section with its own sidebar and access rules (see [Multi-space portals](#multi-space-portals))
- 🚀 **Publishing anywhere** — a GitHub Action for GitHub Pages, and an image that builds on GitLab CI, Codeberg (Forgejo Actions or Woodpecker) or a Forgejo server, guessing the base path and site URL from the CI it runs in (see [`docs/deployment.md`](docs/deployment.md#other-forges-gitlab-codeberg-forgejo-woodpecker))

See [`docs/owliki-compatibility.md`](docs/owliki-compatibility.md) for the full
Owliki → mdbook feature matrix.


## Installation

Pick the one that matches how the site is published:

| Way to run it | Use when | Needs |
|---|---|---|
| **GitHub Action** | the site builds in CI (Pages, or rsync to your own server) | nothing — [Quick start](#quick-start--a-new-project) |
| **`npx`** | local authoring and preview | Node ≥ 20 |
| **Docker** | you host it yourself, especially with authentication | a container runtime |
| **Image in another CI** | GitLab, Codeberg, Forgejo, Woodpecker | the image as the job container — [recipes](docs/deployment.md#other-forges-gitlab-codeberg-forgejo-woodpecker) |

```bash
# Local — no install; npx fetches the repo and runs it
npx github:helex-solutions/mdbook build --project .
npx github:helex-solutions/mdbook dev   --project .

# Self-hosted — generic image, your site mounted at /site
docker run -d --name docs --restart unless-stopped \
  -p 127.0.0.1:8080:8080 -v /srv/docs/mysite:/site \
  ghcr.io/helex-solutions/mdbook
```

The image is public, so that pull needs no login — but it is published **on demand**, not on
every push, so `:latest` can be behind `main`. Upgrading is a pull plus a container *replacement*:
`docker restart` keeps the old image and silently changes nothing. Both are in
[`docs/deployment.md`](docs/deployment.md#upgrading).

An **authenticated** site must be served by `mdbook serve` (the Docker row above, or Node on the
host) — a static host cannot enforce access. Full instructions, including the nginx location and
publishing from CI, are in [`docs/deployment.md`](docs/deployment.md); identity provider setup is
in [Authentication](#authentication).

## Quick start — a new project

The quickest start is a copy of one of the [examples](https://github.com/helex-solutions/mdbook-examples):
each folder is a whole project. To start from nothing:

1. **Add a `.mdbook/` config folder** to your content repo:

   ```yaml
   # .mdbook/config.yml
   site:
     title: My Docs
     lang: en
   source:
     format: gitbook          # gitbook | owliki  (auto-detected if omitted)
   theme:
     skin: default            # default | ocean | paper | helex | taltech | hl7lt
   search: true
   ```

   Also add `.mdbook/.gitignore` with `.cache/` and `dist/`.

2. **Add a deploy workflow** `.github/workflows/mdbook.yml`:

   ```yaml
   name: Publish site
   on:
     push: { branches: [main] }
     workflow_dispatch:
   permissions: { contents: read, pages: write, id-token: write }
   concurrency: { group: pages, cancel-in-progress: true }
   jobs:
     build:
       runs-on: ubuntu-latest
       steps:
         - uses: actions/checkout@v7
         - id: mdbook
           uses: helex-solutions/mdbook@v1.16.2  # pin to a release tag (see Versioning)
           with: { project: . }
         - uses: actions/configure-pages@v6
         - uses: actions/upload-pages-artifact@v5
           with: { path: ${{ steps.mdbook.outputs.site }} }
     deploy:
       needs: build
       runs-on: ubuntu-latest
       environment: { name: github-pages, url: ${{ steps.deployment.outputs.page_url }} }
       steps:
         - id: deployment
           uses: actions/deploy-pages@v5
   ```

3. **Enable GitHub Pages** → repo *Settings → Pages → Source: GitHub Actions*.
   (Pages on a **private** repo needs a paid plan; public repos work on the free plan.)

4. **Push to `main`.** The workflow builds and publishes to `https://<owner>.github.io/<repo>/`.

> **Base path is auto-detected** in CI: `/<repo>/` for a project page, or `/` for a
> custom domain (a `CNAME` file) or an `<owner>.github.io` user/org page. Override with
> `site.base:` in config, the `base:` action input, or `--base`. A `CNAME` in the project
> (root, `public/`, or `.gitbook/assets/`) is copied into the published site.

### Versioning

Pin the action to a **release tag** (e.g. `helex-solutions/mdbook@v1.16.2`) so your site builds are
deterministic — `main` can move without silently redeploying your site. See the
[releases](https://github.com/helex-solutions/mdbook/releases). Use `@main` only if you want the
latest, unreleased changes.

There is deliberately **no floating `@v1`** to track: a moving major tag would redeploy your site
on someone else's schedule, which is the thing pinning exists to prevent. Every published tag is an
exact version, so `@v1` resolves to nothing — upgrade by changing the pin.

**Upgrading from `v1.7.0`.** Two things change for wiki-export sites, both one line each. From
`v1.8.0` there is nothing to do — `v1.8.1`, `v1.8.2` and `v1.8.3` are patches, and `v1.9.0` adds
PDF export, which does not exist for a site until `pdf.server` names the md2pdf service. `v1.10.0`
adds a *Page + subpages* download to that export, which is likewise inert without one.

`v1.10.1` puts a ceiling on how large a multi-page export may be — 200 pages or 32 MB, whichever
it reaches first — and answers `413` above it rather than assembling a document heavy enough to
exhaust the serving process. A site whose own book is bigger than that and which was relying on
the slow path should raise `pdf.maxPages` and `pdf.maxBytes`, or set either to `0`; see
[How big an export may be](#how-big-an-export-may-be).

`v1.11.0` adds three things, each of which does not exist for a site until its config names it:
`links:` (a "Linked from" list and a link graph under each page), `bibliography:` (`[@key]`
citations against a BibTeX file) and `plugins:` (bundled optional features, all off by default —
the first is `http-run`, a request in a code block that the reader can run). It also fixes
`npx github:helex-solutions/mdbook`, which failed to resolve its own dependencies in `v1.10.1`,
and from this version on pushing a release tag publishes the Docker image by itself.

`v1.12.0` adds a second plugin, `quiz`: a self-check the reader answers on the page. Like every
plugin it is off until a site's config turns it on, so nothing changes for a site that does not.

`v1.13.0` adds four more plugins, off like the others: `math` (formulas), `wikilinks`
(`[[Page]]` links), `feedback` (a "was this page helpful" vote) and `comments` (discussion under a
page, for a site that signs its readers in). The last two keep what readers write in a data
folder; see [Where plugins keep data](#where-plugins-keep-data).

It also closes a gap in `mdbook serve` that every site with access rules should upgrade for: the
index page of a gated folder was served to anyone who asked for the folder's address without the
trailing slash (`/staff` rather than `/staff/`). The other pages of the folder were not affected.

`v1.14.0` adds two more plugins, off like the others: `questionnaire` (a FHIR Questionnaire as a
form, scored, stored per reader and optionally sent on to a FHIR server) and `grading` (quizzes
checked on the server, with a results table). `wikilinks` gains `aliases:` and `![[Page]]` embeds.
A site with graded quizzes must be served by `mdbook serve`: the answer key is kept in the built
site's `_private/` folder, which a plain static host would hand out.

`comments.mapping` must read `owliki` if it carried the retired name. Both spellings resolved to
the same discussion term — the page code — so changing the word keeps every existing thread; a
config left alone stops threading by page code instead of silently threading by something else.
The page code is published as `<meta name="owliki:page">`, and the earlier tags under the former
name are no longer emitted.

`{{def:}}` renders an include card naming the definition rather than a StructureDefinition element
tree. The viewer that drew the tree came from a package this project no longer depends on, and the
Helex equivalent does not yet ship in a form a static site can use. Sites that never shipped
`resources/structure-definition/` — every wiki-published one — already saw the card and are
unaffected.

`v1.15.0` has one change every site with access rules should rebuild for: a protected page's
text was also in a JavaScript chunk under `/assets/`, which `mdbook serve` handed to any reader
the site default let in. The build now holds each chunk to its page's access; a site picks this up
only when it is built again.

Two changes publish more than before. An image kept beside the pages, rather than in
`.gitbook/assets`, is copied into the site when a page shows it — until now it was dropped and its
alt text shown — so upgrading publishes images existing pages already point at. And a cell merged
with `||` keeps its text; markdown-it-attrs used to hide it.

The rest is new and does nothing until a site uses it: `slides: true` for a talk on one page,
`prerequisites:` in frontmatter, `![[image.png]]` embeds, score expressions in a questionnaire,
plugins kept in the site's own `.mdbook/plugins/` (code from the site's repository now runs at
build and at server start), plugins that add pages, and the base path and site URL guessed on
GitLab, Codeberg and Forgejo (see [`docs/deployment.md`](docs/deployment.md)).

`v1.16.0` moves the concept tables (`{{csc:…}}`, `{{vsc:…}}`) into a plugin, `terminology`, off
like the others. A wiki-export site that shows those tables adds one line,
`plugins: { terminology: true }`, next to its `tx-server:`; until it does, the build says so and
leaves the include as written. A language switcher that used to land on a 404 for an untranslated
page now lands on the nearest translated page above it, with a note. The rest is new and does
nothing until a site uses it: `translationOf:` to pair translations under other names, and
`versions:` for several versions of one site (see [Versions](#versions)).

`v1.16.1` changes only versioned sites: an older version's pages are marked `noindex` and get no
`sitemap.xml`, and an older version may use `http-run` when it names no `proxy:` origins.

`v1.16.2` changes only the OpenAPI try-it console: its fields start with the document's examples,
a body goes out with the media type the document names, and `$ref` parameters are shown.

Nothing else changes, and GitBook sites (`format: gitbook`, and anything auto-detected) need
nothing at all.

**To publish a new mdbook version:**

```bash
scripts/release.sh v1.16.3 --title "v1.16.3 — what changed"   # patch; v1.17.0 for features
```

The script tags what `origin/main` is now, never the local checkout, and stops if `main`'s checks
have not passed there. A tag on a commit that a force-push has since orphaned still builds, and
produces an image of a tree the repository no longer has. That has happened. It drafts the release
notes from the titles of the pull requests merged since the last tag and opens them in `$EDITOR`.
Nothing is tagged until you have read them and answered `y`. `--notes FILE` uses notes you wrote,
and `--dry-run` shows everything and does nothing.

Pushing the tag publishes the Docker image: `ghcr.io/helex-solutions/mdbook:1.16.3`, and
`:latest` as well because that is a plain release number. A pre-release (`v2.0.0-rc1`) publishes
its own tag and leaves `:latest` alone, so nobody gets a release candidate from an untagged pull.
The *Docker image* workflow is still dispatchable by hand for a one-off build from a branch. A
pull request that changes the `Dockerfile` or that workflow runs it up to its smoke test, without
publishing.

Two things the script cannot do for you, and it reminds you of the first:

- **List the release on the Marketplace.** A release created from the command line is not listed
  there. Open the release's edit page, tick *Publish this release to the GitHub Marketplace*, and
  update it.
- **Make a brand-new package public.** The first publish of a repository's image creates a
  *private* GHCR package, whatever the repository's own visibility, and the registry answers
  `unauthorized` rather than "not found" — which reads like a broken login. Flip it once, in the
  package's settings, and every later publish inherits it.

Then bump `@v1.16.2` → `@v1.16.3` in each consumer's `.github/workflows/mdbook.yml` and push —
a deliberate step, so upgrades are reviewed rather than automatic.

## Local preview

```bash
npx github:helex-solutions/mdbook build --project .   # build to .mdbook/dist
npx github:helex-solutions/mdbook dev   --project .   # live-reload dev server
npx github:helex-solutions/mdbook serve --project .   # production server (auth-enforcing)
```

(`npx` clones the public repo and runs it; no npm publish needed. Requires Node ≥ 20.)

## Configuration reference — `.mdbook/config.yml`

```yaml
site:
  title: My Space              # falls back to space.json names / repo name
  description: One-line summary
  lang: en                     # default locale
  base: /                      # set to /repo/ for GitHub project pages
  url: https://example.org/    # optional canonical URL (auto-detected in CI);
                               #   enables sitemap.xml, canonical + Open Graph URLs
  logo: /.gitbook/assets/logo.png
  image: /.gitbook/assets/social.png  # optional Open Graph / social image (falls back to logo)
  web: https://example.org     # optional: base for cs:/vs:/page: web links

source:
  format: gitbook              # gitbook | owliki  (auto-detected if omitted)
  spaces:                      # owliki only — multi-space portal (see Multi-space portals)
    handbook: spaces/handbook  #   mount key -> wiki-ssg export dir
    api: spaces/api
  pdf: true                    # gitbook only — publish repo PDFs as pages, i.e. PDFs IN
                               #   (see PDFs; not to be confused with the `pdf:` block below)
  exclude:                     # hide files/folders from BOTH the pages and the menu
    - CLAUDE.md                #   bare name -> matches at any depth
    - _templates               #   folder name -> the whole subtree
    - agents/notes             #   path -> matches from the content root
    - "*.draft.md"             #   `*` within a segment, `**` across segments

versions:                      # several versions of the site (see Versions)
  - name: v2                   #   this project, at the site's base; shown as its label
    label: v2 (current)
  - name: v1                   #   another project folder, at <base>v1/
    path: versions/v1

# PDF export — pages OUT as PDFs, via the md2pdf service. See PDF export below.
# Unset means the feature does not exist for this site; there is no `pdf: true`.
pdf:
  server: http://md2pdf:18509  # REQUIRED — naming the server is the switch
  token: ${MD2PDF_TOKEN}       # if the service requires one (env, never inline)
  scope: [page, subpages,      # which downloads to offer; the first of them
          book]                #   is what the button does on a plain click
  theme: site                  # site (the site's own skin) | plain | helex |
                               #   helex-onepager — or any theme md2pdf mounts
  maxPages: 200                # refuse a multi-page export larger than this
  maxBytes: 32mb               #   ...or heavier than this (0 disables either)
  numbered: true               # prefix 1. / 1.1 into heading text
  format: A4
  margin: { top: 18mm, right: 16mm, bottom: 20mm, left: 16mm }
  css: ./.mdbook/pdf.css       # extra stylesheet, applied last

# Site authentication — see the Authentication section below.
auth:
  issuer: https://sso.example.org/realms/htx   # OIDC issuer (or env AUTH_OIDC_AUTHORITY)
  clientId: owlexicon                          # public or confidential client
  access: public                # site default: public | authenticated | [role, …]
  rules:                        # per-section access; a page overrides via `access:` frontmatter
    - path: internal/**
      access: [editor, admin]

# API reference — see the OpenAPI section below.
openapi:
  specs:                       # name -> local file or URL; pages cite the name
    petstore: ./api/petstore.yaml
  sort: path                   # source (default) | path | summary
  tryIt: true                  # interactive console (default: true)
  retries: 3                   # attempts per URL source (default: 3; 1 = no retry)
  auth:                        # only what an OpenAPI document cannot declare
    clientId: docs-portal
    scopes: [openid, profile]
    redirectUri: /oauth2/callback

theme:
  skin: default                # default | ocean | paper | helex | taltech | hl7lt
  wide: false                  # true = full-width layout (sidebar hard left, aside
                               # hard right) for wide tables / reference docs

# `search: true|false`, or an object to keep specific pages out of the index
# (they stay published — one huge generated page can otherwise dominate it).
search:
  enabled: true
  exclude:
    - glossary.md
    - CHANGELOG.md

# Links between pages (optional) — "Linked from" and a link graph under each
# page. `links: true` turns on both; see Links between pages below.
links:
  backlinks: true
  graph: true

# Bibliography (optional) — a BibTeX file for [@key] citations. A path from the
# project root (or .mdbook/), or { file, title } to rename the "References" heading.
bibliography: references.bib

# Plugins (optional) — features shipped with mdbook that are OFF unless named
# here. `true` turns one on; a section turns it on with options. See Plugins below.
plugins:
  http-run: true

# Comments (optional) — Giscus / GitHub Discussions, mounted after each page.
comments:
  provider: giscus
  repo: owner/repo
  repoId: R_xxx
  category: Announcements
  categoryId: DIC_xxx
  mapping: owliki          # thread by the stable wiki page code (else: pathname, title, …)

# Helex terminology (optional) — FHIR server for cs:/vs: links. Concept tables
# ({{csc:}}/{{vsc:}}) need the terminology plugin, which uses this server unless it names one.
tx-server: https://your-helextx-host/api/fhir

# Diagrams (optional). Mermaid and draw.io need nothing configured. A ```plantuml
# fence, however, is RENDERED BY A SERVER: the source is encoded into a URL and
# every reader's browser fetches the picture from it. There is no default, so
# without this setting a plantuml fence renders as a code block and neither the
# build nor a reader contacts anyone. Set it to opt in — the public server, or
# preferably your own.
diagrams:
  plantumlServer: https://www.plantuml.com/plantuml

# Footer (optional) — shown on every page. Both fields allow inline HTML/links.
footer:
  message: Open source · Collaborative · Interoperable
  copyright: © 2026 Example Org

# Menu — added on top of the auto-generated nav/sidebar.
nav:
  - text: Home page
    link: https://example.org
sidebarExtra:
  - text: Appendix
    items:
      - { text: Glossary, link: /glossary }
# sidebar: [ ... ]             # set to fully OVERRIDE the generated sidebar

# Per-locale menu overrides (multilingual sites). By default the shared `nav`
# above is reused for every locale with its internal links localized
# (/build -> /lt/build); set a locale's `nav` here to fully control its labels
# and links, and `label` to rename it in the language switcher.
locales:
  lt:
    label: Lietuvių
    nav:
      - { text: Pradžia, link: /lt/ }
      - { text: Versijos, link: /lt/build }

build:
  out: .mdbook/dist
```

### Source formats

| Format | Detected by | Layout |
|---|---|---|
| `gitbook` | `SUMMARY.md` | `README.md` (home) + `SUMMARY.md` (nav) + `.gitbook/assets` |
| `owliki` | `pages.json` (in `__source/`, `input/`, or `source/`) | `space.json` + `pages.json` + page markdown (+ `attachments/`) |

> **Renamed.** The wiki-export format's former name is **no longer accepted** — a config
> still carrying it fails the build, naming the value to replace it with. Change
> `source.format` to `owliki`; nothing else in the config changes.

**`SUMMARY.md` dialects.** Both GitBook's and mdBook's `SUMMARY.md` are understood. The
first `#` heading is the book title and is not shown. After it, a GitBook `## Group` heading and
an mdBook `# Part` title each open a sidebar group, and bulleted entries nest by indent. mdBook's
unbulleted prefix and suffix chapters — `[Introduction](README.md)` alone on a line — sit at the
top level, outside any group. The one ambiguity is settled that way round: a file with no title
line loses its first part heading, which is read as the title.

**Plain doc trees (no `SUMMARY.md`).** With the `gitbook` format, `SUMMARY.md` is optional:
point mdbook at any folder of markdown and it builds a **per-section sidebar automatically**
from the directory tree (each top-level folder gets its own sidebar so pages stay small on
large repos). Folder labels come from a `README.md` H1 (else the folder name); page labels
from each file's first H1 (a `sidebarTitle` frontmatter overrides either). Folders come first, by label.
Pages whose file name leads with a number or a spec ID (`01-overview.md`, `TEDY.01-code-system.md`)
follow in file-name order (`01-…` before `10-…`), then the rest by label; a spec with a sub-number
(`TEDY.01.1-…`) nests under its parent page (`TEDY.01-…`) in the same folder. A link to a folder's
`README.md` reaches the folder's page. Add a `SUMMARY.md`
later to take manual control of the nav. Arbitrary markdown is also **hardened** for the Vue
compiler — a stray `<Placeholder>`/`</tag>` or `{{ … }}` in prose (common in API specs) is
escaped instead of crashing the build; real HTML, autolinks and code are left intact.

A menu label defaults to the page's first H1 (a folder's, to its `README.md` H1). When that
heading is long or cryptic, set a short label without touching the heading:

```yaml
---
sidebarTitle: ACC.11 Posting
---

# ACC.11 — Posting Rules (Common Spec, Consolidated)
```

### PDFs

A PDF stored in the content repo is published like a markdown page. `specs/handbook.pdf`
becomes the page `/specs/handbook` — listed in the folder-tree menu next to the markdown
pages (with a PDF icon), reachable by breadcrumb, and rendering the file inline with **Open**
and **Download** actions. The file itself is published at its own repo-relative path
(`/specs/handbook.pdf`), so links to it — and links written before mdbook, pointing at the
file in the repo — resolve too.

The rules follow the ones markdown already uses:

- **A markdown page of the same name wins.** With `spec.md` next to an exported `spec.pdf`,
  `/specs/spec` stays the authored page and the PDF stays a plain download. Nothing is
  generated over a page you wrote.
- **`README.pdf` is the folder's index**, at any depth — `reports/README.pdf` is `/reports/`.
- **The page title is the file name**, prettified the way folder-tree labels are:
  `annual-report_2026.pdf` → *Annual Report 2026*.
- **`source.exclude` applies**, so a draft or an internal folder is hidden from the pages and
  the menu in one place. The assets directory (`.gitbook/assets`) and dot-directories are
  skipped — those files are already published as assets.
- **On a gated site** the PDF inherits the access of the page that previews it, so the file
  cannot be fetched around the page (see [Authentication](#authentication)).
- **Not in the search index.** The page carries none of the PDF's text — its body is the
  preview card — so indexing it would add a result whose only searchable words are the file
  name. It stays in the menu and on its breadcrumb trail; it is only absent from search.

Set `source.pdf: false` to keep PDFs out of the site entirely.

**Breadcrumbs and related pages.** Every page gets a breadcrumb trail, and pages whose
filenames start with the same document id in *different* top-level sections are cross-linked
under a **Related** block — so `specifications/acc/ACC.11-…` and
`validations/specifications/acc/ACC.11-…-validation` point at each other. Ids listed in
`traces-from:` / `traces-to:` frontmatter are linked too. Recognised id forms are dotted
(`ACC.11`, `ACC.11.3`) and dashed (`ACC-US-010`, `FLOW-BP-003`); pages without one simply get
no Related block.

**Prerequisites.** A page can name what to read before it:

```yaml
---
prerequisites:
  - Sampling theorem        # a page's title, file name or alias
  - "[[Units]]"             # the same, written as a wikilink
  - ../basics/notation.md   # or a link
---
```

The page then shows **Before this page** above its text, with the whole path — prerequisites of
prerequisites, each after what it needs — folded underneath when it is longer. Each named page
shows **Leads on to** below its text. No plugin and no config: it is worked out when the site is
built, within the page's own language and space.

- A name that matches no page, a page naming itself, and prerequisites that go round in a circle
  are reported in the build log. The build goes on; a circle is cut where it was found.
- On a site with sign-in, a title is shown on a page only if it is public or under exactly the
  same rule, as for "Linked from".
- Not in presentation mode. The link graph does not draw prerequisites differently from links.

**Owliki layout.** An Owliki wiki export — or a hand-authored equivalent — is `space.json`
(space metadata), `pages.json` (the page tree) and one markdown file per page. The metadata
and page directories are configurable:

```yaml
source:
  format: owliki
  meta: source          # holds space.json + pages.json + attachments/  (default: __source)
  pages: source/pages   # page markdown, one file per slug
```

`pages.json` is a tree of nodes; each node has a stable `code` and one `contents` entry per
language (`name`, `slug`, `lang`):

```json
[
  {
    "code": "build",
    "contents": [
      { "name": "Builds",   "slug": "build",    "lang": "en" },
      { "name": "Versijos", "slug": "versijos", "lang": "lt" }
    ]
  }
]
```

Owliki page bodies use `breaks: true` (a single newline becomes `<br>`), so keep each
paragraph on one line. Images are attachments: `![](files/<id>/<file>)` (served from
`/attachments/…`). See **[helex-solutions/mdbook § reference projects](#reference-projects)**
for complete, working `space.json` / `pages.json` examples.

**Multilingual.** The default language (`site.lang`) is served at the root (`/…`) and other
locales under `/<lang>/…` (VitePress i18n); a language switcher appears automatically.

- *gitbook*: add a `<lang>/` subdirectory with its own `SUMMARY.md` + `README.md` + pages
  (e.g. `lt/…`). `.gitbook/assets` is shared; slugs are parallel (`/build` ↔ `/lt/build`).
  Where a translation lives under another name, say so in its front matter, the way a link
  would name the original (relative to the page, or from the project folder with a leading `/`):

  ```markdown
  ---
  translationOf: ../../guide/start.md
  ---
  ```

  The switcher then goes from `/guide/start` to `/lt/gidas/pradzia` and back. Pages naming the
  same original are paired with each other too. A `translationOf` that names no page of the
  site, or a page in the same language, is reported in the build log and ignored.
- *owliki*: each language has its own slug (from `pages.json`), so routes differ
  (`/build` ↔ `/lt/versijos`). mdbook generates **redirect stubs** so the language switcher
  still lands on the correct translation. Per-locale menu labels/links come from `locales`
  in the config.

A page with no translation does not send the switcher to a missing page: the switcher lands on
the nearest page above it in the other language (a folder's page, or that language's home). In a
portal that is the space's home in that language when the space has one. There a short note says
the page the reader was on is not translated, with a link back to it; the note goes once they
move on. These redirects are kept out of `sitemap.xml` and carry `noindex`. In a portal, a
`page:` link on a translated page goes to the target's translation when it has one.

**Card grids.** A bullet list tagged `{.card-grid}` renders as a responsive card grid. Each
item may carry an image (cover), a heading (title), text (description) and links tagged
`{.button}` (rendered as action buttons; add `.secondary` for an outlined variant). Use
`{.card-grid .cards-row}` for a horizontal (image-left) layout.

```markdown
- ![](/.gitbook/assets/base.png)
  ### LT Base
  Core Lithuanian FHIR Implementation Guide.
  [Latest Build](https://build.fhir.org/ig/HL7LT/ig-lt-base){.button}
  [History](https://hl7.lt/fhir/base/history.html){.button .secondary}
{.card-grid}
```

## PDF export

**This is the opposite direction from [PDFs](#pdfs) above.** That section is about
PDFs *stored in the repo*, published as pages — PDFs **in**. This one turns
*pages* into PDFs — **out**. They are configured by two different keys:
`source.pdf` for the first, the top-level `pdf:` block for this one.

With it enabled, every page carries a **Download PDF** control in the nav bar. It
is a split button: clicking it downloads the page, and the caret beside it offers
the wider documents.

| `pdf.scope` entry | Button | What the document contains |
|---|---|---|
| `page` | **This page** | the page, on its own |
| `subpages` | **Page + subpages** | the page and every page under it in the menu |
| `book` | **Whole book** | every page in the site, in menu order |

`subpages` and `book` come out as one document with a cover, a table of contents
and numbered sections — `1. Guide`, `2. Installing`, and `2.1`, `2.2` inside
each. `subpages` is the one most readers want: a section of a handbook is a
document someone can actually be handed, where the whole site is a book nobody
reads in one sitting.

All three are enabled by default. `scope` is also an **order** — its first entry
is what a plain click does, so `scope: [subpages, page, book]` makes the section
the default download and leaves the single page in the menu.

### What "under it in the menu" means

The **menu**, not the folder. The subtree is taken from the sidebar the reader
navigated, so a `SUMMARY.md` that files a page under a chapter it shares no path
with still exports as the menu reads. In the auto folder-tree layout the two are
the same thing anyway.

Asked from a page with no children, `subpages` gives exactly what `page` gives —
the same document, that page's own frontmatter layout directives included — so
the control never fails on a leaf page. Asked from the home page, it is the whole
menu, which is the book.

### What it needs

A rendering service, [**md2pdf**](https://github.com/helex-solutions/md2pdf),
because a PDF needs a layout engine and mdbook's runtime image deliberately has
no browser in it. It is a separate container:

```yaml
# docker-compose.yml
services:
  docs:
    image: ghcr.io/helex-solutions/mdbook:latest
    # …
  md2pdf:
    image: ghcr.io/helex-solutions/md2pdf:latest
    restart: unless-stopped        # no published port — docs reaches it
```

```yaml
# .mdbook/config.yml
pdf:
  server: http://md2pdf:18509
```

Naming the server **is** the switch — there is no `pdf: true`, so configuration
and behaviour cannot disagree. This is the same shape `diagrams.plantumlServer`
uses.

### How it works

The PDF is built from the **built page**, not from the markdown, so what a reader
reads and what gets filed cannot diverge. `mdbook serve` assembles the document
from its own `dist/`, inlines the stylesheet and images, and posts it to md2pdf.

The browser never talks to md2pdf. That is what lets **access control apply to the
export**: on a gated site a reader cannot export a page they cannot read, and a
multi-page export contains exactly the pages *that reader* may see — the rest are
listed at the end rather than silently dropped. A `subpages` export is refused
outright if the reader may not read the page it was asked from.

**The feature therefore needs `mdbook serve`.** On a statically hosted site
(GitHub Pages) there is no endpoint to answer, so the control hides itself rather
than offering something that cannot work.

### Printing without it

`print.css` is part of the theme, so **every** mdbook site prints properly from
Ctrl-P whether or not md2pdf exists: chrome hidden, article full width, the light
palette, long tables repeating their header row across pages, code wrapped rather
than clipped, and external link URLs printed after the link.

### Themes

`pdf.theme` picks the document's look:

| | |
|---|---|
| `site` (default) | the site's own skin — the PDF looks like the page |
| `plain` | unstyled baseline: readable type, sane tables |
| `helex`, `helex-onepager` | brand documents, with a title block and a per-page footer |

`GET /themes` on your md2pdf is the authoritative list, and the build checks
`pdf.theme` against it — a typo is a warning while someone is watching a build,
not a 400 when a reader clicks.

A named theme can take a logo — `pdf.logo: ./.mdbook/logo.png`, inlined at build
time — and `pdf.css` is applied last, so a deployment can adjust one without
forking it.

**More themes are mounted, not bundled.** md2pdf reads extra theme directories
from `MD2PDF_THEMES_DIR`, so a deployment adds its own without a new image:

```yaml
  md2pdf:
    image: ghcr.io/helex-solutions/md2pdf:latest
    volumes:
      - ./brand-themes:/themes:ro
    environment:
      MD2PDF_THEMES_DIR: /themes
```

That is where a theme carrying **another organisation's** visual identity
belongs — a wordmark, a palette from their brand manual and their postal address
are theirs, and a public image containing one would let anyone render a document
that looks as though it came from them.

### Per-page layout

A page that is one wide reference table can say so in its frontmatter:

```yaml
---
pdf: { orientation: landscape, margins: narrow, scale: 0.9, tables: fit }
---
```

| Key | Values |
|---|---|
| `orientation` | `portrait` (default), `landscape` |
| `margins` | `narrow`, `normal`, `wide` |
| `scale` | `0.5`–`1.5` |
| `tables` | `fit` — shrink wide tables to the page instead of overflowing it |

These apply to a single-page export only; a `subpages` or `book` export of
several pages ignores them, because a dozen pages each claiming a different page
box cannot all be honoured. (A `subpages` export that collapses to one page is a
single-page export, and does honour them.)

### How big an export may be

A `subpages` or `book` export is assembled **in the serving process**, which
serves everybody, so it has a ceiling. Over it, the download answers `413` with
the numbers in it rather than producing a short document that looks complete:

```
this export is 2422 pages and the limit is 200 — download a section at a
time, or raise pdf.maxPages for this site
```

| Key | Default | Checked |
|---|---|---|
| `pdf.maxPages` | `200` | before any page is read, so an oversized export costs nothing |
| `pdf.maxBytes` | `32mb` | as the document grows, stopping at the page that crosses it |

Two ceilings because they fail differently. Page count is a poor proxy for
weight — images are inlined as `data:` URIs, so a page is *hundreds* of
kilobytes, and a hundred screenshot-heavy pages outweigh a thousand plain ones —
while the byte count cannot be known before the work is done. Both count only
the pages **the reader asking may open**, since access control is applied first.

`0` turns either off for a deployment that has measured its own site.

**Why it matters on a big site.** The document is far more expensive than its
own size: every page is parsed on the way through, so peak memory runs about an
order of magnitude above the bytes. A 2400-page export measured as an
out-of-memory kill of the server — which, with `restart unless-stopped`, makes
one reader's click an outage for everyone. `docs/pdf-design.md` §4.2 has the
measurements, and §4.3 explains why streaming is md2pdf's problem rather than a
knob here.

### Heading numbering

`pdf.numbered` (on by default) numbers `h2`–`h4` as `1.`, `1.1`, `1.1.1`,
**prefixed into the heading text** rather than drawn with CSS counters — so the
numbers survive copy-paste and PDF text extraction, which is the point of having
them. A heading that already begins with a number (`17 — Module dependencies`) is
left exactly as authored, and the table of contents is generated from the same
pass, so the two cannot disagree.


## OpenAPI

Point mdbook at one or more API documents and embed them in your pages. **OpenAPI 3.1**,
3.0 and Swagger 2.0 are all accepted; documents may be local files or URLs.

```yaml
openapi:
  specs:
    petstore: ./api/petstore.yaml
    billing:  https://api.example.com/openapi.json
```

A document behind authentication takes headers, with `${VAR}` resolved from the build
environment — a token belongs in CI, never in a config file:

```yaml
openapi:
  specs:
    mpi:
      url: https://api.example.com/api/mpi/api-docs
      headers:
        Authorization: Bearer ${API_TOKEN}
```

The token is used only to fetch the document; it is never written to the built site or the
cache. If the variable is unset, mdbook says so by name and falls back to the cached copy
rather than failing the build.

Documents are read **at build time**, not in the browser. That means the site works on an
air-gapped network, the docs are pinned to the spec they were built from, and — unlike a
client-side viewer — your API does **not** need to allow CORS from the docs site. A resolved
document is cached, so a later build still succeeds if a remote spec is briefly unreachable.

A URL source is fetched up to three times before that cached copy is used, because the
documents are served by live services and a restart or a proxy hiccup makes one attempt fail
and the next succeed — publishing a stale API reference over a blip that lasted a second. Set
`openapi.retries` to change the count (`1` disables retrying). A local file and a missing
`${VAR}` are never retried: neither heals by asking again. Each failed attempt is logged with
the reason it failed, and when every attempt fails the reason is reported with the spec.

> **Localhost is refused.** The resolver rejects `localhost`, `127.0.0.1`, RFC1918 addresses
> and `.local` / `.internal` / `.corp` hostnames as unsafe, so a spec URL pointing at a
> development server on the same machine never loads — it fails with
> `Unable to resolve $ref pointer`, before any request is made. Use a file path for a local
> document.

### Embedding — from whole document to one operation

```
{% openapi src="petstore" %}                            the whole document
{% openapi src="petstore" tag="Pets" %}                 one tag
{% openapi src="petstore" path="/pets" %}               every method on a path
{% openapi src="petstore" path="/pets" method="get" %}  one operation
{% openapi src="petstore" operation="listPets" %}       one operation, by operationId
{% openapi src="petstore" webhook="newPet" %}           a 3.1 webhook
{% openapi-schema src="petstore" name="Pet" %}          one schema
```

Each block expands to **markdown** — headings, parameter/response tables, descriptions — so
operations appear in the page outline and in site search like any other content, and work
with no JavaScript. Only the try-it console is interactive.

### Collapsed by default

A document with hundreds of operations is unreadable fully expanded, so each operation's
detail renders inside a `<details>` and starts **closed** — the page reads as a scannable
list of `METHOD /path` rows. The heading stays outside the fold, so anchors, deep links and
the page outline are unaffected, and because the detail is still in the HTML (merely closed)
it remains fully searchable and prints expanded.

```yaml
openapi:
  collapsed: true    # default; false renders every operation expanded
```

Override per block with `collapsed="false"`:

```
{% openapi src="petstore" operation="listPets" collapsed="false" %}
```

### Order and filtering

Operations render in the document's own order by default — for a generated document that is
whatever order the framework happened to emit, which is rarely useful to a reader. Sort them
instead:

```yaml
openapi:
  sort: path         # source (default) | path | summary
```

`path` groups an endpoint's methods together and orders the groups alphabetically, with the
methods themselves in REST order (GET, POST, PUT, PATCH, DELETE…) rather than alphabetically,
so reading a path top to bottom follows the lifecycle. `summary` sorts by the operation's
description. Override per block with `sort="path"`.

A page carrying eight or more operations also gets a **filter box** under its title. Typing
narrows the list live — matching method, path and summary, with multiple words all having to
match — and hides any section heading left with nothing under it. It is progressive
enhancement: without JavaScript the full list is still there, and site search still finds
every operation, because the filter only hides what is already rendered.

### Base URL

The console sends requests to the document's declared `servers`. A generated document often
names the address the *service* sees itself on — springdoc emits `http://127.0.0.1:8080` —
which no reader can reach, so mdbook resolves the base in this order:

1. an explicit `server:` in config (per spec, or one default for all);
2. any declared server that is not loopback;
3. **the origin the document was fetched from** — reachable by definition, since the build
   just used it.

```yaml
openapi:
  server: https://api.example.com   # default for every spec
  specs:
    billing:
      url: https://api.example.com/billing/api-docs
      server: https://staging.example.com   # override for one spec
```

### Fields start filled in

The console fills each field from the document, so a reader can press **Send** at once and
still change any value first. A parameter takes, in this order, its own `example`, the first
of its `examples`, its schema's `example`, the first of the schema's `examples`, then the
schema's `default`. The body takes its media type's `example` or the first of its `examples`.
A field the document gives no value for stays empty.

The body goes out with the media type the document names for it (`application/fhir+json`,
`application/xml`), not always `application/json`. Parameters and request bodies may be
`$ref`s to `components`; they are documented and offered in the console under their own
names.

### Calling an API that sends no CORS headers

An API served from the same origin as its own frontend has no reason to send CORS headers —
so a docs site on a *different* origin cannot call it from the browser, and the console
reports `Failed to fetch`. Rather than widening the API's exposure, proxy it through the dev
server: the browser then only talks to the docs' own origin, and CORS never applies.

```yaml
openapi:
  proxy:
    /api: https://api.example.com
```

Applies to `mdbook dev` only. Leave the console's **server** field empty to use it — an empty
field falls back to the page's own origin, which is what the proxy is listening on.

The API document already declares *where* to authenticate — a `securityScheme` of
`type: openIdConnect` carries a discovery URL, and `type: oauth2` carries the endpoints.
mdbook reads those, so config only supplies what a document cannot know:

```yaml
openapi:
  tryIt: true
  auth:
    clientId: docs-portal          # public client
    scopes: [openid, profile, api.read]
    redirectUri: /oauth2/callback  # must be registered with your provider
    issuer: https://id.example.com/realms/x   # only if the spec declares no scheme
    audience: https://api.example.com         # optional
```

mdbook generates the page at `redirectUri` for you. Login is **Authorization Code with
PKCE** — the only flow that is safe for a client that cannot keep a secret. There is
deliberately no support for a client secret or the implicit flow, and the access token is
held in `sessionStorage` (gone when the tab closes), never placed in a URL.

Set `tryIt: false` to render the reference documentation without any console — useful when
the API is internal and only the docs are public.

## Docker

One generic image; the site is a **mounted volume**, so the same image serves every
installation and upgrading mdbook is a tag bump:

```bash
docker run -p 8080:8080 -v /srv/docs/mysite:/site ghcr.io/helex-solutions/mdbook
```

`/site` is a project directory (the one holding `.mdbook/config.yml`). `serve` needs a built
site: either build in CI and mount the result — the mount can then be read-only — or set
`MDBOOK_BUILD=1` to build on start. Any argument runs that command instead of serving, so a
one-shot build is `docker run -v /srv/docs/mysite:/site ghcr.io/helex-solutions/mdbook build`.
See [`docker-compose.example.yml`](docker-compose.example.yml) and
[`docs/deployment.md`](docs/deployment.md); a live example runs at
[tx.helex.dev/mdbook](https://tx.helex.dev/mdbook/) from [`demo/`](demo). Tags are
published on demand by the *Docker image* workflow — see
[publishing the image](docs/deployment.md#publishing-the-image).

Put nginx in front for TLS; when the site is mounted under a path, set `site.base` to match:

```nginx
location /mdbook/ {
    proxy_pass http://127.0.0.1:8080;
    proxy_set_header Host              $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-Host  $host;
}
```

## Multi-space portals

One deployment, many wiki spaces — the Confluence shape. Point `source.spaces` at several
wiki-ssg exports and each mounts under its key (`/handbook/…`, `/api/…`; locales under
`/<lang>/<mount>/…`) with its own sidebar; the nav gets one entry per space and a portal home
page linking the spaces is generated per locale.

```yaml
site: { title: Docs Portal, lang: en }
source:
  spaces:
    handbook: spaces/handbook   # dir with space.json / pages.json / pages/ / attachments/
    api: spaces/api
```

Cross-space `page:<space>/<slug>` links resolve internally when the target space is mounted
(by space code or mount key), attachments are namespaced per mount so page ids from different
Owliki instances cannot collide, and access control composes: portal-level `auth.rules` match
mounted paths (`api/**`), a space's exported `ssg.auth` arrives as rules scoped to its mount,
and per-page `access` works as everywhere else — one `acl.json`, one `serve` process, one login
for the whole portal.

## Versions

Several versions of one site, each under its own address, with a version switcher in the top
bar. List them in the config of the version that is current:

```yaml
versions:
  - name: v2              # this project, served at the site's base
    label: v2 (current)   # what the switcher shows; the name when left out
  - name: v1              # another project folder, served at <base>v1/
    path: versions/v1
```

- Each older version is a project folder of its own: its pages, its `SUMMARY.md`, and its own
  `.mdbook/config.yml` if it needs one. Keep it beside the current pages (`versions/v1`) or
  anywhere else; a folder inside the project is left out of the current version's pages.
- `mdbook build` builds the current version, then each older one in a process of its own into
  a folder of the same output (`v1/`), with the site's base and URL. No plugin or setting of
  one version reaches another. A version whose name is also a page or folder of the current
  version stops the build.
- The switcher lands on the same page in the other version where it has one, otherwise on the
  nearest page above it there, otherwise on that version's home. It reads which pages each
  version has from `versions.json`, written next to the current version's home.
- An older version's pages carry a note saying which version they belong to, with a link to the
  same page in the current version. They are marked `noindex` and get no `sitemap.xml`, so a
  search finds the current version's page.
- Older versions are served as plain files. Access rules, PDF export and plugins with server
  routes (`comments`, `feedback`, `grading`, `questionnaire`, and `http-run` with `proxy:`
  origins) work for the current version only, so an older version that turns one on stops the
  build with a message naming it. `http-run` without a proxy runs in the browser and is fine.
- `mdbook dev` shows one version: the current one, or an older one with `--project versions/v1`.
  The switcher there goes to each version's home.

To freeze a version, copy the current pages into `versions/<name>/` before the next one starts,
for example `git archive v1.0 | tar -x -C versions/v1`.

## Authentication

Gate the site — or sections of it, or single pages — behind OpenID Connect. Keycloak is the
primary target, but any OIDC provider with a discovery document works. Full design (threat
model, environment mapping, deployment recipes) in [`docs/auth-design.md`](docs/auth-design.md).

```yaml
auth:
  issuer: https://sso.example.org/realms/htx
  clientId: owlexicon
  access: public                 # site default: public | authenticated | [role, …]
  rules:                         # per-section rules; longest path match wins
    - path: internal/**
      access: [editor, admin]
```

A page overrides its section with frontmatter — `access: public | authenticated | [role, …]` —
Confluence-style. The build resolves everything into an `acl.json` manifest next to the dist;
enforcement is the job of the **`serve`** command:

```bash
mdbook serve --project . --port 8080        # behind nginx (TLS); --build to build first
```

Signing out ends the session at the identity provider, so the reader is signed out of every
application sharing that realm — what sign-out is normally taken to mean. `auth.logout: local`
keeps it to this site instead, for a deployment whose sibling applications must not be disturbed;
that mode then prompts for a fresh login on the next sign-in, so signing out and back in doesn't
silently return the same person.

`serve` performs the OAuth code + PKCE flow server-side and holds the session in a signed
HttpOnly cookie — no token ever reaches the browser, and a plain `<img>` can load a protected
attachment. Unauthenticated visitors are redirected to sign in; authenticated ones lacking the
role get a 403 page naming the role they are missing — rendered by `serve` itself, self-contained,
because a reader denied the site is denied its theme bundle too and a built page would reach them
unstyled. The post-logout landing is rendered the same way, for the same reason.

Gating the **whole** site (`access: [viewer]` with no public section) is supported and is a
different operational proposition: signing in no longer implies reading, so every new reader needs
a role assigned before they see anything. Give the realm a default role, or plan for that step.

**Search on a gated site.** The local search index is one static chunk, so everyone who can fetch
it can read the text of every page inside. `serve` gates that chunk at the site default, and the
build indexes a page only when that audience can also open the page — on a site gated at `viewer`
every `viewer` page is searchable, and a page restricted further (`access: [admin]`) is not
indexed at all, not even for an admin. Restrict a section only when you mean to lose it from
search as well; `search.exclude` is the lever when you want a page published but unindexed.

Bearer JWTs are accepted too, verified against the configured issuer(s) —
`auth.issuers` lets one site accept several IdPs. Behind a gateway that already authenticates
(oauth2-proxy, Cloudflare Access), skip verification and trust its headers instead:

```yaml
auth:
  trustProxy:
    userHeader: X-Auth-Request-User
    rolesHeader: X-Auth-Request-Groups
```

Secrets and identity config come from the environment when omitted from config —
`AUTH_OIDC_AUTHORITY`, `AUTH_OIDC_CLIENT_ID`, `AUTH_OIDC_CLIENT_SECRET`, `AUTH_SESSION_SECRET`,
`AUTH_ROLE_CLAIMS`, and `GUEST_DISABLED=true` to require login for the whole site.

Setting up the provider — realm, public client, the roles claim mdbook reads, federated login
(Google) and how to verify enforcement without a browser — is in
[`docs/keycloak.md`](docs/keycloak.md).

A gated site **cannot** live on GitHub Pages or any dumb static host — client-side gating on
such a host is cosmetic. Deploy the dist to your own server and run `serve` there; the GitHub
Action does this in one step:

```yaml
- uses: helex-solutions/mdbook@v1.8.1
  with:
    project: .
    deploy-target: deploy@docs.example.org:/srv/docs/site
    deploy-key: ${{ secrets.DOCS_DEPLOY_KEY }}
    deploy-post: sudo systemctl restart mdbook-docs   # only when acl/config changed
```

Sites without an `auth:` block build and deploy exactly as before, anywhere.

## Comments (GitHub Discussions)

mdbook can render a [Giscus](https://giscus.app) comment box after each page, backed by
**GitHub Discussions**. To enable it:

1. **Enable Discussions** on the repository: **Settings → General → Features → ☑ Discussions**.
2. **Install the giscus app** from <https://github.com/apps/giscus> and grant it access to the repo.
3. **Get the IDs**: open <https://giscus.app>, enter the repository, pick (or create) a Discussion
   **category** (e.g. *Comments*), then copy the generated `repoId` (`R_…`) and `categoryId` (`DIC_…`).
4. **Add a `comments` block** to `.mdbook/config.yml` and rebuild:

   ```yaml
   comments:
     provider: giscus
     repo: owner/repo
     repoId: R_xxxxx
     category: Comments
     categoryId: DIC_xxxxx
     mapping: owliki     # thread by the stable wiki page code (survives renames);
                         #   or use pathname / title / og:title
   ```

   The mapping's former name is **no longer accepted** — set it to `owliki` and every
   existing thread is kept, because the discussion term is the page code either way. The
   page code is also published as `<meta name="owliki:page">`.

Readers post with a one-time **“Sign in with GitHub”**; comments are stored as Discussions in the
repo (moderate/reply there or inline), and the widget follows the site's light/dark theme. Omit the
`comments` block to disable it.

## Links between pages

```yaml
# .mdbook/config.yml
links: true            # or { backlinks: true, graph: false }
```

With this set, every page that takes part in a link gets a block after its text:

- **Linked from** — the pages whose text links to this one, by title.
- **Graph** — the page in the middle, the pages it links to and is linked from around
  it, and the links among those neighbours. Each node is a link. At most 24 neighbours
  are drawn; the rest are counted beneath.

Nothing is written by hand: the index is built from ordinary Markdown links (relative,
absolute, to a folder's `README.md`, and Owliki `page:` links). Links inside code are
ignored. A page carries only its own neighbourhood, so a large site does not ship one
global graph.

On a site with [authentication](#authentication), a page is named on another page only
when it is public or falls under exactly the same access rule. A reader may therefore
miss a link to a restricted page, and never sees the title of one they cannot open.

The block is a navigation aid: it is left out of print and of a PDF export. Its two
headings are in English.

## Bibliography

```yaml
# .mdbook/config.yml
bibliography: references.bib
```

```markdown
REST was first described in a thesis [@fielding2000]. Several sources agree
[@bender2013; @rfc9110, sec. 9].
```

Each page numbers its citations in order of first use and ends with a **References**
list holding only the works it cites; a citation links to its entry. A page that already
has a **References** heading gets the list under it. The list is plain HTML in the page
body, so it is searchable, prints, and is part of a PDF export.

- One file per site, read from the project root or `.mdbook/`. A missing file fails the build.
- `[@key, p. 12]` adds a locator; `;` separates several works in one bracket.
- A key the file does not have is left on the page as written and listed in the build
  output, so a typo is visible in both places.
- One style: numeric citations, author–year–title entries, with the DOI or URL as a link.
  `{ file: references.bib, title: Kirjandus }` renames the heading.

## Plugins

A plugin is an optional feature that ships with mdbook, in the `plugins/` folder, behind
a switch. [`plugins/plugins.yml`](plugins/plugins.yml) lists every one, **all off by
default**. A site turns one on under the same key in its own config:

```yaml
# .mdbook/config.yml
plugins:
  http-run: true
```

With a plugin off, none of its code is loaded by the build, bundled into the site, or
served. A name mdbook does not ship fails the build and lists the ones it does.

| Plugin | What it adds |
|---|---|
| [`http-run`](#http-run--a-request-the-reader-can-run) | A Run button on ```` ```http run ```` code blocks |
| [`quiz`](#quiz--a-self-check-on-the-page) | ```` ```quiz ```` blocks become questions the reader answers and checks |
| [`math`](#math--formulas) | `$…$` and `$$…$$` formulas, typeset at build time |
| [`wikilinks`](#wikilinks--page-links) | `[[Page]]` links, aliases, `![[Page]]` embeds and `![[image.png]]`, counted by "Linked from" and the link graph |
| [`feedback`](#feedback--was-this-page-useful) | A yes/no question with an optional note under each page; needs `mdbook serve` |
| [`comments`](#comments--a-discussion-kept-on-your-own-server) | A discussion under each page for signed-in readers; needs `mdbook serve` and `auth:` |
| [`questionnaire`](#questionnaire--a-fhir-questionnaire-as-a-form) | A FHIR `Questionnaire` drawn as a form with a live score; under `mdbook serve` the response is stored and can be sent to a FHIR server |
| [`grading`](#grading--quizzes-checked-on-the-server) | Quizzes whose answers are checked on the server and recorded per reader, and a results table; needs `mdbook serve` and `auth:` |
| [`terminology`](#terminology--concept-tables-from-a-terminology-server) | `{{csc:}}` / `{{vsc:}}` concept tables, filled from a FHIR terminology server when the site is built |

### `http-run` — a request the reader can run

````markdown
```http run
GET https://hapi.fhir.org/baseR4/Patient?_count=1
Accept: application/fhir+json
```
````

The block is shown as highlighted HTTP with a **Run** button. Pressing it sends the
request and shows the status, the time taken, the response headers and the body (JSON is
indented) beneath, with a copy button on the body. The format is the usual one: request line, headers, a blank line, then
a body. Without `run` the block is an ordinary code sample.

**Many requests on one page.** Give a request a title and it becomes one collapsible
row showing the method, the title and the path:

````markdown
```http run title="Create a patient"
POST https://api.example.org/Patient
Content-Type: application/json

{ "name": "Mari Tamm" }
```
````

- The title is a real heading, one level below the section it sits in, so it is listed
  under **On this page** and found by search. Following such a link opens the row.
- Titled requests start collapsed. `collapsed: false` in the plugin's options opens them
  all; the word `open` or `collapsed` after the title settles one block either way.
- A page with three or more titled requests gets **Expand all / Collapse all** above the first.
- A request without a title is shown in full, as before.
- In print, a collapsed request shows only its row.

How it behaves:

- Nothing is sent until the reader presses Run.
- The request is made **by the reader's browser**, without cookies. The target server
  must therefore allow cross-origin calls (CORS); public test servers usually do.
- For a server that does not, a site running `mdbook serve` can name origins the server
  may call on the reader's behalf:

  ```yaml
  plugins:
    http-run:
      proxy: [https://api.example.org]
  ```

  Only those exact origins are contacted, and only with GET and HEAD unless you add
  `proxyMethods: [GET, POST]`. The server does not follow redirects, does not pass on the
  reader's cookies or sign-in, stops at 1 MB and 15 seconds, and on a site with
  [authentication](#authentication) answers only readers the site admits. On a static
  host and under `mdbook dev` there is no such route, and the browser calls directly.

  **What listing an origin means:** anyone who can open the site can have *the server*
  send a request to that origin, choosing the path, the headers and the body. The call
  arrives from the server's address, not the reader's. List an origin only if that is
  acceptable for everything reachable on it — never an internal service that trusts
  the docs server's address.
- There is no sign-in for the target API. For an API behind OpenID Connect use the
  [OpenAPI](#openapi) try-it console.

### `quiz` — a self-check on the page

````markdown
```quiz title="Methods"
? Which method replaces a resource and may be repeated without harm?
- `POST`
+ `PUT`
  > Right: the second `PUT` writes the same state again.
- `PATCH`

? Which of these are safe methods?
> A safe method only reads.
+ `GET`
+ `HEAD`
- `DELETE`
```
````

| Line starts with | Meaning |
|---|---|
| `?` | a question |
| `+` | a right answer |
| `-` | a wrong answer |
| `>` | feedback for the answer above it; before the first answer, an explanation of the question |
| anything else | continues the text above |

The reader picks answers and presses **Check**: each picked answer is marked right or
wrong, its feedback appears, and the block reports how many questions were right.
**Try again** clears it.

- A question with one `+` is answered with one choice; with several `+` it takes several
  and counts as right only when exactly the right ones are picked.
- Question, answer and feedback texts are inline Markdown: code, emphasis, links.
- The questions are ordinary HTML written at build time, so the page reads without
  script.
- A quiz that cannot be checked (a question with no `+`, or with fewer than two answers)
  fails the build and names the question.

**Self-check only.** The right answers are in the page for anyone who looks, and nothing
the reader picks is sent or stored. It is not a test to grade.

Options:

```yaml
plugins:
  quiz:
    reveal: true          # after Check, also mark the right answers that were not picked
    questionnaire: true   # add a link that downloads the quiz as a FHIR Questionnaire
    labels:               # the texts, for a site that is not in English
      check: Kontrolli
      retry: Proovi uuesti
      result: "Õigeid vastuseid: {right} / {total}"
      incomplete: Vasta kõigepealt kõigile küsimustele.
```

With `questionnaire: true` each quiz can be downloaded as a FHIR R5 `Questionnaire`:
every answer carries a weight (1 right, 0 wrong) and a read-only item sums the weights of
the chosen answers. Texts are plain there (Markdown marks are dropped). Two limits: feedback texts are not in it, since FHIR has no standard
place for them, and for a question with several right answers its sum counts each right
answer picked, while the page counts whole questions.

### `math` — formulas

```markdown
The area is $\pi r^2$.

$$
\int_0^1 x^2 \, dx = \frac{1}{3}
$$
```

`$…$` is a formula in the line; `$$…$$` on lines of its own is a displayed one. Formulas
are typeset with KaTeX **while the site is built**: the page carries finished HTML with
MathML beside it, and nothing is computed in the reader's browser. A formula prints,
and is in the [PDF export](#pdf-export), as it looks on the page.

- A dollar sign starts a formula only when it hugs its content: `$x$` is a formula,
  "from $5 to $10" is not. Write `\$` where a dollar sign would otherwise pair up.
- Formulas inside code are left alone.
- A formula KaTeX cannot read is shown in red with the reason as its tooltip, and
  reported in the build log.
- `macros:` under the plugin defines your own commands: `macros: { "\\RR": "\\mathbb{R}" }`.

### `wikilinks` — `[[Page]]` links

```markdown
[[Status codes]]                 a link to the page of that name
[[Status codes|the codes]]       with its own label
[[Status codes#Client errors]]   to a heading on it
[[#Summary]]                     to a heading on this page
```

A name matches a page by its file name or its title, ignoring case and the difference
between spaces, dashes and underscores. `[[folder/name]]` narrows it to a folder; among
several pages of one name, the one in the same language and the nearest folder wins.

- Each link is rewritten into an ordinary Markdown link before anything else reads the
  page, so ["Linked from" and the link graph](#links-between-pages) count it.
- The label is what you wrote, never the target's title, so the title of a page a
  reader may not open is not printed on one they may.
- A name that matches no page stays as written and is reported in the build log.
- Inside a table cell write the pipe as `\|`: `[[Page\|label]]`.

**Aliases.** A page answers to more names when its frontmatter lists them:

```markdown
---
aliases: [HTTP verbs, verbs]
---
```

`[[verbs]]` then finds it. A page's own name always wins over another page's alias of
the same spelling, and the build reports the clash.

**Embeds.** `![[Page]]` on a line of its own shows that page's text in place, set apart
under a link to the page; `![[Page#Heading]]` shows one section.

- The text is copied while the site is built, and **only when everyone who may read this
  page may also read that one**. Otherwise the line becomes a plain link, and the build
  log says so. A teachers-only page is therefore never copied onto a page students open.
- Headings of the embedded text become bold lines, so the page keeps its own outline.
- Relative links and images in it are re-pointed from the embedding page.
- An embed inside an embedded page is followed, three levels deep; a page is never
  embedded into itself.
- `![[Page]]` inside a sentence, a list item or a table cell is left as written.

**Images.** `![[wave.png]]` shows an image, anywhere in a line:

| Written | Shows |
|---|---|
| `![[wave.png]]` | the file of that name anywhere in the project, the copy nearest the page first |
| `![[img/wave.png]]` | the file at that path, from the page |
| `![[wave.png\|300]]` | 300 pixels wide; `300x200` sets the height too |
| `![[wave.png\|A sine wave]]` | with that text for readers who cannot see it |

It becomes an ordinary Markdown image. An image under a stricter access rule than the page
(a teachers-only folder, on a page every reader opens) is not shown, and the build log says so.
A name that matches no file is reported too.

**Images beside pages.** With or without this plugin, an image kept next to the pages — not in
`.gitbook/assets` — is copied into the site when a page shows it (`![](img/wave.png)`), under
the same access check. In v1.14 and earlier such an image was dropped and its alt text shown
instead, so upgrading publishes images that sites already pointed at.

On a site with sign-in, an image open to the whole site is bundled with the site's other files.
An image under a rule of its own (`staff/key.png` under `staff/**: [teacher]`) is published at
its own path, `/staff/key.png`, and `mdbook serve` holds it to that rule, as it does the page.

### `feedback` — "Was this page useful?"

```yaml
plugins:
  feedback:
    viewers: [teacher]    # roles that see the answers
```

Under each page the reader answers **Yes** or **No** and may add a note. Answers are
kept on the server, so the question appears only under `mdbook serve`; on a static host
and under `mdbook dev` it is not shown.

- **On a site with [sign-in](#authentication):** signed-in readers answer, one answer per
  reader per page; answering again replaces it. `anonymous: true` also admits readers who
  are not signed in, but only where the site's default access is `public` and the page is too.
- **On a site without sign-in:** anyone answers. There is no identity, so "one answer
  each" is only as good as the browser's memory. `anonymous: false` turns the plugin off.
- **Who sees the answers:** roles under `viewers` see each page's counts and notes under
  the question, and every page at `/_plugin/feedback/summary`. Notes are shown **without
  names**; the server does record who answered, to hold the one-answer rule. On a site
  without sign-in nobody has a role: read the files in the data folder.
- `labels:` sets the texts (`question`, `yes`, `no`, `note`, `send`, `thanks`, `summary`).

### `comments` — a discussion kept on your own server

```yaml
plugins:
  comments:
    mode: open              # open | private | moderated
    moderators: [teacher]   # roles that see, answer, approve and delete everything
```

Readers sign in with the site's own [sign-in](#authentication) — no outside account — and
write under the page. It needs `mdbook serve` with `auth:`; on a static host, under
`mdbook dev` or on a site without sign-in, nothing is shown.

| `mode` | Who sees a comment |
|---|---|
| `open` | everyone who may read the page |
| `private` | only its author and the moderators; a reader sees the threads they started and the answers in them |
| `moderated` | its author and the moderators, until a moderator approves it; then everyone who may read the page |

- **Changing the mode never widens an audience.** A comment keeps the mode it was written
  under: going from `private` to `open` does not publish what was asked in confidence,
  and going from `moderated` to `open` does not publish what was never approved. While a
  site is `private`, readers see only their own threads, whatever was written before.
- **Comments follow the page.** A reader who may not open a page gets none of its
  comments, and is not told whether it has any.
- **Editing** is for the author only. In `moderated` mode an edited comment waits for
  approval again.
- **Deleting** is for the author and for moderators, and removes the text from the
  server's disk. A comment that has answers leaves an empty "removed" line so the answers
  keep their place.
- Comments are plain text, 4000 characters at most, one level of replies.
- The name shown beside a comment is the reader's sign-in name. Where that is an e-mail
  address, the address is what other readers see.
- In `private` mode a moderator's own new thread is seen by moderators only; to reach
  students, answer in their threads or write on the page.
- `labels:` sets every text shown; see `LABELS` in `plugins/comments/index.mjs`.
- This is separate from [GitHub Discussions comments](#comments-github-discussions). If a
  site turns on both, both appear; choose one.

- **Removal by age:** `retentionDays: 400` removes a thread, whole, that many days after
  its last comment. Without it comments are kept until deleted.
- **Moderators' inbox:** above the comments of any page a moderator sees "Waiting for
  you": the pages with a comment to approve or a thread no moderator has answered.

Not built: notifications by e-mail. The inbox is the only signal that something waits.

### `questionnaire` — a FHIR Questionnaire as a form

````markdown
```questionnaire src="phq-9.json"
```
````

`src` names a FHIR `Questionnaire` (JSON, R4 or R5) kept beside the page; without `src`
the block's own content is the Questionnaire. The form is written into the page when the
site is built — it reads without script and prints as a blank form. Its text is not in
the site search.
In the browser:

- the **score** follows the answers, and is shown as valid only once every question it
  counts is answered ("3 of 9 items answered" until then);
- questions appear and disappear by their `enableWhen` rules;
- the texts switch between the **languages** the Questionnaire carries in `translation`
  extensions, starting in the page's own language;
- **Submit** names the required questions still open, or produces a FHIR
  `QuestionnaireResponse` to copy or download.

What FHIR has no place for — how a score is read — goes into the block, or into a file
beside the Questionnaire (`phq-9.scores.yml`):

````markdown
```questionnaire src="phq-9.json"
scores:
  phq-9-total:
    bands:
      - { low: 0, high: 4, code: minimal, interpretation: Few or no symptoms. }
      - { low: 5, high: 9, code: mild }
```
````

A band's `code` is shown as its label and `interpretation` under the score; either may be
a text or `{ en: …, et: … }`. `min` and `max` are worked out from the answer weights
unless given.

What it reads: `display`, `group`, `choice` / `coding` / `open-choice` with
`answerOption`, `boolean`, `string`, `text`, `integer`, `decimal`, `date`, `dateTime`,
`time`, `url`; `required`, `repeats` on a choice, `maxLength`, `minValue` / `maxValue`;
`enableWhen` with `enableBehavior`; answer weights as `itemWeight` (R5) or `ordinalValue`
(R4). A score is a read-only `integer` or `decimal` item with a `calculatedExpression`.
The common one, a sum of answer weights, also gets its range worked out:

```
%resource.item.where(linkId in ('q1' | 'q2')).answer.value.weight().sum()
```

Other expressions are computed by mdbook's own small FHIRPath evaluator, the same code in the
browser and on the server:

```
(%resource.repeat(item).where(linkId='weight').answer.value / (%height / 100).power(2)).round(1)
iif(%scores.part1 >= 5, %scores.part1 + %scores.part2, %scores.part1)
```

| In | Not in |
|---|---|
| paths, `where`, `select`, `repeat`, indexes `[0]` | dates and times, quantities with units |
| `+ - * / div mod &`, comparisons, `and or xor implies`, `\|`, `in`, `contains` | `is`, `as`, `ofType` and other type functions |
| `iif`, `exists`, `empty`, `all`, `count`, `sum`, `avg`, `min`, `max`, `first`, `last`, `distinct`, `not` | string functions |
| `weight()`, `ordinal()`, `toInteger`, `toDecimal`, `round`, `abs`, `floor`, `ceiling`, `truncate`, `sqrt`, `power`, `ln`, `exp` | anything reaching outside the response |
| SDC `variable`s on the questionnaire or an item; `%scores.<id>` or the score's own linkId for another score | |

- A score counts only when every question its expression names is answered (and shows),
  and every score it builds on is valid. Scores are worked out in the order they need.
- `minValue` / `maxValue` on the score item, or `min` / `max` in the scores file, give its range.
- An expression outside the subset, an undeclared variable, or scores that read each other in
  a circle are reported in the build log, and that score shows "Not computable here".
- For a `graded` questionnaire, give the first score a maximum, or the results show the value alone.

**Not supported**, and reported in the build log: `answerValueSet`, repeating groups,
`quantity`, `reference`, `attachment`.

**On a static host** nothing leaves the reader's browser. **Under `mdbook serve` with
[sign-in](#authentication)** the answers are also stored on the server, and the form
says so above the Submit button before anything is sent:

```yaml
plugins:
  questionnaire:
    viewers: [teacher]        # roles that read every response
    retentionDays: 400        # remove a response this long after it was given
    fhir:                     # optional: also send each response to a FHIR server
      url: https://fhir.example.org/fhir
      tokenEnv: FHIR_TOKEN    # environment variable holding a bearer token
      identify: false         # true puts the reader's name into what is sent
      label: the course's FHIR server
```

- One response per reader per questionnaire. Submitting again replaces it; the form
  comes back filled in; the reader can delete their own.
- The server checks the answers again and works the score out itself. A score or a
  response sent by the browser is ignored.
- A questionnaire follows its page: a reader who may not open the page cannot read it,
  answer it, or learn that it exists.
- Roles under `viewers` see, under the form, who answered, when and with what score, and
  can download each response.
- With `fhir:`, the response is stored first and then posted to
  `<url>/QuestionnaireResponse`. The address comes from the config only. The copy carries
  **no name** unless `identify: true`. If the other server refuses or does not answer
  within eight seconds, the reader is told it was stored but not sent; the failure is in
  the server log, and there is no retry.
- `store: false` keeps the static behaviour even under `mdbook serve`.
- In a page copied in with `![[Page]]`, `src` is read from beside the page that copies
  it. Keep the Questionnaire beside both, or write it into the block.
- These may be answers about health. Decide who is in `viewers`, set `retentionDays`,
  and tell readers what the form is for; see [Where plugins keep data](#where-plugins-keep-data).
- `labels:` sets every text shown; see `LABELS` in `plugins/questionnaire/index.mjs`.

The layout follows the Helex questionnaire viewer; the code is mdbook's own.

### `grading` — quizzes checked on the server

````markdown
```quiz graded title="Week 1 check"
? Which method replaces a resource and may be repeated without harm?
- `POST`
+ `PUT`
- `PATCH`
```
````

The [`quiz`](#quiz--a-self-check-on-the-page) format with the word `graded`. The
difference is where the answers are:

- When the site is built, the `+` / `-` marks and the feedback lines are **taken out of
  the page** and kept for the server. The page carries the questions only.
- **Check** sends the reader's picks. The server compares them with the key, records the
  attempt under the reader's sign-in name, and answers with the score — and, unless
  `show: score`, which questions were right. Which answer was right is never told.

```yaml
plugins:
  grading:
    teachers: [teacher]   # roles that see everyone's results
    attempts: 1           # checks per reader per quiz; 0 = no limit
    keep: best            # which attempt counts: best | last | first
    show: questions       # questions | score
```

A results block goes on any page:

````markdown
```grades
```
````

A teacher sees every reader's counted score for every graded item, with a CSV download;
anyone else sees their own. A teacher is still held to each page's access: results of a
quiz on a page they may not open are not listed.

A [`questionnaire`](#questionnaire--a-fhir-questionnaire-as-a-form) block marked `graded`
is recorded here as well, with its first score; its newest response is the one that counts.
The reader is told so above **Submit**. When the response is deleted by the reader, or
removed by `retentionDays`, its score leaves the results too.

- It needs `mdbook serve` with `auth:`. On a static host and under `mdbook dev` a graded
  quiz shows its questions and says it cannot be checked there.
- **Build a site with graded quizzes only for `mdbook serve`.** The key is kept in the
  built site's `_private/` folder, which `mdbook serve` refuses to serve; a plain static
  host would hand it out like any other file.
- A graded quiz starts at the left margin of the page. One inside a block quote or
  indented under a list item is not shown, and the build says so: its key could not be
  taken out.
- Without the `grading` plugin, a block marked `graded` is an ordinary self-check quiz,
  with its key in the page.
- With `attempts: 0` and `show: questions`, a patient reader can find the key by trying.
  Limit the attempts where the score matters.
- A reader's name is their sign-in name. The CSV quotes anything that a spreadsheet
  would otherwise run as a formula.
- Not built: per-answer feedback after a graded check, weights per question, deadlines,
  and a way for a teacher to reset one reader's attempts other than editing the data folder.

### `terminology` — concept tables from a terminology server

```yaml
plugins:
  terminology:
    server: https://tx.helex.dev/fhir   # required, unless tx-server names one
```

```markdown
{{csc:core-administrative-gender; properties=code,display}}
{{vsc:core-languages; properties=code,display; langs=en; limit=10}}
```

- `csc` shows a code system's concepts (`GET <server>/CodeSystem/<id>`, so the code system
  must carry them: `content: complete`). `vsc` shows a value set's expansion
  (`GET <server>/ValueSet/<id>/$expand`). The id is the resource's id on that server.
- `properties` names the columns (`code`, `display`, `definition`, or a designation or
  property code), `langs` picks the language of `display`, `limit` caps the rows (50).
- The tables are fetched while the site is built; readers never contact the server.
- An include the server cannot answer stays a card naming what it would include, and the
  build reports it with the reason, like a broken link. So does every include when the
  server is down.
- An include inside a code block or inline code is left as written, so a page can show
  the syntax.
- Without the plugin, every include is a card. Up to `v1.15.0` a `tx-server` alone filled
  the tables; a site that relied on that gets a build warning saying to switch the plugin on.

The [terminology recipe](https://github.com/helex-solutions/mdbook-examples/tree/main/recipes/terminology)
runs a server of its own.

### Where plugins keep data

`feedback`, `comments`, `questionnaire` and `grading` write to a data folder on the server: `.mdbook/data` in the
project, or the path in `data:` in `.mdbook/config.yml`, or the `MDBOOK_DATA` environment
variable. It is outside the built site, so nothing in it is served as a file, and a
rebuild does not touch it.

- **Keep it across deployments.** If a deployment replaces the project folder, point
  `MDBOOK_DATA` at a folder that survives, and back it up: it is the only copy.
- In the Docker image, keep it in a volume of its own, so the site volume can stay
  read-only: `-e MDBOOK_DATA=/data -v mdbook-data:/data`.
- One JSON file per page per plugin. It is sized for a course, not a forum.

### How a plugin is built

A plugin is a folder `plugins/<name>/` with an `index.mjs`, plus a line in
`plugins/plugins.yml`. Its default export may define any of:

| Hook | Runs | Purpose |
|---|---|---|
| `content(text, ctx)` | at build | rewrite a page's Markdown before anything else reads it; `ctx` adds `page`, `pages` (every page as `{ dest, link, names, aliases, access, lang, mount }`), `shared`, `warn`, `readFile(path)` (a file beside the page, never outside the project), `bodyOf(dest)`, `mayInclude(dest)` (may that page's text be shown on this one without reaching new readers) and `keep(key, value)` |
| `markdown(md, ctx)` | at build | add markdown-it rules |
| `pages(ctx)` | at build, once | add pages: return `[{ path, content, title?, lang?, sidebar? }]`; `ctx` adds `pages` (the site's pages, as for `content`), `langs`, `defaultLang`, `readFile(path)` (from the project folder) and `warn`. See below |
| `theme: './theme.mjs'` | in the browser | a module exporting `{ slots, onPage }`: components for the page layout (`nav-bar-content-after`, `doc-before`, `doc-after`, `layout-bottom`) and a function run after each page is shown |
| `clientOptions(options)` | at build | the part of the site's options the browser may see; without it, none |
| `serve(ctx)` | under `mdbook serve` | returns the handler for `/_plugin/<name>/…`; `ctx` adds `store` (a small JSON store of the plugin's own), `auth` (whether the site has sign-in), `kept` (what `keep` stored at build time) and `events` (`on` / `emit`, for one plugin to tell another that something happened) |

`ctx` is `{ name, options, base }`. A plugin imports nothing from `src/`.

Rules the server applies to every plugin route, which a plugin cannot loosen: the reader
must satisfy the site's default access (a handler is also given `canRead(page)`, and must use
it for anything it keeps per page); a request other than GET/HEAD must come from the
site's own pages; a request body is read up to 1 MB.

What a plugin keeps with `keep` is written to `_private/<name>.json` in the built site.
`mdbook serve` answers 404 for anything under `_private/`, whoever asks; a static host
does not know the rule, so keep there only what is useless without the server. The hooks
run in the order of `plugins/plugins.yml`.

**Pages a plugin adds.** `path` is where the page lands, as for a page of the site
(`lt/glossary.md` for a page in a second language); `sidebar: true` adds it at the end of
its language's sidebar, otherwise it is reached by links. From then on it is an ordinary
page: access rules, search, links, prerequisites, PDF and every plugin's `content` hook
apply, and a relative image or link is read from its `path`. A page that
would replace a page of the site or another plugin's fails the build, compared without
case; so does a path outside the site or under `public/`, `assets/` or a folder starting
with `.` or `_`. A plugin that lists pages on a public page should leave out those whose
`access` is not `'public'`. Removing or hiding pages is not possible.

### A site's own plugins

A plugin can live in the site's repository instead of in mdbook: a folder
`.mdbook/plugins/<name>/` with an `index.mjs`, built like the ones above, switched on in
`.mdbook/config.yml` by the same `plugins:` section:

```text
.mdbook/
  config.yml          # plugins: { glossary: { file: data/terms.yml } }
  plugins/
    glossary/
      index.mjs       # export default { name: 'glossary', pages(ctx) { … } }
      theme.mjs       # optional, for the browser
```

- The name is lower-case letters, digits and `-`. A folder named like a plugin mdbook ships
  fails the build, switched on or not.
- Site plugins run after mdbook's own, in the order the `plugins:` section names them.
- A site plugin may import Node's built-in modules, files in its own folder, and the packages
  mdbook itself depends on (`vue` in a theme file, `js-yaml`, `markdown-it`). It runs from a
  copy placed beside those: under `.mdbook/.cache/` at build, in the temp folder under
  `mdbook serve`. Anything else it needs goes in its own `node_modules`.
- `mdbook serve` reads `.mdbook/config.yml` and every site plugin it names from the project
  folder, whatever hooks the plugin has. Where the server runs, deploy the `.mdbook/plugins/`
  folder with the config, not only the built site; if a named plugin's folder is missing, the
  server stops at start with "unknown plugin".
- It is the site's own code and runs with the build's and the server's rights: review it as
  you would a build script.

## Presentation mode

A floating **⛶** button in the bottom-right corner of every page toggles a distraction-free view
for showing pages to an audience: it requests fullscreen and hides the nav, sidebar and
on-this-page aside, leaving only the article.

- **‹ / ›** edge buttons — or the **← / →** keys (also PageUp/PageDown) — move to the previous/next
  page in sidebar order.
- **Esc**, or the button (now a ⤢ exit icon), leaves the mode.

It stays on as you navigate and follows the site's light/dark theme. No configuration needed — the
button is always available.

**Slides from one page.** A page with `slides: true` in its frontmatter is shown one slide at a
time in this mode, so a whole talk can be one page:

```markdown
---
slides: true
---

# Sampling

A talk in three slides.

---

## The theorem

Sample at more than twice the highest frequency.

---

## Aliasing

What goes wrong below that.
```

- A slide ends at a `---` line with a blank line above it. A page without such a line is cut
  before each `##` heading instead. What comes before the first cut is the title slide.
- **→** and **←** step through the slides first, then go on to the next or previous page. A
  counter shows *2 / 3*, and the address carries `#slide-2`, so a reload stays on that slide.
- Arrow keys in a form field or a group of choices (a quiz, a questionnaire) stay with that field.
- Out of presentation mode, and on paper, the page reads as one page.

## How it works

1. **Ingest** — a format adapter reads your content into a unified model
   (title, languages, per-locale sidebars, content files, assets).
2. **Stage** — content is copied into a scratch VitePress project under `.mdbook/.cache/`,
   with a generated `.vitepress/config.mjs` and a theme entry for the selected skin;
   Owliki smart-text is transformed/expanded here.
3. **Build** — VitePress renders the static site to `.mdbook/dist`.

## Reference projects

Real repositories you can copy from — each links the live site and its `.mdbook/config.yml`:

| Project | Source | Live site | Repo |
|---|---|---|---|
| HL7 Lithuania Registry | `owliki` (en/lt) | <https://hl7.lt> | [HL7LT/hl7lt-website](https://github.com/HL7LT/hl7lt-website/blob/main/.mdbook/config.yml) |
| Portfolio | `gitbook` | <https://helex-solutions.github.io/ib-portfolio/> | [helex-solutions/ib-portfolio](https://github.com/helex-solutions/ib-portfolio/blob/main/.mdbook/config.yml) |

Smaller projects, one per feature, are in
[helex-solutions/mdbook-examples](https://github.com/helex-solutions/mdbook-examples), each with
its `.mdbook/config.yml` and a script that builds them all.

Each config option, and a project that uses it:

| Config | Example project(s) |
|---|---|
| `source.format: gitbook` (`SUMMARY.md` + `README.md` + `.gitbook/assets`) | portfolio |
| `source.format: owliki` + `meta` / `pages` (under `source/`) | hl7lt-website |
| `site.url` (sitemap, canonical, Open Graph) | hl7lt-website |
| `theme.skin` | hl7lt-website (`hl7lt`), portfolio (`helex`) |
| `search` | both |
| `footer` (`message` + `copyright`) | hl7lt-website |
| `nav` | hl7lt-website |
| `locales` (per-locale menu labels/links) | hl7lt-website |
| `tx-server` (`cs:` / `vs:` links; the server of the `terminology` plugin's tables) | — |
| `{.card-grid}` card grids | hl7lt-website |
| Multilingual + locale-switch redirect stubs (`pages.json`) | hl7lt-website |
| `comments` (Giscus) | see [Comments](#comments-github-discussions) above |

## License

MIT
