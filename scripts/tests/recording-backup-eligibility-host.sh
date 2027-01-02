#!/usr/bin/env bash
set -euo pipefail

repository_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
orot_test_root="$(mktemp -d "${TMPDIR:-/tmp}/orot-recording-backup-host.XXXXXX")"
trap 'chmod -R u+w "$orot_test_root"; rm -rf "$orot_test_root"' EXIT

# The shipping recording store and backup eligibility with synthetic files only. A fixed
# scratch home moves Application Support away from app and user data.
swiftc -parse-as-library \
  "$repository_root/apps/mobile/ios/OrotMobile/RecordingFileStore.swift" \
  "$repository_root/apps/mobile/ios/OrotMobile/LocalDataFiles.swift" \
  "$repository_root/apps/mobile/ios/OrotMobile/LocalDataQuarantine.swift" \
  "$repository_root/apps/mobile/ios/OrotMobile/ProtectedFileDirectory.swift" \
  "$repository_root/apps/mobile/ios/OrotMobile/RecordingBackupEligibility.swift" \
  "$repository_root/apps/mobile/ios/OrotMobile/RecordingCaptureFiles.swift" \
  "$repository_root/apps/mobile/ios/OrotMobile/ICloudBackupFileSets.swift" \
  "$repository_root/scripts/tests/HostProtectedFiles.swift" \
  "$repository_root/scripts/tests/RecordingBackupEligibilityHostSupport.swift" \
  "$repository_root/scripts/tests/RecordingCaptureFilesHostRegression.swift" \
  "$repository_root/scripts/tests/RecordingBackupEligibilityHostRegression.swift" \
  -o "$orot_test_root/RecordingBackupEligibilityHostRegression"

# A flag that stays excluded after the clear: the same store with a generated readback copy.
(cd "$repository_root" && node scripts/tests/extract-recording-backup-stuck-host.mjs \
  "$orot_test_root/RecordingBackupEligibilityStuck.swift")
swiftc -parse-as-library \
  "$repository_root/apps/mobile/ios/OrotMobile/RecordingFileStore.swift" \
  "$repository_root/apps/mobile/ios/OrotMobile/LocalDataFiles.swift" \
  "$repository_root/apps/mobile/ios/OrotMobile/LocalDataQuarantine.swift" \
  "$repository_root/apps/mobile/ios/OrotMobile/ProtectedFileDirectory.swift" \
  "$orot_test_root/RecordingBackupEligibilityStuck.swift" \
  "$repository_root/apps/mobile/ios/OrotMobile/RecordingCaptureFiles.swift" \
  "$repository_root/apps/mobile/ios/OrotMobile/ICloudBackupFileSets.swift" \
  "$repository_root/scripts/tests/HostProtectedFiles.swift" \
  "$repository_root/scripts/tests/RecordingBackupEligibilityHostSupport.swift" \
  "$repository_root/scripts/tests/RecordingBackupEligibilityStuckHostRegression.swift" \
  -o "$orot_test_root/RecordingBackupEligibilityStuckHostRegression"

for regression in RecordingBackupEligibilityHostRegression RecordingBackupEligibilityStuckHostRegression; do
  mkdir "$orot_test_root/home-$regression"
  env TMPDIR="$orot_test_root" CFFIXED_USER_HOME="$orot_test_root/home-$regression" \
    "$orot_test_root/$regression"
done

# A captured file changes its backup flag as it moves into Recordings. Keep this process
# and its filesystem separate from the pre-existing backup readback controls.
mkdir "$orot_test_root/home-capture"
env TMPDIR="$orot_test_root" CFFIXED_USER_HOME="$orot_test_root/home-capture" \
  "$orot_test_root/RecordingBackupEligibilityHostRegression" --capture
