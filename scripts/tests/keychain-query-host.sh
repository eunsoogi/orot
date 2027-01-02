#!/usr/bin/env bash
set -euo pipefail

# Use Apple's actual host frameworks for query policy. Native iOS storage
# tests remain responsible for SecItem round trips and biometric interaction.
root="$(cd "$(dirname "$0")/../.." && pwd)"
output="$(mktemp -d "${TMPDIR:-/tmp}/orot-keychain-query.XXXXXX")"
trap 'rm -rf "$output"' EXIT
source_dir="$root/apps/mobile/ios/OrotMobile"
for check in KeychainQueryRegression KeychainAccessibilityRegression; do
  xcrun clang -fobjc-arc -Werror=deprecated-declarations \
    -I "$source_dir" "$root/scripts/tests/$check.m" \
    "$source_dir/DeviceKeychainStorage.m" \
    -framework Foundation -framework LocalAuthentication -framework Security \
    -o "$output/$check"
  "$output/$check"
done
