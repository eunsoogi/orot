#!/usr/bin/env bash
set -euo pipefail

repository_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)"
readonly orot_host_root="$repository_root/.orot-native-swift-host"
umask 077
# Exclusive creation refuses existing data, including symlinks and another run.
mkdir "$orot_host_root"
orot_host_identity="$(stat -f '%u:%d:%i' "$orot_host_root")"
readonly orot_host_identity
cleanup_host_root() {
  local status=$?
  trap - EXIT
  # Refuse cleanup when the scratch identity no longer matches this run.
  if [[ -L "$orot_host_root" || ! -d "$orot_host_root" ]] ||
    [[ "$(stat -f '%u:%d:%i' "$orot_host_root")" != "$orot_host_identity" ]] ||
    [[ "$(stat -f '%u' "$orot_host_root")" != "$(id -u)" ]]; then
    printf '%s\n' "Host scratch identity changed; preserving $orot_host_root" >&2
    exit 1
  fi
  (cd "$repository_root" && rm -rf -- .orot-native-swift-host) || exit 1
  exit "$status"
}
trap cleanup_host_root EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM
mkdir -p "$orot_host_root/Sources/NativeSwiftRegressions" "$orot_host_root/Tests/NativeSwiftRegressionsTests"

# The temporary package compiles shipping sources and original assertions without
# changing the iOS inventory or leaving host build products in the checkout.
for source in MedicationDoseCursor WorkoutPeriodQuantityAccumulator WorkoutPeriodDiagnostics AppleNativeToolRegistry AppleNativeToolGeneration AppleNativeToolTrace ProcessDiagnosticWitness LiveContinuationAudioAttribution \
  BackupEnvelopeFormat BackupEnvelope BackupKeyRing BackupKeychainStorage ICloudBackupFailure ICloudBackupRecords ICloudBackupOperationResults ICloudBackupStore ICloudBackupAvailability \
  ICloudBackupFileSets ICloudBackupManifest ICloudBackupLedger ICloudBackupRetention ICloudBackupRemote ICloudBackupStaging \
  ICloudBackupEngine ICloudBackupCleanup ICloudBackupSnapshotReader ICloudBackupRunner ICloudBackupRestore ICloudBackupRestorePlacement ICloudBackupRestorer; do
  cp "$repository_root/apps/mobile/ios/OrotMobile/$source.swift" "$orot_host_root/Sources/NativeSwiftRegressions/"
done
for suite in MedicationDoseCursorTests WorkoutPeriodQuantityRoutingTests AppleNativeToolLifecycleTests AppleNativeToolResultHandoffTests AppleNativeContextBudgetTests ProcessDiagnosticWitnessTests LiveContinuationAudioAttributionTests \
  BackupEnvelopeTests BackupKeyRingTests ICloudBackupRecordsTests ICloudBackupOperationResultsTests \
  ICloudBackupTestSupport ICloudBackupEngineTests ICloudBackupRetentionTests ICloudBackupRestoreTests ICloudBackupRestoreRollbackTests \
  ICloudBackupRestoreVersionTests ICloudBackupZoneTests ICloudBackupRestoreCancelTests; do
  cp "$repository_root/scripts/tests/$suite.swift" "$orot_host_root/Tests/NativeSwiftRegressionsTests/"
done
# Stamped meal photo copies: the shipping renderer and file store with synthetic images only.
for source in MealPhotoFileStore MealPhotoFileStoreFailure ProtectedFileDirectory StagedProtectedFiles MealPhotoStampStore MealPhotoStamper \
  MealPhotoImporter MealPhotoProcessor ProtectedExportFolder MealPhotoExportFiles MealPhotoCardBatch MealPhotoCardDecodedImages MealPhotoCardReadAuthority MealPhotoCardPixels; do
  cp "$repository_root/apps/mobile/ios/OrotMobile/$source.swift" "$orot_host_root/Sources/NativeSwiftRegressions/"
