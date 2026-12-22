#!/usr/bin/env bash
# Builds the Apple Conversation turn host from the unchanged shipping bridge sources.
# Usage: build-host.sh <output-directory>   (prints the executable path)
set -euo pipefail
repository_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd -P)"
here="$repository_root/scripts/bench/apple-conversation-turns"
bridge="$repository_root/apps/mobile/ios/OrotMobile"
out="${1:?output directory}"
mkdir -p "$out"
# The shipping module uses React's promise callbacks, supplied by the host on macOS.
xcrun swiftc -parse-as-library -emit-module -emit-library -static -module-name React \
  -emit-module-path "$out/React.swiftmodule" "$here/React.swift" -o "$out/libReact.a"
xcrun swiftc -O -parse-as-library -module-name AppleConversationTurnHost -I "$out" -L "$out" -lReact \
  "$bridge/AppleFoundationModelsSession.swift" \
  "$bridge/AppleNativeToolSession.swift" \
  "$bridge/AppleKeptConversation.swift" \
  "$bridge/AppleKeptSessionSlot.swift" \
  "$bridge/AppleStreamSilence.swift" \
  "$bridge/AppleNativeToolGeneration.swift" \
  "$bridge/AppleNativeToolRegistry.swift" \
  "$bridge/AppleNativeToolTrace.swift" \
  "$bridge/AppleFoundationModelsCodec.swift" \
  "$bridge/AppleFoundationModelsSupport.swift" \
  "$here/HostSession.swift" \
  "$here/HostProbe.swift" \
  "$here/HostMain.swift" \
  -o "$out/apple-conversation-turn-host" >&2
printf '%s\n' "$out/apple-conversation-turn-host"
