#!/usr/bin/env bash
set -euo pipefail

repository_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
orot_test_root="$(mktemp -d "${TMPDIR:-/tmp}/orot-navigation-action-host.XXXXXX")"
trap 'rm -rf "$orot_test_root"' EXIT
macos_sdk="$(xcrun --sdk macosx --show-sdk-path)"

compile_catalyst() {
  xcrun swiftc -parse-as-library -sdk "$macos_sdk" -target arm64-apple-ios15.1-macabi \
    -Fsystem "$macos_sdk/System/iOSSupport/System/Library/Frameworks" \
    -I "$macos_sdk/System/iOSSupport/usr/lib/swift" -L "$macos_sdk/System/iOSSupport/usr/lib/swift" \
    "$@"
}

# Shipping navigation action tone with real UIKit through Mac Catalyst: secondary
# page actions keep neutral Glass on the clear rail, destructive wins over primary,
# and only root tabs and the shared overflow stay plain.
compile_catalyst \
  "$repository_root/apps/mobile/ios/Navigation/NavigationActionDescriptor.swift" \
  "$repository_root/apps/mobile/ios/Navigation/NavigationActionTone.swift" \
  "$repository_root/scripts/tests/NavigationActionToneHostRegression.swift" \
  -o "$orot_test_root/navigation-action-tone"
"$orot_test_root/navigation-action-tone"

# Shipping page-icon shape with real UIKit through Mac Catalyst: icon-only page actions
# stay circular on the right rail as in the bottom dock, on Glass, prominent Glass,
# filled and destructive surfaces.
compile_catalyst \
  "$repository_root/apps/mobile/ios/Navigation/NavigationActionDescriptor.swift" \
  "$repository_root/apps/mobile/ios/Navigation/NavigationActionTone.swift" \
  "$repository_root/apps/mobile/ios/Navigation/NavigationTextMetrics.swift" \
  "$repository_root/scripts/tests/NavigationPageIconShapeHostRegression.swift" \
  -o "$orot_test_root/navigation-page-icon-shape"
"$orot_test_root/navigation-page-icon-shape"

mkdir "$orot_test_root/chrome"
(cd "$repository_root" && node scripts/tests/extract-navigation-chrome-host.mjs "$orot_test_root/chrome")

# Shipping rail and dock action content with real UIKit through Mac Catalyst: a disabled
# icon and title are muted in each tone and appearance, and recover on the same button.
# Compare the actual rendered header glyph to the shared rail/dock content.
compile_catalyst \
  "$repository_root/apps/mobile/ios/Navigation/NavigationActionDescriptor.swift" \
  "$repository_root/apps/mobile/ios/Navigation/NavigationActionTone.swift" \
  "$repository_root/apps/mobile/ios/Navigation/NavigationTextMetrics.swift" \
  "$repository_root/apps/mobile/ios/Navigation/NavigationContextualActionContent.swift" \
  "$orot_test_root/chrome/GlassIconButton.swift" \
  "$repository_root/scripts/tests/NavigationAppearanceHostSupport.swift" \
  "$repository_root/scripts/tests/NavigationDisabledActionHostRegression.swift" \
  -o "$orot_test_root/navigation-disabled-action"
"$orot_test_root/navigation-disabled-action"

# Shipping Back button and root-tab bar through Mac Catalyst: a screen that blocks leaving
# mutes them in place, while a momentary pause keeps their look. React surface code is sliced off.
compile_catalyst \
  "$repository_root/apps/mobile/ios/Navigation/NavigationActionDescriptor.swift" \
  "$repository_root/apps/mobile/ios/Navigation/NavigationActionTone.swift" \
  "$repository_root/apps/mobile/ios/Navigation/NavigationTextMetrics.swift" \
  "$repository_root/apps/mobile/ios/Navigation/NavigationContextualActionContent.swift" \
  "$repository_root/apps/mobile/ios/Navigation/NavigationSelectionGlass.swift" \
  "$repository_root/apps/mobile/ios/Navigation/FloatingTopActionGeometry.swift" \
  "$orot_test_root/chrome/NavigationGlassButton.swift" \
  "$orot_test_root/chrome/NavigationRootGlassBar.swift" \
  "$orot_test_root/chrome/NavigationRootTabContent.swift" \
  "$repository_root/scripts/tests/NavigationAppearanceHostSupport.swift" \
  "$repository_root/scripts/tests/NavigationBlockedLeaveHostRegression.swift" \
  -o "$orot_test_root/navigation-blocked-leave"
"$orot_test_root/navigation-blocked-leave"
