import Foundation
import OpenAIProvider
import UIKit

/// Owns one foreground photo echo. Both its UIKit execution lease and mounted Conversation view must still belong.
/// A native echo never stores bytes and is not a protected SQL/original-source commit receipt.
final class OpenAIProviderPhotoTerminal {
    private static let shared = OpenAIProviderPhotoTerminal()
    private let gate = PhotoTerminalReceiptGate()
    private var mounted: (request: String, owner: PhotoTerminalReceiptGate.Owner)?

    /// Installed only by the separate native enrolled protected writer factory.
    /// Authority is sticky and safe to read from its file worker.
    struct OriginalSource {
        let selection: OwnedPhotoAcceptedSourceBinding.Selection
        let expires: UInt64
        let authorityCurrent: @Sendable () -> Bool
        let observeAuthorityLoss: (@escaping @Sendable () -> Void) -> () -> Void
        let queue: DispatchQueue
        let prepare: DecodedPhotoCustody.Prepare
    }

    private struct BoundOriginal {
        let request: String
        let value: OwnedPhotoAcceptedSourceBinding
        let custody: DecodedPhotoCustody
        let stop: () -> Void
        weak var emitter: AnyObject?
    }

    private var selectedOriginal: OriginalSource?
    private var boundOriginal: BoundOriginal?

    private var observers: [NSObjectProtocol] = []

    private init() {
        let center = NotificationCenter.default
        for event in [
            UIApplication.willResignActiveNotification, UIApplication.protectedDataWillBecomeUnavailableNotification,
            UIScene.didDisconnectNotification, ConversationNativeSceneOwnership.windowReplaced,
        ] {
            observers.append(center.addObserver(forName: event, object: nil, queue: .main) { [weak self] _ in
                self?.mounted = nil
                self?.retireOriginal()
                self?.gate.retire()
            })
        }
    }

    private static func onMain<T>(_ body: (OpenAIProviderPhotoTerminal) -> T) -> T {
        if Thread.isMainThread {
            return body(shared)
        }
        return DispatchQueue.main.sync { body(shared) }
    }

    static func register(_ request: String, current: @escaping () -> Bool) {
        guard PhotoTerminalReceiptGate.acceptsRequestID(request) else { return }
        onMain { state in
            // A short lease is not proof the Conversation view is still attached.
            // All receipt-gate callbacks run on main; the ordinary caption does
            // not require a mount witness or a local terminal acknowledgement.
            MainActor.assumeIsolated {
                guard let mounted = ConversationPhotoRouteOwner.shared.captureCurrentAttachment() else { return }
                state.register(request, current: {
                    MainActor.assumeIsolated { current() && mounted() }
                })
            }
        }
    }

    private func register(_ request: String, current: @escaping () -> Bool) {
        let owner = PhotoTerminalReceiptGate.Owner(current: current)
        guard current() else { return }
        if let prior = boundOriginal, prior.request != request {
            retireOriginal()
        }
        mounted = (request, owner)
    }

    static func bind(_ request: String, account: String, emitter: AnyObject) -> PhotoTerminalReceiptGate.Owner? {
        onMain { state in
            guard let mounted = state.mounted, mounted.request == request,
                  state.gate.bind(request: request, account: account, emitter: emitter, owner: mounted.owner)
            else { return nil }
            state.mounted = nil // The exact eligible native lease can bind only once.
            return mounted.owner
        }
    }

    static func offer(_ packet: NSDictionary, request: String, emitter: AnyObject, owner: PhotoTerminalReceiptGate.Owner?) -> NSDictionary {
        guard let owner, packet["type"] as? String == "completed",
              let text = packet["text"] as? String, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              let calls = packet["toolCalls"] as? [Any], calls.isEmpty,
              let receipt = shared.gate.offer(request: request, emitter: emitter, owner: owner),
              let copy = packet.mutableCopy() as? NSMutableDictionary
        else { return packet }
        copy["photoTerminalReceipt"] = receipt
        return copy
    }

