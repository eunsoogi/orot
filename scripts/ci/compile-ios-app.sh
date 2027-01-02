#!/usr/bin/env bash
set -euo pipefail

# Compile every Swift and Objective-C source of the OrotMobile app target for a device.
# This is a compile check only: no Simulator, tests, signing, JavaScript bundle or model payload.
derived_data="${1:-artifacts/ios-compile/DerivedData}"
if [[ $# -gt 1 ]]; then
  printf 'Usage: %s [derived-data-path]\n' "$0" >&2
  exit 2
fi

# Check only repository path names before SwiftPM or Xcode.
node scripts/ci/local-model-artifact-policy.mjs

xcodebuild -version

# Release is the configuration that is installed on devices; generic iOS builds the arm64 device slice.
# Release compilation conditions stay; optimizer, single-module Swift and dSYM work are dropped
# because this check proves compilation, not the shipped binary. SKIP_BUNDLING skips Metro.
extra_xcodebuild_args=()
if [[ "${IOS_COMPILE_CACHE_MODE:-}" == 'xcode-cas' && -n "${IOS_COMPILE_CAS_PATH:-}" ]]; then
  cas_path="$IOS_COMPILE_CAS_PATH"
  if [[ "$cas_path" != /* ]]; then
    cas_path="$PWD/$cas_path"
  fi
  mkdir -p "$cas_path"
  extra_xcodebuild_args+=(
    COMPILATION_CACHE_ENABLE_CACHING=YES
    "COMPILATION_CACHE_CAS_PATH=$cas_path"
    COMPILATION_CACHE_ENABLE_DIAGNOSTIC_REMARKS=YES
  )
fi

SKIP_BUNDLING=1 xcodebuild build \
  -disableAutomaticPackageResolution \
  -onlyUsePackageVersionsFromResolvedFile \
  -workspace apps/mobile/ios/OrotMobile.xcworkspace \
  -scheme OrotMobile \
  -configuration Release \
  -sdk iphoneos \
  -destination 'generic/platform=iOS' \
  -derivedDataPath "$derived_data" \
  -showBuildTimingSummary \
  CODE_SIGNING_ALLOWED=NO \
  CODE_SIGNING_REQUIRED=NO \
  CODE_SIGN_IDENTITY= \
  SWIFT_OPTIMIZATION_LEVEL=-Onone \
  SWIFT_COMPILATION_MODE=singlefile \
  GCC_OPTIMIZATION_LEVEL=0 \
  DEBUG_INFORMATION_FORMAT=dwarf \
  COMPILER_INDEX_STORE_ENABLE=NO \
  ${extra_xcodebuild_args[@]+"${extra_xcodebuild_args[@]}"}

if [[ "${GITHUB_ACTIONS:-}" == true ]]; then
  node scripts/ci/ios-test-project-source-inputs.mjs
fi

node scripts/ci/local-model-artifact-policy.mjs --app-bundle \
  "$derived_data/Build/Products/Release-iphoneos/Orot.app"