done
for suite in MealPhotoStampTests MealPhotoStampFixtures MealPhotoExportFilesTests MealPhotoDayPreviewBatchTests MealPhotoCardStampTests MealPhotoCardDecodedLRUTests MealPhotoCardPixelsTests MealPhotoCardPixelsUnprotectedFixtureTests; do
  cp "$repository_root/scripts/tests/$suite.swift" "$orot_host_root/Tests/NativeSwiftRegressionsTests/"
done
cat >"$orot_host_root/Package.swift" <<'SWIFT'
// swift-tools-version: 5.9
import PackageDescription
let package = Package(
    name: "NativeSwiftRegressions",
    platforms: [.macOS(.v13)],
    targets: [
        .target(name: "NativeSwiftRegressions", swiftSettings: [.define("OROT_HOST_SWIFT_TESTS")]),
        .testTarget(name: "NativeSwiftRegressionsTests", dependencies: ["NativeSwiftRegressions"],
                    swiftSettings: [.define("OROT_HOST_SWIFT_TESTS")]),
    ]
)
SWIFT
# Limit compiler processes, not the concurrency exercised inside each test.
xcrun swift test --jobs 1 --package-path "$orot_host_root"

# Verify the native Saved Memory read and lazy handoff using only synthetic input.
memory_sources="$repository_root/apps/mobile/ios/OrotMobile"
xcrun clang++ -std=c++20 -fobjc-arc -framework Foundation -lsqlite3 -I "$memory_sources" \
  "$repository_root/scripts/tests/SavedMemoryShareReadHostRegression.mm" \
  -o "$orot_host_root/memory-read"
"$orot_host_root/memory-read"
xcrun swiftc -parse-as-library "$memory_sources/SavedMemoryShareAccess.swift" \
  "$repository_root/scripts/tests/SavedMemoryShareAccessHostRegression.swift" \
  -o "$orot_host_root/memory-access"
"$orot_host_root/memory-access"

# Recording export copies with the shared protected-file guard: on a host that cannot
# create or read protected files those cases are skipped with a reason; the rest still run.
TMPDIR="$orot_host_root" "$repository_root/scripts/tests/recording-export-files-host.sh"

# Recording backup eligibility: a recording excluded moments earlier reads as included,
# in this process and in a second one, once the recording store returns. Same skip guard.
TMPDIR="$orot_host_root" "$repository_root/scripts/tests/recording-backup-eligibility-host.sh"

# Exercise the shipping admission method with deterministic platform doubles.
(cd "$repository_root" && node scripts/tests/extract-continued-work-host.mjs "$orot_host_root/ContinuedWork.swift")
xcrun swiftc "$orot_host_root/ContinuedWork.swift" \
  "$repository_root/scripts/tests/ConversationContinuedReadmissionHostRegression.swift" \
  -o "$orot_host_root/continued-readmission"
"$orot_host_root/continued-readmission"

# Shipping Schedule resume and first-thumbnail read paths with platform doubles:
# an unchanged return asks no Calendar permission, and an interrupted first
# read retries in either completion order.
(cd "$repository_root" && node scripts/tests/native-return-hosts.mjs "$orot_host_root/native-return")

# Shipping date-selection grid with real UIKit objects through Mac Catalyst: visible
# text, VoiceOver names, states, Dynamic Type and 320pt targets follow the app
# language under both English and Korean system languages.
macos_sdk="$(xcrun --sdk macosx --show-sdk-path)"
xcrun swiftc -parse-as-library -sdk "$macos_sdk" -target arm64-apple-ios15.1-macabi \
  -Fsystem "$macos_sdk/System/iOSSupport/System/Library/Frameworks" \
  -I "$macos_sdk/System/iOSSupport/usr/lib/swift" -L "$macos_sdk/System/iOSSupport/usr/lib/swift" \
  "$repository_root/apps/mobile/ios/OrotMobile/DateSelectionMonth.swift" \
  "$repository_root/apps/mobile/ios/OrotMobile/DateSelectionCalendarView.swift" \
  "$repository_root/apps/mobile/ios/OrotMobile/DateSelectionDayButton.swift" \
  "$repository_root/scripts/tests/DateSelectionCalendarViewHostRegression.swift" \
  -o "$orot_host_root/date-selection-calendar"
