#!/usr/bin/env bash
set -euo pipefail

# Compiles the shipping owner of a transcript page on the ChatGPT plan against a scripted client.
repository_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)"
bridge="$repository_root/apps/mobile/ios/OrotMobile"
provider="$repository_root/packages/provider-openai/Sources/OpenAIProvider"
orot_test_root="$(mktemp -d "${TMPDIR:-/tmp}/orot-encounter-page-repeat.XXXXXX")"
trap 'rm -rf "$orot_test_root"' EXIT
xcrun swiftc -parse-as-library -emit-module -emit-library -static -module-name OpenAIProvider \
  -emit-module-path "$orot_test_root/OpenAIProvider.swiftmodule" \
  "$provider/ChatGPTResponsesTypes.swift" \
  "$provider/ResponsesMalformedDiagnostics.swift" \
  "$provider/ResponsesPublicWebSearch.swift" \
  "$repository_root/scripts/tests/SelectedEncounterPageClientStub.swift" \
  -o "$orot_test_root/libOpenAIProvider.a"
xcrun swiftc -parse-as-library -module-name SelectedEncounterPageRepeat -I "$orot_test_root" -L "$orot_test_root" -lOpenAIProvider \
  "$bridge/ProtectedPlanPageOwner.swift" \
  "$bridge/SelectedEncounterPageSession.swift" \
  "$repository_root/scripts/tests/SelectedEncounterPageRepeatRegression.swift" \
  -o "$orot_test_root/selected-encounter-page-repeat"
"$orot_test_root/selected-encounter-page-repeat"
