#!/usr/bin/env bash
set -euo pipefail

root=$(git rev-parse --show-toplevel)
app="$root/apps/mobile/ios/OrotMobile"
gate="$root/packages/provider-openai/Sources/OpenAIProvider/PhotoTerminalReceiptGate.swift"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

# Compile the actual terminal receipt path, without UIKit, storage or transport.
# Only the probe's native visibility inputs and the unused original source are synthetic.
{
  cat <<'SWIFT'
import Foundation
final class OpenAIProviderPhotoTerminal {
    private static let shared = OpenAIProviderPhotoTerminal()
    private let gate = PhotoTerminalReceiptGate()
    private var mounted: (request: String, owner: PhotoTerminalReceiptGate.Owner)?
    private var boundOriginal: (request: String, present: Bool)?
    private func retireOriginal() { preconditionFailure("no enrolled source in the host test") }
    private static func onMain<T>(_ body: (OpenAIProviderPhotoTerminal) -> T) -> T {
        dispatchPrecondition(condition: .onQueue(.main))
        return body(shared)
    }
    static func acknowledge(_ request: String, _ receipt: String, _ emitter: AnyObject) -> Bool {
        shared.gate.consume(request: request, receipt: receipt, emitter: emitter)
    }
SWIFT
  sed -n '/^    static func register(/,/^    \/\/\/ Only the exact picker callback/{ /^    \/\/\/ Only the exact picker callback/!p; }' "$app/OpenAIProviderPhotoTerminal.swift"
  cat <<'SWIFT'
}

@main
struct HostTest {
    @MainActor
    static func main() {
        let route = ConversationPhotoRouteOwner.shared
        let packet: NSDictionary = ["type": "completed", "text": "synthetic", "toolCalls": []]
        let emitter = NSObject(), wrongEmitter = NSObject()
        let request = "photo-reply:" + String(repeating: "1", count: 32)
        let successor = "photo-reply:" + String(repeating: "2", count: 32)
        var leaseCurrent = true
        var viewCurrent = true

        func bind(_ id: String) -> PhotoTerminalReceiptGate.Owner? {
            OpenAIProviderPhotoTerminal.register(id) { leaseCurrent }
            return OpenAIProviderPhotoTerminal.bind(id, account: "synthetic-account", emitter: emitter)
        }
        func complete(_ id: String, _ owner: PhotoTerminalReceiptGate.Owner?) -> NSDictionary {
            OpenAIProviderPhotoTerminal.offer(packet, request: id, emitter: emitter, owner: owner)
        }
        func attach() -> ConversationPhotoRouteOwner.Witness? {
            route.claimAttachedView(generation: route.captureLogicalGeneration()) { viewCurrent }
        }
        func acknowledge(_ id: String, _ receipt: String, _ witnessEmitter: AnyObject) -> Bool {
            OpenAIProviderPhotoTerminal.acknowledge(id, receipt, witnessEmitter)
        }

        let absent = bind(request)
        precondition(absent == nil, "a UIKit lease without a mounted Conversation root must not authorize a receipt")
        precondition(complete(request, absent) === packet, "lack of a receipt must not suppress the caption")

        precondition(attach() != nil)
        guard let first = bind(request), let receipt = complete(request, first)["photoTerminalReceipt"] as? String
        else { preconditionFailure("exact authorized attachment did not offer a receipt") }
        precondition(!acknowledge(request, receipt, wrongEmitter))
        precondition(acknowledge(request, receipt, emitter))
        precondition(!acknowledge(request, receipt, emitter))

        guard let leaving = bind(request) else { preconditionFailure("missing attached receipt owner") }
        route.retireLogicalRoute()
        precondition(attach() != nil)
        precondition(complete(request, leaving) === packet, "reattach must not bless an earlier request")

        guard let old = bind(request), let oldReceipt = complete(request, old)["photoTerminalReceipt"] as? String
        else { preconditionFailure("failed to establish held echo") }
        route.retireLogicalRoute()
        precondition(attach() != nil)
        precondition(!acknowledge(request, oldReceipt, emitter), "reset must invalidate an already offered echo")

        guard let hidden = bind(successor) else { preconditionFailure("no fresh attached owner") }
        viewCurrent = false
        precondition(complete(successor, hidden) === packet)
        viewCurrent = true
        precondition(complete(successor, hidden) === packet, "an observed loss must not revive")
        precondition(bind(request) == nil)

        route.retireLogicalRoute()
        guard let detached = attach(), let owner = bind(request),
              let detachReceipt = complete(request, owner)["photoTerminalReceipt"] as? String
        else { preconditionFailure("failed to establish exact detached-echo control") }
        route.detach(detached)
        precondition(!acknowledge(request, detachReceipt, emitter))
        precondition(attach() == nil, "a detached mount may not reuse the same generation")

        route.retireLogicalRoute()
        guard attach() != nil, let staleLease = bind(successor) else { preconditionFailure("expected resumed attach") }
        leaseCurrent = false
        precondition(complete(successor, staleLease) === packet, "ordinary lease expiry still suppresses an echo")
        print("Mounted photo terminal: no mount, exact one-use echo, replace before offer/echo, hidden, detach, and expired lease passed.")
    }
}
SWIFT
} >"$tmp/HostTest.swift"

"${SWIFTC:-swiftc}" "$app/ConversationPhotoRouteOwner.swift" "$gate" "$tmp/HostTest.swift" -o "$tmp/test"
"$tmp/test"
