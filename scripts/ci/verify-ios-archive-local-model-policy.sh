#!/usr/bin/env bash
set -euo pipefail

# Archive only; do not change Simulator builds or routine device builds.
[[ "${ACTION:-}" == install && "${CONFIGURATION:-}" == Release &&
  "${PLATFORM_NAME:-}" == iphoneos && "${TARGET_NAME:-}" == OrotMobile ]] || exit 0

[[ "${WRAPPER_NAME:-}" == Orot.app && "${TARGET_BUILD_DIR:-}" == /* &&
  -d "$TARGET_BUILD_DIR" && ! -L "$TARGET_BUILD_DIR" &&
  "$(cd -- "$TARGET_BUILD_DIR" && pwd -P)" == "$TARGET_BUILD_DIR" ]] || {
  printf '%s\n' 'Expected the canonical Orot archive build directory' >&2
  exit 2
}
[[ "${NODE_BINARY:-}" == /* && -x "$NODE_BINARY" ]] || {
  printf '%s\n' 'Expected the existing React Native Node toolchain' >&2
  exit 2
}

here="$(cd -- "$(dirname -- "$0")" && pwd -P)"
exec "$NODE_BINARY" "$here/local-model-artifact-policy.mjs" --app-bundle "$TARGET_BUILD_DIR/Orot.app"