"$orot_host_root/date-selection-calendar" -AppleLanguages '(en)' -AppleLocale en_US
"$orot_host_root/date-selection-calendar" -AppleLanguages '(ko)' -AppleLocale ko_KR

# Exercise typed discovery before confirmation and actual Memory item requests
# on a UIKit controller without showing the chooser or sending anything.
xcrun swiftc -parse-as-library -sdk "$macos_sdk" -target arm64-apple-ios15.1-macabi \
  -Fsystem "$macos_sdk/System/iOSSupport/System/Library/Frameworks" \
  -I "$macos_sdk/System/iOSSupport/usr/lib/swift" -L "$macos_sdk/System/iOSSupport/usr/lib/swift" \
  "$memory_sources/PopoverSourceRegion.swift" "$memory_sources/SavedMemoryShareAccess.swift" \
  "$memory_sources/SavedMemoryShareSheet.swift" "$repository_root/scripts/tests/SavedMemoryShareSheetHostRegression.swift" \
  -o "$orot_host_root/memory-sheet"
"$orot_host_root/memory-sheet"

# UIKit renders both rows' action images offscreen. A short row or an absent
# symbol must leave the original title available to the system.
xcrun --sdk macosx clang -target arm64-apple-ios15.1-macabi -fobjc-arc -Werror \
  -isysroot "$macos_sdk" -iframework "$macos_sdk/System/iOSSupport/System/Library/Frameworks" \
  -framework UIKit -framework Foundation -framework CoreGraphics \
  -I "$repository_root/apps/mobile/ios/Navigation" \
  "$repository_root/scripts/tests/MaterialSwipeArtworkHostRegression.m" \
  -o "$orot_host_root/material-swipe-artwork"
"$orot_host_root/material-swipe-artwork"

# Shipping navigation action tone with real UIKit through Mac Catalyst: secondary
# page actions keep neutral Glass on the clear rail, destructive wins over primary,
# and only root tabs and the shared overflow stay plain.
xcrun swiftc -parse-as-library -sdk "$macos_sdk" -target arm64-apple-ios15.1-macabi \
  -Fsystem "$macos_sdk/System/iOSSupport/System/Library/Frameworks" \
  -I "$macos_sdk/System/iOSSupport/usr/lib/swift" -L "$macos_sdk/System/iOSSupport/usr/lib/swift" \
  "$repository_root/apps/mobile/ios/Navigation/NavigationActionDescriptor.swift" \
  "$repository_root/apps/mobile/ios/Navigation/NavigationActionTone.swift" \
  "$repository_root/scripts/tests/NavigationActionToneHostRegression.swift" \
  -o "$orot_host_root/navigation-action-tone"
"$orot_host_root/navigation-action-tone"

# Shipping page-icon shape with real UIKit through Mac Catalyst: icon-only page actions
# stay circular on the right rail as in the bottom dock, on Glass, prominent Glass,
# filled and destructive surfaces.
xcrun swiftc -parse-as-library -sdk "$macos_sdk" -target arm64-apple-ios15.1-macabi \
  -Fsystem "$macos_sdk/System/iOSSupport/System/Library/Frameworks" \
  -I "$macos_sdk/System/iOSSupport/usr/lib/swift" -L "$macos_sdk/System/iOSSupport/usr/lib/swift" \
  "$repository_root/apps/mobile/ios/Navigation/NavigationActionDescriptor.swift" \
  "$repository_root/apps/mobile/ios/Navigation/NavigationActionTone.swift" \
  "$repository_root/apps/mobile/ios/Navigation/NavigationTextMetrics.swift" \
  "$repository_root/scripts/tests/NavigationPageIconShapeHostRegression.swift" \
  -o "$orot_host_root/navigation-page-icon-shape"
"$orot_host_root/navigation-page-icon-shape"

