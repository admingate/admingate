#!/usr/bin/env bash
# Publishes every npm package of the repo at the version already set by scripts/set-version.ts.
# Order: platform binaries first, so `admingate` never points at a missing package.
# A package whose version is already on the registry is skipped, so a failed run can be repeated.
#
# Packs with bun (which turns "workspace:*" into real versions) and publishes the tarball with npm:
# in GitHub Actions npm uses trusted publishing (OIDC, needs `id-token: write`, provenance is
# automatic); on a workstation run `bunx npm@11 login` first; npm asks for 2FA in the browser.
#
# Usage: scripts/publish-npm.sh            (needs packages/cli/platforms/ from build-platforms.ts)
set -euo pipefail
cd "$(dirname "$0")/.."
npm=(bunx npm@11)
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT

dirs=(packages/cli/platforms/* packages/cli packages/shell packages/shell-react
      packages/chakra-theme apps/portal packages/create-admingate)
[ -d packages/cli/platforms ] || { echo "packages/cli/platforms missing: run bun packages/cli/build-platforms.ts" >&2; exit 1; }

for dir in "${dirs[@]}"; do
  name=$(bun -e "console.log(require('./$dir/package.json').name)")
  version=$(bun -e "console.log(require('./$dir/package.json').version)")
  tag=latest; [[ $version == *-* ]] && tag=next
  if [ "$("${npm[@]}" view "$name@$version" version 2>/dev/null)" = "$version" ]; then
    echo "skip $name@$version (already published)"
    continue
  fi
  rm -f "$out"/*.tgz
  (cd "$dir" && bun pm pack --destination "$out" --quiet >/dev/null)
  echo "publish $name@$version --tag $tag"
  "${npm[@]}" publish "$out"/*.tgz --access public --tag "$tag"
done
