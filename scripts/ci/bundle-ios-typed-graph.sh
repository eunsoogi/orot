#!/usr/bin/env bash
set -euo pipefail

fail() {
  printf '%s\n' "$1" >&2
  exit 2
}

# This substitutes only the bundle production step, not Hermes or the app's
# signing settings. Ordinary Release still runs the standard PBX command.
[[ "$(/usr/bin/uname -s)" == Darwin && -z "${CI:-}" && -z "${GITHUB_ACTIONS:-}" &&
  "${OROT_LITERT_MODE:-off}" == llguidance_v2_typed_signed_archive &&
  "${OROT_LITERT_TYPED_PRODUCT_MODE:-off}" == admission &&
  "${OROT_LITERT_SIGNED_SETUP_MODE:-off}" == off &&
  "${OROT_LITERT_SIGNED_OWNER_MODE:-off}" == off &&
  "${ACTION:-}" == install && "${CONFIGURATION:-}" == Release &&
  "${PLATFORM_NAME:-}" == iphoneos && "${ARCHS:-}" == arm64 &&
  "${IPHONEOS_DEPLOYMENT_TARGET:-}" == 17.0 &&
  "${TARGET_NAME:-}" == OrotMobile && "${WRAPPER_NAME:-}" == Orot.app &&
  "${CODE_SIGNING_ALLOWED:-}" == YES &&
  "${DEVELOPMENT_TEAM:-}" =~ ^[A-Z0-9]{10}$ &&
  "${EXPANDED_CODE_SIGN_IDENTITY:-}" =~ ^[a-fA-F0-9]{40}$ &&
  "${UNLOCALIZED_RESOURCES_FOLDER_PATH:-}" == Orot.app &&
  "${TARGET_BUILD_DIR:-}" == /* && -d "$TARGET_BUILD_DIR" && ! -L "$TARGET_BUILD_DIR" &&
  "$(cd -- "$TARGET_BUILD_DIR" && pwd -P)" == "$TARGET_BUILD_DIR" ]] ||
  fail 'Typed Graph requires the exact local arm64 signed Release archive context'

product="$TARGET_BUILD_DIR/Orot.app"
[[ -d "$product" && ! -L "$product" && ! -e "$product/main.jsbundle" &&
  ! -L "$product/main.jsbundle" && ! -e "$product/OrotTypedGraphMain.json" &&
  ! -L "$product/OrotTypedGraphMain.json" ]] || fail 'Expected an unbundled archive app'
here="$(cd -- "$(dirname -- "$0")" && pwd -P)"
PROJECT_ROOT="$(cd -- "$here/../../apps/mobile" && pwd -P)"
export PROJECT_ROOT
# During Archive this may differ from the normal build directory. Use the
# exact app that the existing runtime embed step and Xcode will sign.
export CONFIGURATION_BUILD_DIR="$TARGET_BUILD_DIR"
export ENTRY_FILE=typedGraphMain.js
export BUNDLE_CONFIG=metro.typed.config.js
export BUNDLE_NAME=main
export USE_HERMES=false
# The pinned RN producer still performs asset copying. Do not permit caller
# switches to replace its CLI, skip the graph, or select a different entry.
unset SKIP_BUNDLING EXTRA_PACKAGER_ARGS CLI_PATH NODE_ARGS BUNDLE_COMMAND CONFIG_JSON CONFIG_CMD SOURCEMAP_FILE
/bin/bash "$REACT_NATIVE_PATH/scripts/react-native-xcode.sh"
[[ -f "$product/main.jsbundle" && ! -L "$product/main.jsbundle" ]] ||
  fail 'Typed Metro did not produce the original app bundle'
