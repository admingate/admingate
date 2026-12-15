#!/usr/bin/env bash
# Publishes admingate and create-admingate at the version already set by scripts/set-version.ts.
# admingate goes first: the create-admingate templates depend on it. A package whose version is
# already on the registry is skipped, so a failed run can be repeated.
#
# The admingate package carries the SHA-256 of the six CLI binaries of its own version. They are taken
# from the SHA256SUMS of that release; without a complete table for exactly this version nothing is published.
#
# Packs with bun and publishes the tarball with npm: in GitHub Actions npm uses trusted publishing
# (OIDC, needs `id-token: write`, provenance is automatic); on a workstation run `bunx npm@11 login`
# first; npm asks for 2FA in the browser.
#
# Usage: scripts/publish-npm.sh [SHA256SUMS]   (after bun run build)
#   Without the argument, SHA256SUMS is downloaded from the GitHub release v<version>.
set -euo pipefail
sums=${1:+$(realpath "$1")}
cd "$(dirname "$0")/.."
npm=(bunx npm@11)
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
die() { echo "publish-npm: $*" >&2; exit 1; }
field() { bun -p "require('./packages/$1/package.json').$2"; }

version=$(field admingate version)
[ "$(field create-admingate version)" = "$version" ] || die "package versions differ: run bun scripts/set-version.ts <version>"

if [ -z "$sums" ]; then
  sums=$out/SHA256SUMS
  url=https://github.com/admingate/admingate/releases/download/v$version/SHA256SUMS
  curl -fsSL "$url" -o "$sums" || die "cannot download $url: publish the GitHub release first, or pass a SHA256SUMS file"
fi
table=packages/admingate/SHA256SUMS
rm -f "$table"
for target in linux_amd64 linux_arm64 darwin_amd64 darwin_arm64 windows_amd64.exe windows_arm64.exe; do
  asset=admingate_${version}_$target
  grep -E "^[0-9a-f]{64} [ *]${asset//./\\.}\$" "$sums" >> "$out/table" || die "no checksum for $asset in $sums"
done
[ -f packages/admingate/dist/index.js ] && [ -f packages/admingate/dist/portal.js ] || die "packages/admingate/dist is incomplete: run bun run build"
mv "$out/table" "$table"

tag=latest; [[ $version == *-* ]] && tag=next
for name in admingate create-admingate; do
  if [ "$("${npm[@]}" view "$name@$version" version 2>/dev/null)" = "$version" ]; then
    echo "skip $name@$version (already published)"
    continue
  fi
  (cd "packages/$name" && bun pm pack --destination "$out" --quiet >/dev/null)
  echo "publish $name@$version --tag $tag"
  "${npm[@]}" publish "$out/$name-$version.tgz" --access public --tag "$tag"
done
