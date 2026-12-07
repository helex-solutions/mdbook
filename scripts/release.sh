#!/usr/bin/env bash
# Publish an mdbook release: scripts/release.sh v1.16.0 [--title "…"] [--notes FILE] [--dry-run]
#
# What the README's release recipe asks a person to remember, in order:
#   1. the tag goes on what origin/main is now, and nowhere else — a tag on a commit
#      a force-push has orphaned still builds, an image of a tree the repository no
#      longer has (that happened);
#   2. main's checks have passed on that commit;
#   3. release notes, drafted here from the titles of the pull requests merged since
#      the last release, then opened in $EDITOR — past notes were grouped by what a
#      site owner must do, which a list of titles cannot know;
#   4. the tag push, which publishes the Docker image by itself (docker.yml);
#   5. the GitHub release;
#   6. the one step no API offers: ticking "Publish this Action to the GitHub
#      Marketplace" on the release's edit page.
#
# Nothing is tagged or pushed until you have read the notes and said yes.
set -euo pipefail

die() { echo "release: $*" >&2; exit 1; }

version='' title='' notes_file='' dry_run=false
while [ $# -gt 0 ]; do
  case $1 in
    --title) title=${2:?--title needs a value}; shift 2 ;;
    --notes) notes_file=${2:?--notes needs a file}; shift 2 ;;
    --dry-run) dry_run=true; shift ;;
    -h | --help) sed -n '2,18p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    v*) version=$1; shift ;;
    *) die "unknown argument '$1' (see --help)" ;;
  esac
done
[ -n "$version" ] || die 'which version? e.g. scripts/release.sh v1.16.0'
printf '%s' "$version" | grep -Eq '^v[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.]+)?$' ||
  die "'$version' is not a version tag like v1.16.0 or v2.0.0-rc1"
command -v gh >/dev/null || die 'needs the GitHub CLI (gh), signed in'
[ -z "$notes_file" ] || [ -s "$notes_file" ] || die "notes file '$notes_file' is empty or missing"

cd "$(git rev-parse --show-toplevel)"
repo=$(gh repo view --json nameWithOwner -q .nameWithOwner)

# 1. What main is now, on the remote; the local checkout may be anywhere.
git fetch --quiet --tags origin main
target=$(git rev-parse origin/main)
if git rev-parse -q --verify "refs/tags/$version" >/dev/null; then
  die "$version already exists (on $(git rev-parse --short "$version^{commit}"))"
fi
if git ls-remote --exit-code --tags origin "refs/tags/$version" >/dev/null 2>&1; then
  die "$version already exists on origin"
fi
previous=$(git describe --tags --abbrev=0 --match 'v[0-9]*' "$target" 2>/dev/null || true)
[ -n "$previous" ] || die 'no earlier v* tag on main to start the notes from'
[ "$(git rev-list --count "$previous..$target")" -gt 0 ] || die "main has nothing since $previous"

# 2. main's checks on that commit. Pending or failed: stop, unless told otherwise.
checks=$(gh api "repos/$repo/commits/$target/check-runs" --paginate \
  -q '.check_runs[] | "\(.name)\t\(.status)\t\(.conclusion // "")"')
bad=$(printf '%s\n' "$checks" | awk -F'\t' 'NF && ($2 != "completed" || ($3 != "success" && $3 != "skipped" && $3 != "neutral"))')
if [ -z "$checks" ]; then
  echo "warning: no checks have run on $(git rev-parse --short "$target") yet" >&2
elif [ -n "$bad" ]; then
  printf 'Checks on main (%s) that have not passed:\n%s\n' "$(git rev-parse --short "$target")" "$bad" >&2
  [ "${RELEASE_IGNORE_CHECKS:-}" = 1 ] || die 'wait for them, or rerun with RELEASE_IGNORE_CHECKS=1'
fi

# 3. Notes: one line per pull request merged since the previous tag. Squash merges
#    end their subject in "(#123)"; anything without a number is listed as it is.
draft=$(mktemp "${TMPDIR:-/tmp}/mdbook-release.XXXXXX")
trap 'rm -f "$draft"' EXIT
if [ -n "$notes_file" ]; then
  cp "$notes_file" "$draft"
else
  {
    echo "<!-- Draft for $version; this comment is dropped. Group what a"
    echo "     site owner must act on first (rebuild, config changes), then what"
    echo "     publishes more than before, then what is new and inert until used. -->"
    echo
    echo '## Changes'
    echo
    git log --reverse --format='%s' "$previous..$target" | while IFS= read -r subject; do
      if [[ $subject =~ \(#([0-9]+)\)$ ]]; then
        n=${BASH_REMATCH[1]}
        t=$(gh pr view "$n" --json title -q .title 2>/dev/null || printf '%s' "${subject% (#*}")
        echo "- $t (#$n)"
      elif [[ $subject =~ ^Merge\ pull\ request\ \#([0-9]+) ]]; then
        n=${BASH_REMATCH[1]}
        echo "- $(gh pr view "$n" --json title -q .title) (#$n)"
      else
        echo "- $subject"
      fi
    done
    echo
    echo '## Upgrade'
    echo
    echo "Change the pin from \`@$previous\` to \`@$version\`, or use \`ghcr.io/$repo:${version#v}\`."
    echo
    echo 'Examples of every feature: https://github.com/helex-solutions/mdbook-examples'
  } >"$draft"
  if [ -t 0 ] && [ -t 1 ] && ! $dry_run; then
    "${EDITOR:-vi}" "$draft"
  fi
fi
notes=$(perl -0pe 's/<!--.*?-->\n?//gs; s/\A\s+//' "$draft")
[ -n "$(printf '%s' "$notes" | tr -d '[:space:]')" ] || die 'the notes are empty'

title=${title:-$version}
cat <<EOF

  $title
  tag $version on $(git log -1 --format='%h %s' "$target")
  $(git rev-list --count "$previous..$target") commit(s) since $previous

$(printf '%s\n' "$notes" | sed 's/^/  | /')

EOF
if $dry_run; then
  echo 'Dry run: nothing tagged, pushed or published.'
  exit 0
fi
read -r -p "Tag $version, push it (publishes the Docker image) and create the release? [y/N] " yes
[ "$yes" = y ] || [ "$yes" = Y ] || die 'stopped; nothing was tagged'

# 4–5. The tag push starts docker.yml; then the release.
git tag -a "$version" -m "$title" "$target"
git push origin "refs/tags/$version"
printf '%s\n' "$notes" | gh release create "$version" --verify-tag --title "$title" --notes-file -
prerelease=''
[[ $version == *-* ]] && prerelease=' (a pre-release: tick "Set as a pre-release" there too)'

# 6. What is left for a person.
cat <<EOF

Released $version. Left to do by hand:
  1. Marketplace: open https://github.com/$repo/releases/edit/$version, tick
     "Publish this release to the GitHub Marketplace" and press "Update release"$prerelease.
     A release created from the command line is never listed there on its own.
  2. Watch the Docker image build: https://github.com/$repo/actions/workflows/docker.yml
  3. Bump the pin to @$version in each site's .github/workflows/mdbook.yml, by pull request,
     and MDBOOK_VERSION in helex-solutions/mdbook-examples.
EOF
