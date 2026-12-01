#!/usr/bin/env bash
set -euo pipefail
root=$(git rev-parse --show-toplevel)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
# Compile the test fixture's real admission predicate against distinguishable grant states.
{
  printf 'import Foundation\n'
  sed -n '/^    func conversationFixtureGrant</,/^    }/p' "$root/apps/mobile/ios/OrotMobile/ConversationNativeSceneOwnership.swift"
  cat <<'SWIFT'
let witness = "live-grant"
precondition(conversationFixtureGrant(routing: true, owned: true, shortLease: true, grant: witness) == witness)
precondition(conversationFixtureGrant(routing: false, owned: true, shortLease: true, grant: witness) == nil)
precondition(conversationFixtureGrant(routing: false, owned: true, shortLease: false, grant: witness) == witness)
precondition(conversationFixtureGrant(routing: true, owned: false, shortLease: false, grant: witness) == nil)
precondition(conversationFixtureGrant(routing: true, owned: true, shortLease: false, grant: Optional<String>.none) == nil)
print("fixture grant preserves exact ownership and live witness; routing permits concurrent short lease")
SWIFT
} >"$tmp/main.swift"
xcrun swift "$tmp/main.swift"
