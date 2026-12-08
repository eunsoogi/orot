#!/bin/sh
set -eu

# Xcode build phase: builds the verified nutrition reference database into the app bundle.
# React Native's with-environment.sh supplies NODE_BINARY from apps/mobile/ios/.xcode.env.
if [ -z "${NODE_BINARY:-}" ]; then
  echo "error: nutrition reference database: Node.js was not found; set NODE_BINARY in apps/mobile/ios/.xcode.env.local" >&2
  exit 1
fi
root=$(CDPATH='' cd "$(dirname "$0")/../.." && pwd)
# --no-warnings keeps Node notices (node:sqlite is still marked experimental) out of the warning gate.
exec "$NODE_BINARY" --no-warnings "$root/scripts/nutrition-reference/bundle.mjs" \
  --out "$TARGET_BUILD_DIR/$UNLOCALIZED_RESOURCES_FOLDER_PATH/nutrition-reference.sqlite"
