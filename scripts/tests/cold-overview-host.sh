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

# React's bridge is not linked by this standalone host. Require its optional window forwarding
# to match the identity-checked nil and unrelated-window behavior exercised below.
bridge_scene_connected="$(sed -n '/^    func sceneConnected(window: UIWindow) {$/,/^    }$/p' "$app/ColdOverviewBridge.swift")"
[[ "$bridge_scene_connected" == $'    func sceneConnected(window: UIWindow) {\n        sceneConnected(root: window) { [weak window] work in\n            guard let window else { return nil }\n            return OrotObserveColdOverviewMounts(window, work)\n        }\n    }' ]] || {
  echo "Cold overview bridge retains its window before reveal" >&2
  exit 1
}
bridge_scene_left="$(sed -n '/^    func sceneLeft(window: UIWindow?) {$/,/^    }$/p' "$app/ColdOverviewBridge.swift")"
[[ "$bridge_scene_left" == $'    func sceneLeft(window: UIWindow?) {\n        leftForeground(root: window)\n    }' ]] || {
  echo "Cold overview bridge drops the nil window fallback" >&2
  exit 1
}

xcrun swiftc -parse-as-library -sdk "$macos_sdk" -target arm64-apple-ios17.0-macabi \
  -Fsystem "$macos_sdk/System/iOSSupport/System/Library/Frameworks" \
  -I "$macos_sdk/System/iOSSupport/usr/lib/swift" -L "$macos_sdk/System/iOSSupport/usr/lib/swift" \
  -import-objc-header "$app/OrotColdOverviewDrawingSource.h" \
  "$app"/ColdOverview{Record,History,Launch,Widgets,Display,Trace}.swift \
  "$app/ICloudBackupFileSets.swift" "$app/LocalDataFiles.swift" "$app/LocalDataQuarantine.swift" "$app/ProtectedFileDirectory.swift" \
  "$repository_root"/scripts/tests/ColdOverview{Record,Drawing,Flow,MountObservation}HostRegression.swift \
  -o "$orot_test_root/cold-overview"
"$orot_test_root/cold-overview" "$orot_test_root"
