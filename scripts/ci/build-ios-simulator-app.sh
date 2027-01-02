#!/usr/bin/env bash
set -euo pipefail

mode="${1:-build}"
if [[ $# -gt 1 || ("$mode" != spm && "$mode" != build) ]]; then
  printf 'Usage: %s [spm|build]\n' "$0" >&2
  exit 2
fi

# Check only repository path names before SwiftPM or Xcode.
node scripts/ci/local-model-artifact-policy.mjs

if [[ "$mode" == spm ]]; then
  pnpm --filter @orot/mobile ios:spm
  exit 0
fi

host_arch="$(uname -m)"
case "$host_arch" in
  arm64 | x86_64) ;;
  *)
    printf 'Unsupported iOS Simulator host architecture: %s\n' "$host_arch" >&2
    exit 1
    ;;
esac
node_arch="$(node -p 'process.arch')"
case "$host_arch:$node_arch" in
  arm64:arm64 | x86_64:x64) ;;
  *)
    printf 'Node architecture %s does not match host architecture %s.\n' "$node_arch" "$host_arch" >&2
    exit 1
    ;;
esac

if [[ "${GITHUB_ACTIONS:-}" == true ]]; then
  # Capture the actual SwiftPM inputs so manifest writing can detect later drift.
  node scripts/ci/ios-derived-data-cache.mjs verify-build-inputs production
fi

# CI keeps Xcode outputs separate from SwiftPM Codegen under ios/build/generated.
# Match Xcode's app slice to the runner and Node architectures required by cache validation.
# A generic platform destination avoids Xcode selecting the first of several matching simulators.
# Forward the original diagnostics and fail this build if Xcode emits any warning marker.
node scripts/ci/fail-on-warning.mjs -- xcodebuild \
  -disableAutomaticPackageResolution \
  -onlyUsePackageVersionsFromResolvedFile \
  -workspace apps/mobile/ios/OrotMobile.xcworkspace \
  -scheme OrotMobile \
  -configuration Debug \
  -sdk iphonesimulator \
  -destination 'generic/platform=iOS Simulator' \
  -derivedDataPath apps/mobile/ios/build-production \
  CODE_SIGNING_ALLOWED=NO \
  ARCHS="$host_arch" \
  ONLY_ACTIVE_ARCH=YES

node scripts/ci/local-model-artifact-policy.mjs --app-bundle \
  apps/mobile/ios/build-production/Build/Products/Debug-iphonesimulator/Orot.app
