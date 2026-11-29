import Foundation
import OpenAIProvider
import UIKit

/// Owns only one foreground photo echo, bound to the exact already admitted UIKit execution lease.
/// A native echo never stores bytes and is not a protected SQL/original-source commit receipt.
final class OpenAIProviderPhotoTerminal {
    private static let shared = OpenAIProviderPhotoTerminal()
    private let gate = PhotoTerminalReceiptGate()
    private var mounted: (request: String, owner: PhotoTerminalReceiptGate.Owner)?

    private struct BoundOriginal {
        let request: String
        let value: OwnedPhotoAcceptedSourceBinding
        weak var emitter: AnyObject?
    }

    private var selectedOriginal: OwnedPhotoAcceptedSourceBinding.Selection?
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
            let owner = PhotoTerminalReceiptGate.Owner(current: current)
            if current() {
                state.mounted = (request, owner)
            }
        }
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
    static func retainPickSelection(_ selection: OwnedPhotoAcceptedSourceBinding.Selection) {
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
            guard let value = state.selectedOriginal?.bind(
                tokens: parsed, request: request, reply: reply, account: account, owner: owner,
            ) else { return }
            state.boundOriginal = BoundOriginal(request: reply, value: value, emitter: emitter)
        }
    }

    static func consume(_ request: String, receipt: String, emitter: AnyObject) -> Bool {
        onMain { state in
            guard state.gate.consume(request: request, receipt: receipt, emitter: emitter) else { return false }
            // Stock still has no independent native media writer; ordinary echo
            // must not turn a successful caption into a storage operation.
            if state.boundOriginal?.request == request, state.boundOriginal?.emitter === emitter {
                state.retireOriginal()
            }
            return true
        }
    }

    /// Native only. Future factory must re-prove independent enrolled native
    /// source and protected SQL owner before using this exact byte identity.
    static func consumeProtectedOriginal(
        _ request: String, receipt: String, emitter: AnyObject,
    ) -> OwnedPhotoAcceptedSourceBinding.ByteIdentity? {
        onMain { state in
            guard let bound = state.boundOriginal, bound.request == request, bound.emitter === emitter,
                  let delivery = state.gate.consumeDelivery(request: request, receipt: receipt, emitter: emitter)
            else { return nil }
            defer { state.retireOriginal() }
            return bound.value.accept(delivery)
        }
    }

    private func retireOriginal() {
        selectedOriginal?.retire()
        selectedOriginal = nil
        boundOriginal = nil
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
            if account == nil || account.map({ state.selectedOriginal?.belongs(toAccount: $0) == true }) == true {
                state.retireOriginal()
            }
            state.gate.retire(account: account, emitter: emitter)
        }
    }
}