    /// Only the exact picker callback with an installed enrolled native owner
    /// can register a selection. The local token alone cannot recreate it.
    static func retainPickSelection(_ selection: OriginalSource) {
        onMain { state in
            state.retireOriginal()
            state.selectedOriginal = selection
        }
    }

    static func bindSelectedOriginal(
        _ tokens: [String], request: ChatGPTResponsesRequest, reply: String,
        account: String, emitter: AnyObject, owner: PhotoTerminalReceiptGate.Owner,
    ) {
        guard (1 ... 3).contains(tokens.count) else { return }
        let parsed = tokens.compactMap { token -> UUID? in
            guard token.utf8.count == 36, let id = UUID(uuidString: token), id.uuidString.lowercased() == token
            else { return nil }
            return id
        }
        guard parsed.count == tokens.count else { return }
        onMain { state in
            guard let source = state.selectedOriginal, source.authorityCurrent(),
                  let value = source.selection.bind(
                      tokens: parsed, request: request, reply: reply, account: account, owner: owner,
                  ), let custody = value.stageDecoded(request, expires: source.expires)
            else { return }
            let stop = source.observeAuthorityLoss { [weak custody] in
                custody?.retire()
            }
            state.boundOriginal = BoundOriginal(request: reply, value: value, custody: custody, stop: stop, emitter: emitter)
            guard source.authorityCurrent() else { state.retireOriginal(); return }
            DispatchQueue.main.asyncAfter(deadline: DispatchTime(uptimeNanoseconds: custody.expires)) {
                [weak state, weak custody] in
                if let state, let custody, state.boundOriginal?.custody === custody {
                    state.retireOriginal()
                }
            }
        }
    }

    static func consume(_ request: String, receipt: String, emitter: AnyObject, complete: @escaping (Bool) -> Void) {
        let consumed: Bool? = onMain { state in
            guard let bound = state.boundOriginal, bound.request == request, bound.emitter === emitter,
                  let source = state.selectedOriginal
            else { return state.gate.consume(request: request, receipt: receipt, emitter: emitter) }
            guard let delivery = state.gate.consumeDelivery(request: request, receipt: receipt, emitter: emitter)
            else { return false }
            guard source.authorityCurrent(), let identity = bound.value.accept(delivery) else {
                state.retireOriginal()
                return true // Ordinary caption settlement remains independent.
            }
            let custody = bound.custody
            let authorityCurrent = source.authorityCurrent
            guard let prepared = custody.prepareOnce(identity, using: { exact, images, live in
                guard authorityCurrent() else { return nil }
                // Pass only custody liveness. The canonical worker proves its mounted owner separately.
                return source.prepare(exact, images, live)
            }), authorityCurrent() else {
                state.retireOriginal()
                return true
            }
            source.queue.async {
                // The prepared writer rechecks the owner before using the custody bytes.
                prepared.perform()
                DispatchQueue.main.async {
                    if shared.boundOriginal?.custody === custody {
                        shared.retireOriginal()
                    }
                    // Receipt acceptance waits for this worker to settle. Its Bool does not attest durable adoption.
                    complete(true)
                }
            }
            return nil
        }
        if let consumed {
            complete(consumed)
        }
    }

    private func retireOriginal() {
        let previous = boundOriginal
        boundOriginal = nil
        previous?.custody.retire()
        selectedOriginal?.selection.retire()
        selectedOriginal = nil
        previous?.stop()
    }

    static func retireRequest(_ request: String, emitter: AnyObject) {
        guard PhotoTerminalReceiptGate.acceptsRequestID(request) else { return }
        onMain { state in
            state.gate.retire(request: request, emitter: emitter)
            if state.boundOriginal?.request == request, state.boundOriginal?.emitter === emitter {
                state.retireOriginal()
            }
            if state.mounted?.request == request {
                state.mounted = nil
            }
        }
    }

    static func retireEmitter(_ emitter: AnyObject, account: String? = nil) {
        onMain { state in
            if account == nil || account.map({ state.selectedOriginal?.selection.belongs(toAccount: $0) == true }) == true {
                state.retireOriginal()
            }
            state.gate.retire(account: account, emitter: emitter)
        }
    }
}