# Shipping rail and dock action content with real UIKit through Mac Catalyst: a disabled
# icon and title are muted in each tone and appearance, and recover on the same button.
xcrun swiftc -parse-as-library -sdk "$macos_sdk" -target arm64-apple-ios15.1-macabi \
  -Fsystem "$macos_sdk/System/iOSSupport/System/Library/Frameworks" \
  -I "$macos_sdk/System/iOSSupport/usr/lib/swift" -L "$macos_sdk/System/iOSSupport/usr/lib/swift" \
  "$repository_root/apps/mobile/ios/Navigation/NavigationActionDescriptor.swift" \
  "$repository_root/apps/mobile/ios/Navigation/NavigationActionTone.swift" \
  "$repository_root/apps/mobile/ios/Navigation/NavigationTextMetrics.swift" \
  "$repository_root/apps/mobile/ios/Navigation/NavigationContextualActionContent.swift" \
  "$repository_root/scripts/tests/NavigationDisabledActionHostRegression.swift" \
  -o "$orot_host_root/navigation-disabled-action"
"$orot_host_root/navigation-disabled-action"

# Shipping title-blur sources with real UIKit and Accelerate through Mac Catalyst.
xcrun swiftc -parse-as-library -sdk "$macos_sdk" -target arm64-apple-ios15.1-macabi \
  -Fsystem "$macos_sdk/System/iOSSupport/System/Library/Frameworks" \
  -I "$macos_sdk/System/iOSSupport/usr/lib/swift" -L "$macos_sdk/System/iOSSupport/usr/lib/swift" \
  "$repository_root/apps/mobile/ios/Navigation/TitleBlurRecipe.swift" \
  "$repository_root/apps/mobile/ios/Navigation/ColorlessBackdropBlur.swift" \
  "$repository_root/apps/mobile/ios/Navigation/AppRenderedTitleBlur.swift" \
  "$repository_root/apps/mobile/ios/Navigation/HeaderMaterialMask.swift" \
  "$repository_root/apps/mobile/ios/Navigation/ComposerGlassView.swift" \
  "$repository_root/scripts/tests/TitleBlurMaterialHostRegression.swift" \
  "$repository_root/scripts/tests/TitleBlurFallbackHostRegression.swift" \
  "$repository_root/scripts/tests/TitleBlurReduceTransparencyHostRegression.swift" \
  -o "$orot_host_root/title-blur-material"
"$orot_host_root/title-blur-material"

# Shipping Live native tool table, stock attestation, manifest, admission and result
# dispatch through Mac Catalyst. The admission struct, receipt digest and source pins
# are sliced from their shipping files without the call or socket implementation; a
# socket double replaces the WebSocket. No Keychain read, network or device is used.
live_native_sources="$repository_root/apps/mobile/ios/OrotMobile"
(cd "$repository_root" && node scripts/tests/extract-live-native-host.mjs \
  "$orot_host_root/LiveNativeHost.swift" "$orot_host_root/LiveCommonV3SourcePinsHost.swift")
xcrun swiftc -parse-as-library -sdk "$macos_sdk" -target arm64-apple-ios15.1-macabi \
  -Fsystem "$macos_sdk/System/iOSSupport/System/Library/Frameworks" \
  -I "$macos_sdk/System/iOSSupport/usr/lib/swift" -L "$macos_sdk/System/iOSSupport/usr/lib/swift" \
  "$live_native_sources/LiveNativeToolRegistry.swift" \
  "$live_native_sources/LiveStockHealthAttestation.swift" \
  "$live_native_sources/LiveCommonToolCatalog.swift" \
  "$live_native_sources/LiveCanonicalContextV3Transport.swift" \
  "$live_native_sources/LiveConversationToolsSettingsWitness.swift" \
  "$live_native_sources/RealtimeVoiceCanonicalHealthAdmission.swift" \
  "$live_native_sources/RealtimeVoiceCanonicalHealthMailbox.swift" \
  "$live_native_sources/RealtimeVoiceResultDispatchAuthority.swift" \
  "$live_native_sources/RealtimeVoiceNativeResultBatch.swift" \
  "$live_native_sources/RealtimeVoiceToolLease.swift" \
  "$orot_host_root/LiveNativeHost.swift" \
  "$orot_host_root/LiveCommonV3SourcePinsHost.swift" \
  "$repository_root/scripts/tests/LiveNativeToolRegistryHostRegression.swift" \
  "$repository_root/scripts/tests/LiveNativeReadCatalogHostRegression.swift" \
  "$repository_root/scripts/tests/LiveNativeReadBoundaryHostRegression.swift" \
  -o "$orot_host_root/live-native-tool-registry"
