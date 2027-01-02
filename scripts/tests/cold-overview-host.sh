#!/usr/bin/env bash
set -euo pipefail

# The record of the latest starts with shipping sources and real UIKit views through Mac
# Catalyst: what one start holds, which names it accepts, the file, and widget changes.
# All starts and views are synthetic; the file is written to a private temporary folder.
repository_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
orot_test_root="$(mktemp -d "${TMPDIR:-/tmp}/orot-cold-overview-host.XXXXXX")"
trap 'rm -rf "$orot_test_root"' EXIT
macos_sdk="$(xcrun --sdk macosx --show-sdk-path)"
app="$repository_root/apps/mobile/ios/OrotMobile"

xcrun swiftc -parse-as-library -sdk "$macos_sdk" -target arm64-apple-ios17.0-macabi \
  -Fsystem "$macos_sdk/System/iOSSupport/System/Library/Frameworks" \
  -I "$macos_sdk/System/iOSSupport/usr/lib/swift" -L "$macos_sdk/System/iOSSupport/usr/lib/swift" \
  "$app"/ColdOverview{Record,History,Launch,Widgets,Display,Trace}.swift \
  "$app/ICloudBackupFileSets.swift" "$app/LocalDataFiles.swift" "$app/LocalDataQuarantine.swift" "$app/ProtectedFileDirectory.swift" \
  "$repository_root"/scripts/tests/ColdOverview{Record,Drawing,Flow}HostRegression.swift \
  -o "$orot_test_root/cold-overview"
"$orot_test_root/cold-overview" "$orot_test_root"
