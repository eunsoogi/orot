#!/usr/bin/env bash
set -euo pipefail

# Compile every Swift and Objective-C source of the OrotMobile app target for a device.
# This is a compile check only: no Simulator, tests, signing, JavaScript bundle or model payload.
derived_data="${1:-artifacts/ios-compile/DerivedData}"
if [[ $# -gt 1 ]]; then
  printf 'Usage: %s [derived-data-path]\n' "$0" >&2
  exit 2
fi

# Check only repository path names before Pods or Xcode.
node scripts/ci/local-model-artifact-policy.mjs

xcodebuild -version

# Release is the configuration that is installed on devices; generic iOS builds the arm64 device slice.
# SKIP_BUNDLING keeps React Native's Metro bundle out of a native compile check.
SKIP_BUNDLING=1 xcodebuild build \
  -workspace apps/mobile/ios/OrotMobile.xcworkspace \
  -scheme OrotMobile \
  -configuration Release \
  -sdk iphoneos \
  -destination 'generic/platform=iOS' \
  -derivedDataPath "$derived_data" \
  CODE_SIGNING_ALLOWED=NO \
  CODE_SIGNING_REQUIRED=NO \
  CODE_SIGN_IDENTITY= \
  COMPILER_INDEX_STORE_ENABLE=NO

node scripts/ci/local-model-artifact-policy.mjs --app-bundle \
  "$derived_data/Build/Products/Release-iphoneos/Orot.app"
