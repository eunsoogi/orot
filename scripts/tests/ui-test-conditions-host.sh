#!/usr/bin/env bash
set -euo pipefail

repository_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
orot_test_root="$(mktemp -d "${TMPDIR:-/tmp}/orot-ui-conditions-host.XXXXXX")"
trap 'rm -rf "$orot_test_root"' EXIT
orot_test_frameworks="$(xcrun --sdk macosx --show-sdk-platform-path)/Developer/Library/Frameworks"

# Take the condition functions from the real helper. Its other functions drive a device and need XCTest.
python3 - "$repository_root/apps/mobile/ios/OrotUITests/UITestConditions.swift" "$orot_test_root/UITestConditions.swift" <<'PY'
import pathlib,sys
source=pathlib.Path(sys.argv[1]).read_text()
limit='    static var waitLimit: Duration?\n'
assert source.count(limit)==1
functions=[limit]
for name in ('wait','exists','value'):
    start=f'    static func {name}('
    assert source.count(start)==1,f'{name} must be declared once'
    body=source[source.index(start):]
    functions.append(body[:body.index('\n    }\n')+7])
pathlib.Path(sys.argv[2]).write_text('import Foundation\n\n@MainActor\nenum UITestConditions {\n'+'\n'.join(functions)+'}\n')
PY

# Compile the real functions with module-local doubles; no copied implementation or Simulator is used.
xcrun swiftc -parse-as-library \
  -F "$orot_test_frameworks" -Xlinker -rpath -Xlinker "$orot_test_frameworks" \
  "$orot_test_root/UITestConditions.swift" \
  "$repository_root/scripts/tests/UITestConditionsHostDoubles.swift" \
  "$repository_root/scripts/tests/UITestConditionsHostRegression.swift" \
  -o "$orot_test_root/UITestConditionsHostRegression"

"$orot_test_root/UITestConditionsHostRegression"
