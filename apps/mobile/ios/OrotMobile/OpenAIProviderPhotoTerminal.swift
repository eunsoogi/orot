import Foundation
import OpenAIProvider
import UIKit

/// Owns only one foreground photo echo, bound to the exact already admitted UIKit execution lease.
/// A native echo never stores bytes and is not a protected SQL/original-source commit receipt.
final class OpenAIProviderPhotoTerminal {
    private static let shared = OpenAIProviderPhotoTerminal()
    private let gate = PhotoTerminalReceiptGate()
    private var mounted: (request: String, owner: PhotoTerminalReceiptGate.Owner)?

    private var observers: [NSObjectProtocol] = []

    private init() {
        let center = NotificationCenter.default
        for event in [
            UIApplication.willResignActiveNotification, UIApplication.protectedDataWillBecomeUnavailableNotification,
            UIScene.didDisconnectNotification, ConversationNativeSceneOwnership.windowReplaced,
        ] {
            observers.append(center.addObserver(forName: event, object: nil, queue: .main) { [weak self] _ in
                self?.mounted = nil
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

    static func consume(_ request: String, receipt: String, emitter: AnyObject) -> Bool {
        onMain { $0.gate.consume(request: request, receipt: receipt, emitter: emitter) }
    }

    static func retireRequest(_ request: String, emitter: AnyObject) {
        guard PhotoTerminalReceiptGate.acceptsRequestID(request) else { return }
        onMain { state in
            state.gate.retire(request: request, emitter: emitter)
            if state.mounted?.request == request {
                state.mounted = nil
            }
        }
    }

    static func retireEmitter(_ emitter: AnyObject, account: String? = nil) {
        onMain { $0.gate.retire(account: account, emitter: emitter) }
    }
}
