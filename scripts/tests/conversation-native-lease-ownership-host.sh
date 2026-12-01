#!/usr/bin/env bash
set -euo pipefail

root=$(git rev-parse --show-toplevel)
source="$root/apps/mobile/ios/OrotMobile/ConversationNativeSceneOwnership.swift"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

# Exercise the exact Foundation-only production ownership policy without booting UIKit.
{
  printf 'import Foundation\n'
  sed -n '/^struct ConversationShortLeaseBook</,/^func conversationLeaseTerminalEvent/{ /^func conversationLeaseTerminalEvent/!p; }' "$source"
  cat <<'SWIFT'
var registry = ConversationShortLeaseBook<Int>()
let old = UUID(), current = UUID()
precondition(registry.witness(for: "a") == nil)
registry.register(1, requestId: "a", epoch: old)
let oldWitness = registry.witness(for: "a")!
let workerRead = DispatchSemaphore(value: 0)
let readAfterExpiry = DispatchSemaphore(value: 0)
let workerDone = DispatchSemaphore(value: 0)
DispatchQueue.global().async {
    precondition(oldWitness.isCurrent())
    workerRead.signal()
    precondition(readAfterExpiry.wait(timeout: .now() + 5) == .success)
    precondition(!oldWitness.isCurrent())
    workerDone.signal()
}
precondition(workerRead.wait(timeout: .now() + 5) == .success)
precondition(registry.retire("a", matching: old) == 1)
precondition(!registry.contains("a"))
registry.register(2, requestId: "a", epoch: current)
let currentWitness = registry.witness(for: "a")!
readAfterExpiry.signal()
precondition(workerDone.wait(timeout: .now() + 5) == .success)
precondition(currentWitness !== oldWitness && currentWitness.isCurrent())
precondition(registry.originalWitness(for: "a") === oldWitness)
precondition(!oldWitness.publishWhileCurrent { fatalError("Rearmed photo published") })
precondition(currentWitness.publishWhileCurrent { true })
precondition(registry.retire("a", matching: old) == nil)
precondition(registry.contains("a"))
precondition(registry.retire("foreign", matching: current) == nil)
precondition(currentWitness.isCurrent())
precondition(registry.retire("a", endingRequest: true) == 2)
precondition(!currentWitness.isCurrent() && registry.witness(for: "a") == nil)
precondition(registry.originalWitness(for: "a") == nil)
precondition(registry.retire("a", matching: current) == nil)
for visible in [false, true] {
 for continued in [false, true] {
   precondition(ConversationLeaseOwnership.retainAfterShortExpiry(hasContinued: continued, hasVisibleOwner: visible) == (continued || visible))
 }
}
for short in [false, true] {
 for continued in [false, true] {
   precondition(ConversationLeaseOwnership.rearmForBackground(hasShortLease: short, hasContinued: continued) == (!short && !continued))
 }
}
print("native short lease cross-queue revocation, generation ABA, exact Stop and current ownership truth tables passed")
SWIFT
} >"$tmp/main.swift"
xcrun swift "$tmp/main.swift"
