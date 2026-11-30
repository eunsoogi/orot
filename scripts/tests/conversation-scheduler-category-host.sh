#!/usr/bin/env bash
set -euo pipefail
root=$(git rev-parse --show-toplevel)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
# Exercise the actual fixed-domain classifier without emitting error descriptions or user data.
{
  printf 'import Foundation\n'
  sed -n '/^    func conversationSchedulerFailureCategory(/,/^    }/p' "$root/apps/mobile/ios/OrotMobile/ConversationNativeSceneOwnership.swift"
  cat <<'SWIFT'
precondition(conversationSchedulerFailureCategory(isSchedulerDomain: true, code: 1) == "unavailable")
precondition(conversationSchedulerFailureCategory(isSchedulerDomain: true, code: 2) == "tooManyPending")
precondition(conversationSchedulerFailureCategory(isSchedulerDomain: true, code: 3) == "notPermitted")
precondition(conversationSchedulerFailureCategory(isSchedulerDomain: true, code: 4) == "immediateRunIneligible")
precondition(conversationSchedulerFailureCategory(isSchedulerDomain: true, code: 99) == "other")
precondition(conversationSchedulerFailureCategory(isSchedulerDomain: false, code: 1) == "other")
print("scheduler categories are fixed and reject unrelated domains")
SWIFT
} >"$tmp/main.swift"
xcrun swift "$tmp/main.swift"
