#!/usr/bin/env bash
set -euo pipefail

repository_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
orot_test_root="$(mktemp -d "${TMPDIR:-/tmp}/orot-ui-conditions-host.XXXXXX")"
trap 'rm -rf "$orot_test_root"' EXIT
orot_test_frameworks="$(xcrun --sdk macosx --show-sdk-platform-path)/Developer/Library/Frameworks"

# Compile the whole real wait file and limit. Only the import changes, because the doubles replace XCTest.
waits="$repository_root/apps/mobile/ios/OrotUITests/UITestConditionWaits.swift"
grep -qx 'import XCTest' "$waits"
{ sed 's/^import XCTest$/import Foundation/' "$waits"; printf '\n@MainActor\nenum UITestConditions {}\n'; } \
  > "$orot_test_root/UITestConditionWaits.swift"

# Compile the real functions with module-local doubles; no copied implementation or Simulator is used.
xcrun swiftc -parse-as-library \
  -F "$orot_test_frameworks" -Xlinker -rpath -Xlinker "$orot_test_frameworks" \
  "$orot_test_root/UITestConditionWaits.swift" \
  "$repository_root/apps/mobile/ios/OrotTestSupport/OrotTestWaitLimit.swift" \
  "$repository_root/scripts/tests/UITestConditionsHostDoubles.swift" \
  "$repository_root/scripts/tests/UITestConditionsHostRegression.swift" \
  -o "$orot_test_root/UITestConditionsHostRegression"

"$orot_test_root/UITestConditionsHostRegression"
