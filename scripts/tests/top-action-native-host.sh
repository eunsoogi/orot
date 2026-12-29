#!/usr/bin/env bash
set -euo pipefail

# Shipping date sheet and original document viewer with real UIKit through Mac Catalyst:
# their top buttons are on the shared line over the content, without a bar or a strip.
repository_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
orot_test_root="$(mktemp -d "${TMPDIR:-/tmp}/orot-top-action-host.XXXXXX")"
trap 'rm -rf "$orot_test_root"' EXIT
macos_sdk="$(xcrun --sdk macosx --show-sdk-path)"
navigation="$repository_root/apps/mobile/ios/Navigation"
app="$repository_root/apps/mobile/ios/OrotMobile"
mkdir "$orot_test_root/chrome"
(cd "$repository_root" && node scripts/tests/extract-navigation-chrome-host.mjs "$orot_test_root/chrome")

xcrun swiftc -parse-as-library -sdk "$macos_sdk" -target arm64-apple-ios17.0-macabi \
  -Fsystem "$macos_sdk/System/iOSSupport/System/Library/Frameworks" \
  -I "$macos_sdk/System/iOSSupport/usr/lib/swift" -L "$macos_sdk/System/iOSSupport/usr/lib/swift" \
  "$navigation/FloatingTopActionGeometry.swift" "$navigation/FloatingTopActionRow.swift" \
  "$navigation/NavigationActionDescriptor.swift" "$navigation/NavigationRailActionPlacement.swift" \
  "$navigation/NavigationActionTone.swift" "$navigation/NavigationTextMetrics.swift" \
  "$navigation/NavigationContextualActionContent.swift" "$navigation/NavigationSelectionGlass.swift" \
  "$orot_test_root/chrome/NavigationGlassButton.swift" "$orot_test_root/chrome/NavigationRootTabContent.swift" \
  "$orot_test_root/chrome/NavigationShortRailScrollView.swift" \
  "$repository_root/scripts/tests/NavigationAppearanceHostSupport.swift" \
  "$app/DateSelectionMonth.swift" "$app/DateSelectionCalendarView.swift" "$app/DateSelectionDayButton.swift" \
  "$app/DateSelectionSheetDate.swift" "$app/DateSelectionSheet.swift" \
  "$app/DateSelectionSheetActionHost.swift" "$app/DateSelectionSheetChromeLayout.swift" \
  "$app/MedicalDocumentViewerActionLayout.swift" "$app/MedicalDocumentViewerActionChrome.swift" \
  "$app/MedicalDocumentViewerRailPresentation.swift" \
  "$app/MedicalDocumentViewerPlacement.swift" "$app/MedicalDocumentLocalFileController.swift" \
  "$app/MedicalDocumentViewerPage.swift" \
  "$repository_root/scripts/tests/TopActionHostDoubles.swift" \
  "$repository_root/scripts/tests/TopActionNativeHostRegression.swift" \
  -o "$orot_test_root/top-action-native"
"$orot_test_root/top-action-native"
