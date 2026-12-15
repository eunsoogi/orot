#!/usr/bin/env bash
set -euo pipefail

repository_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
orot_test_root="$(mktemp -d "${TMPDIR:-/tmp}/orot-recording-backup-host.XXXXXX")"
trap 'chmod -R u+w "$orot_test_root"; rm -rf "$orot_test_root"' EXIT

# The shipping recording store and backup eligibility with synthetic files only. A fixed
# scratch home moves Application Support away from app and user data.
swiftc -parse-as-library \
  "$repository_root/apps/mobile/ios/OrotMobile/RecordingFileStore.swift" \
  "$repository_root/apps/mobile/ios/OrotMobile/RecordingBackupEligibility.swift" \
  "$repository_root/scripts/tests/HostProtectedFiles.swift" \
  "$repository_root/scripts/tests/RecordingBackupEligibilityHostRegression.swift" \
  -o "$orot_test_root/RecordingBackupEligibilityHostRegression"

mkdir "$orot_test_root/home"
env TMPDIR="$orot_test_root" CFFIXED_USER_HOME="$orot_test_root/home" \
  "$orot_test_root/RecordingBackupEligibilityHostRegression"
