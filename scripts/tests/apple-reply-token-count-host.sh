#!/usr/bin/env bash
set -euo pipefail

# Compiles the shipping Apple bridge against a scripted session, so no model runs.
repository_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)"
bridge="$repository_root/apps/mobile/ios/OrotMobile"
orot_test_root="$(mktemp -d "${TMPDIR:-/tmp}/orot-apple-reply-count.XXXXXX")"
trap 'rm -rf "$orot_test_root"' EXIT
xcrun swiftc -parse-as-library -emit-module -emit-library -static -module-name React \
  -emit-module-path "$orot_test_root/React.swiftmodule" \
  "$repository_root/scripts/bench/apple-conversation-turns/React.swift" -o "$orot_test_root/libReact.a"
xcrun swiftc -parse-as-library -module-name AppleReplyTokenCount -I "$orot_test_root" -L "$orot_test_root" -lReact \
  "$bridge/AppleFoundationModelsSession.swift" \
  "$bridge/AppleNativeToolSession.swift" \
  "$bridge/AppleKeptConversation.swift" \
  "$bridge/AppleKeptSessionSlot.swift" \
  "$bridge/AppleNativeToolGeneration.swift" \
  "$bridge/AppleNativeToolRegistry.swift" \
  "$bridge/AppleNativeToolTrace.swift" \
  "$bridge/AppleFoundationModelsCodec.swift" \
  "$bridge/AppleFoundationModelsSupport.swift" \
  "$repository_root/scripts/tests/AppleReplyTokenCountHostRegression.swift" \
  -o "$orot_test_root/apple-reply-token-count"
"$orot_test_root/apple-reply-token-count"
