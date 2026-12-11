#!/usr/bin/env bash
# Rail-Across-Suite — mark a commit as a release for production: the next free
# tag prod-YYYY-MM-DD (then .2, .3 …), only when GitHub's CI is green for it,
# pushed to origin. Run in any checkout; the production instance then takes it
# with deploy/deploy.sh --ref <tag>. The repository is private: the CI check
# needs a token (RA_GITHUB_TOKEN or /etc/rail-across/github-token, see ci_green
# in lib.sh).
#
#   deploy/release.sh             origin/main
#   deploy/release.sh <commit>    that commit
set -euo pipefail
# shellcheck source=deploy/lib.sh
. "$(dirname "$0")/lib.sh"
cd "$(dirname "$0")/.."

RA_GITHUB_REPO=${RA_GITHUB_REPO:-Serigalan/rail-across-suite}
git fetch -q --tags origin
sha=$(git rev-parse --verify "${1:-origin/main}^{commit}") || die "no commit ${1:-origin/main}"

existing=$(git tag --points-at "$sha" --list 'prod-*' | head -1)
[ -z "$existing" ] || { echo "$existing already marks ${sha:0:7}"; exit 0; }

ci_green "$sha" || die "no green CI run for ${sha:0:7} yet"

tag=prod-$(date +%F)
n=1
while git rev-parse -q --verify "refs/tags/$tag" >/dev/null; do
  n=$((n + 1)); tag=prod-$(date +%F).$n
done
git tag -a "$tag" -m "Release $tag" "$sha"
git push -q origin "$tag"
echo "$tag → ${sha:0:7}: $(git log -1 --format=%s "$sha")"
echo "on the production server: deploy/deploy.sh --config <its rail-across.env> --ref $tag"
