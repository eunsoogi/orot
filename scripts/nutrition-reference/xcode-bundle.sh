#!/bin/sh
set -eu

# Xcode build phase: builds the verified nutrition reference database into the app bundle.
# React Native's with-environment.sh supplies NODE_BINARY from apps/mobile/ios/.xcode.env.
fail() {
  echo "error: nutrition reference database: $1" >&2
  exit 1
}
if [ -z "${NODE_BINARY:-}" ]; then
  fail "Node.js was not found; set NODE_BINARY in apps/mobile/ios/.xcode.env.local"
fi
if ! command -v "$NODE_BINARY" >/dev/null 2>&1; then
  fail "NODE_BINARY ($NODE_BINARY) is not an executable Node.js; fix it in apps/mobile/ios/.xcode.env.local"
fi
# Check before bundle.mjs loads: node:sqlite needs Node.js 22.13 or later, and a failed import has no error: line.
if ! "$NODE_BINARY" -e 'const [major, minor] = process.versions.node.split(".").map(Number); process.exit(major > 22 || (major === 22 && minor >= 13) ? 0 : 1)' >/dev/null 2>&1; then
  version=$("$NODE_BINARY" --version 2>/dev/null || echo unknown)
  fail "Node.js 22.13 or later is required (NODE_BINARY is $version)"
fi
root=$(CDPATH='' cd "$(dirname "$0")/../.." && pwd)
# --no-warnings keeps Node notices (node:sqlite is still marked experimental) out of the warning gate.
out="$TARGET_BUILD_DIR/$UNLOCALIZED_RESOURCES_FOLDER_PATH/nutrition-reference.sqlite"
"$NODE_BINARY" --no-warnings "$root/scripts/nutrition-reference/bundle.mjs" --out "$out"
# A nominally successful CLI exit must not let Xcode ship without the resource.
[ -s "$out" ] || fail "the resource was not written: $out"
