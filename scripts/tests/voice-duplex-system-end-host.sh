#!/usr/bin/env bash
set -euo pipefail

# The shipping coordinator and its ownership gates, with injected system call and audio ports.
# Unused concrete defaults are fail-fast test-only substitutes. No real CallKit or microphone.
repository_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)"
orot_test_root="$(mktemp -d "${TMPDIR:-/tmp}/orot-voice-duplex-end-host.XXXXXX")"
trap 'rm -rf "$orot_test_root"' EXIT
macos_sdk="$(xcrun --sdk macosx --show-sdk-path)"
app="$repository_root/apps/mobile/ios/OrotMobile"

xcrun swiftc -parse-as-library -D OROT_TESTS -sdk "$macos_sdk" -target arm64-apple-ios17.0-macabi \
  -Fsystem "$macos_sdk/System/iOSSupport/System/Library/Frameworks" \
  -I "$macos_sdk/System/iOSSupport/usr/lib/swift" -L "$macos_sdk/System/iOSSupport/usr/lib/swift" \
  "$app/VoiceSystemCallLifecycle.swift" "$app/VoiceSystemCallMute.swift" \
  "$app/AudioSessionOwnership.swift" "$app/VoiceDuplexPorts.swift" \
  "$app/VoiceDuplexCallCoordinator.swift" \
  "$repository_root/scripts/tests/VoiceDuplexSystemEndHostDefaults.swift" \
  "$repository_root/scripts/tests/VoiceDuplexSystemEndHostRegression.swift" \
  -o "$orot_test_root/voice-duplex-end"
"$orot_test_root/voice-duplex-end"
