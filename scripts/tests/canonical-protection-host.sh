#!/usr/bin/env bash
set -euo pipefail

repository_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
orot_test_root="$(mktemp -d "${TMPDIR:-/tmp}/orot-canonical-protection-host.XXXXXX")"
trap 'rm -rf "$orot_test_root"' EXIT
native_sources="$repository_root/apps/mobile/ios/OrotMobile"
flags=(-std=c++20 -fobjc-arc -Wall -Wextra -Werror -I "$native_sources")
macos_sdk="$(xcrun --sdk macosx --show-sdk-path)"

# Run the shipping check as the test Simulator product, then as every product that
# must keep refusing: a device with test flags, and ordinary Simulator and device builds.
run_case() {
  local name="$1"
  shift
  mkdir "$orot_test_root/$name"
  printf 'Canonical file protection: %s\n' "$name"
  xcrun clang++ "${flags[@]}" "$@" -target arm64-apple-ios17.0-macabi -isysroot "$macos_sdk" \
    "$repository_root/scripts/tests/CanonicalProtectionHostRegression.mm" \
    -framework Foundation -o "$orot_test_root/$name/regression"
  "$orot_test_root/$name/regression" "$orot_test_root/$name"
}
run_case ordinary-device
run_case ordinary-simulator -DOROT_HOST_AS_SIMULATOR
run_case test-device -DOROT_TESTS=1
run_case test-simulator -DOROT_TESTS=1 -DOROT_HOST_AS_SIMULATOR

# Compile against the real iOS SDKs without running anything. The exception depends on
# the volume capability, so an object that never references it cannot contain the exception.
printf '%s\n' '#include "CanonicalStartupFile.h"' \
  'void OrotProtectionSymbolCheck() { orot::startup::protectPendingFiles("/"); }' \
  >"$orot_test_root/symbols.mm"
expect_capability() {
  local expected="$1" name="$2" sdk="$3" target="$4" found=absent
  shift 4
  xcrun --sdk "$sdk" clang++ "${flags[@]}" "$@" -target "$target" \
    -isysroot "$(xcrun --sdk "$sdk" --show-sdk-path)" \
    -c "$orot_test_root/symbols.mm" -o "$orot_test_root/symbols.o"
  xcrun nm -u "$orot_test_root/symbols.o" >"$orot_test_root/symbols.txt"
  # Prove that the real check was compiled before trusting an absent symbol.
  grep -q '_NSURLFileProtectionComplete$' "$orot_test_root/symbols.txt"
  if grep -q '_NSURLVolumeSupportsFileProtectionKey$' "$orot_test_root/symbols.txt"; then
    found=present
  fi
  if [[ "$found" != "$expected" ]]; then
    printf 'FAIL: %s: %s, expected %s\n' "$name" "$found" "$expected" >&2
    exit 1
  fi
  printf 'PASS: %s: %s\n' "$name" "$found"
}
expect_capability present 'exception in a test Simulator object' \
  iphonesimulator arm64-apple-ios17.0-simulator -DOROT_TESTS=1
expect_capability absent 'exception in an ordinary Simulator object' \
  iphonesimulator arm64-apple-ios17.0-simulator
expect_capability absent 'exception in a device object with test flags' \
  iphoneos arm64-apple-ios17.0 -DOROT_TESTS=1
expect_capability absent 'exception in an ordinary device object' \
  iphoneos arm64-apple-ios17.0