"$orot_host_root/live-native-tool-registry"

# Invoke the shipping UIKit item source on Mac Catalyst without showing a chooser.
xcrun swiftc -parse-as-library -D OROT_TESTS -sdk "$macos_sdk" -target arm64-apple-ios15.1-macabi \
  -Fsystem "$macos_sdk/System/iOSSupport/System/Library/Frameworks" \
  -I "$macos_sdk/System/iOSSupport/usr/lib/swift" -L "$macos_sdk/System/iOSSupport/usr/lib/swift" \
  -import-objc-header "$live_native_sources/ConversationMaterialQuery.h" \
  "$live_native_sources/ConversationMaterialGrant.swift" \
  "$repository_root/scripts/tests/ConversationMaterialShareHostRegression.swift" \
  "$repository_root/scripts/tests/ConversationMaterialItemHostRegression.swift" \
  -o "$orot_host_root/conversation-material-share"
"$orot_host_root/conversation-material-share"

# Shipping Conversation file validation, local scoped read, and draft isolation.
xcrun swiftc -parse-as-library \
  "$repository_root/apps/mobile/ios/OrotMobile/ConversationFileValidation.swift" \
  "$repository_root/apps/mobile/ios/OrotMobile/ConversationLocalFile.swift" \
  "$repository_root/apps/mobile/ios/OrotMobile/ConversationFileDraft.swift" \
  "$repository_root/scripts/tests/ConversationFileValidationHostRegression.swift" \
  -o "$orot_host_root/conversation-file-validation"
"$orot_host_root/conversation-file-validation"

# Shipping ConversationFilePicker delegate lifecycle with real UIKit through Mac Catalyst.
xcrun swiftc -parse-as-library -sdk "$macos_sdk" -target arm64-apple-ios15.1-macabi \
  -Fsystem "$macos_sdk/System/iOSSupport/System/Library/Frameworks" \
  -I "$macos_sdk/System/iOSSupport/usr/lib/swift" -L "$macos_sdk/System/iOSSupport/usr/lib/swift" \
  "$repository_root/apps/mobile/ios/OrotMobile/ConversationFileValidation.swift" \
  "$repository_root/apps/mobile/ios/OrotMobile/ConversationLocalFile.swift" \
  "$repository_root/apps/mobile/ios/OrotMobile/ConversationFileDraft.swift" \
  "$repository_root/apps/mobile/ios/OrotMobile/MedicalDocumentTextExtractor.swift" \
  "$repository_root/apps/mobile/ios/OrotMobile/MedicalDocumentTextRecognition.swift" \
  "$repository_root/apps/mobile/ios/OrotMobile/ConversationFilePicker.swift" \
  "$repository_root/scripts/tests/ConversationFilePickerHostRegression.swift" \
  -o "$orot_host_root/conversation-file-picker"
"$orot_host_root/conversation-file-picker"

# Shipping Claude and Gemini native stream transport against a loopback server with
# synthetic bytes: a reply guarded by the lookup-answer watchdog is not cut by the
# transport idle or total limit, and its transport timeout is reported as a stall.
xcrun swiftc -parse-as-library \
  "$repository_root/apps/mobile/ios/OrotMobile/HttpEventStream.swift" \
  "$repository_root/scripts/tests/HttpEventStreamHostRegression.swift" \
  -o "$orot_host_root/http-event-stream"
"$orot_host_root/http-event-stream"

# FormScrollGeometry floating composer and assistant identity occlusion boundaries on macOS host.
xcrun swiftc -parse-as-library \
  "$repository_root/apps/mobile/ios/OrotUITests/"FormScroll{Geometry,TopOcclusion}.swift \
  "$repository_root/scripts/tests/FormScrollGeometryHostRegression.swift" \
  -o "$orot_host_root/form-scroll-geometry"
"$orot_host_root/form-scroll-geometry"
