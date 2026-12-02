import CoreFoundation
import Foundation
import React
import UIKit

/// Maps an expiring UIKit grant onto a retained request without trusting React AppState.
final class ConversationNativeSceneOwnership {
    private weak var window: UIWindow?
    private weak var scene: UIWindowScene?
    private var leases = ConversationShortLeaseBook<UIBackgroundTaskIdentifier>()

    func bindWindow() {
        window = (UIApplication.shared.delegate as? AppDelegate)?.window
        scene = window?.windowScene
    }

    func clearWindow() {
        window = nil
        scene = nil
    }

    var hasCurrentWindow: Bool {
        guard let window, let scene else { return false }
        return window === (UIApplication.shared.delegate as? AppDelegate)?.window &&
            window.windowScene === scene
    }

    var hasVisibleForegroundOwner: Bool {
        guard UIApplication.shared.isProtectedDataAvailable,
              let window,
              hasCurrentWindow,
              !window.isHidden, window.alpha > 0,
              window.rootViewController?.viewIfLoaded?.window === window,
              let scene
        else { return false }
        return scene.activationState == .foregroundActive || scene.activationState == .foregroundInactive
    }

    static let windowReplaced = Notification.Name("OrotConversationOwningWindowReplaced")

    func observeLifecycle(
        _ center: NotificationCenter,
        background: @escaping () -> Void,
        detach: @escaping () -> Void,
    ) -> [NSObjectProtocol] {
        let entered = center.addObserver(forName: UIScene.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] notification in
            guard let self, let scene = notification.object as? UIWindowScene, scene === self.scene,
                  scene.activationState == .background
            else { return }
            if hasCurrentWindow {
                background()
            } else {
                detach()
            }
        }
        let disconnected = center.addObserver(forName: UIScene.didDisconnectNotification, object: nil, queue: .main) { [weak self] notification in
            guard let self, let scene = notification.object as? UIWindowScene, scene === self.scene else { return }
            detach()
        }
        let replaced = center.addObserver(forName: Self.windowReplaced, object: nil, queue: .main) { [weak self] notification in
            guard let self, let window = notification.object as? UIWindow, window === self.window,
                  !hasCurrentWindow
            else { return }
            detach()
        }
        return [entered, disconnected, replaced]
    }

    func hasShortLease(_ requestId: String) -> Bool {
        leases.contains(requestId)
    }

    func shortLeaseWitness(_ requestId: String, original: Bool) -> ConversationShortLeaseWitness? {
        dispatchPrecondition(condition: .onQueue(.main))
        return original ? leases.originalWitness(for: requestId) : leases.witness(for: requestId)
    }

    func beginShortLease(_ requestId: String, expired: @escaping () -> Void) -> Bool {
        guard !leases.contains(requestId) else { return false }
        let epoch = UUID()
        let task = UIApplication.shared.beginBackgroundTask(withName: "Conversation request") { [weak self] in
            guard let self, let task = leases.retire(requestId, matching: epoch) else { return }
            UIApplication.shared.endBackgroundTask(task)
            expired()
        }
        guard task != .invalid else { return false }
        leases.register(task, requestId: requestId, epoch: epoch)
        return true
    }

    func finishShortLease(_ requestId: String) {
        if let task = leases.retire(requestId, endingRequest: true) {
            UIApplication.shared.endBackgroundTask(task)
        }
    }
}

/// Private generation registry for short native resources; old callback IDs cannot adopt a new grant.
struct ConversationShortLeaseBook<Resource> {
    private struct Entry {
        let epoch: UUID
        let resource: Resource
        let witness: ConversationShortLeaseWitness
    }

    private var entries: [String: Entry] = [:]
    private var originals: [String: ConversationShortLeaseWitness] = [:]

    func contains(_ requestId: String) -> Bool {
        entries[requestId] != nil
    }

    func witness(for requestId: String) -> ConversationShortLeaseWitness? {
        entries[requestId]?.witness
    }

    func originalWitness(for requestId: String) -> ConversationShortLeaseWitness? {
        originals[requestId]
    }

    mutating func register(_ resource: Resource, requestId: String, epoch: UUID) {
        precondition(entries[requestId] == nil)
        let witness = ConversationShortLeaseWitness()
        entries[requestId] = Entry(epoch: epoch, resource: resource, witness: witness)
        if originals[requestId] == nil {
            originals[requestId] = witness
        }
    }

    mutating func retire(_ requestId: String, matching epoch: UUID? = nil, endingRequest: Bool = false) -> Resource? {
        if endingRequest {
            originals.removeValue(forKey: requestId)
        }
        guard let entry = entries[requestId], epoch == nil || entry.epoch == epoch else { return nil }
        entry.witness.retire()
        entries.removeValue(forKey: requestId)
        return entry.resource
    }
}

/// Captured on the lease owner's queue and checked from native workers.
/// Revocation is permanent, even if UIKit grants the same request another lease.
final class ConversationShortLeaseWitness: @unchecked Sendable {
    private let lock = NSLock()
    private var live = true

    fileprivate init() {}

    func isCurrent() -> Bool {
        lock.withLock { live }
    }

    func publishWhileCurrent(_ publish: () -> Bool) -> Bool {
        lock.withLock { live && publish() }
    }

    fileprivate func retire() {
        lock.withLock { live = false }
    }
}

enum ConversationLeaseOwnership {
    static func retainAfterShortExpiry(hasContinued: Bool, hasVisibleOwner: Bool) -> Bool {
        hasContinued || hasVisibleOwner
    }

    static func rearmForBackground(hasShortLease: Bool, hasContinued: Bool) -> Bool {
        !hasShortLease && !hasContinued
    }
}

func conversationLeaseTerminalEvent(_ module: ConversationExecutionModule, requestId: String, ownerDetached: Bool) -> [String: Any] {
    if ownerDetached {
        return ["kind": "expired", "requestId": requestId, "reason": "lease-check-failed"]
    }
    observeConversationBackgroundFixtureFailure(module)
    return ["kind": "expired", "requestId": requestId]
}

func observeConversationBackgroundFixtureFailure(_ module: ConversationExecutionModule) {
    #if OROT_TESTS && targetEnvironment(simulator)
        if let token = UserDefaults.standard.string(forKey: "OROT_TEST_BACKGROUND_TOKEN") {
            module.signalBackgroundFailure(token)
        }
    #endif
}

#if OROT_TESTS && targetEnvironment(simulator)
    extension ConversationExecutionModule {
        func ownsShortLease(_ requestId: String) -> Bool {
            shortLeaseWitness(requestId) != nil
        }

        /// Signal the test host only after the saved answer and an actual background lease coexist.
        @objc(signalBackgroundCommit:token:resolver:rejecter:)
        func signalBackgroundCommit(_ requestId: String, token: String, resolve: RCTPromiseResolveBlock, reject _: RCTPromiseRejectBlock) {
            guard UserDefaults.standard.string(forKey: "OROT_TEST_SCENARIO") == "conversation-background-retention",
                  UUID(uuidString: token) != nil,
                  UIApplication.shared.applicationState == .background,
                  ownsShortLease(requestId) else { resolve(false); return }
            let name = CFNotificationName("com.orot.tests.conversation-background.\(token)" as CFString)
            CFNotificationCenterPostNotification(CFNotificationCenterGetDarwinNotifyCenter(), name, nil, nil, true)
            resolve(true)
        }
    }
#endif

/// Process-scoped, not bridge-scoped: a JS reload must never look like owner death.
private let conversationProcessInstance = UUID().uuidString

extension ConversationExecutionModule {
    /// Retention borrows only the original grant. A rearmed grant cannot adopt its bytes.
    @MainActor
    func photoReplyShortLeaseWitness(_ replyID: String) -> ConversationShortLeaseWitness? {
        let suffix = replyID.utf8.dropFirst(12)
        guard replyID.hasPrefix("photo-reply:"), suffix.count == 32,
              suffix.allSatisfy({ (48 ... 57).contains($0) || (97 ... 102).contains($0) })
        else { return nil }
        return shortLeaseWitness(replyID, original: true)
    }

    @objc(protectedDataAvailable:rejecter:)
    func protectedDataAvailable(_ resolve: RCTPromiseResolveBlock, reject _: RCTPromiseRejectBlock) {
        resolve(UIApplication.shared.isProtectedDataAvailable)
    }

    @objc(encounterProtectedDataGeneration:rejecter:)
    func encounterProtectedDataGeneration(_ resolve: RCTPromiseResolveBlock, reject _: RCTPromiseRejectBlock) {
        let application = UIApplication.shared
        guard let delegate = application.delegate as? AppDelegate,
              let generation = delegate.currentEncounterProtectionGeneration(in: application)
        else { resolve(NSNull()); return }
        resolve(generation)
    }

    @objc(processIdentity:rejecter:)
    func processIdentity(_ resolve: RCTPromiseResolveBlock, reject _: RCTPromiseRejectBlock) {
        // Recovery assumes the single iOS application process, not an extension or
        // desktop multi-instance host. Unsupported hosts never attest owner death.
        guard Bundle.main.bundleURL.pathExtension == "app",
              !ProcessInfo.processInfo.isMacCatalystApp,
              !ProcessInfo.processInfo.isiOSAppOnMac,
              UIApplication.shared.isProtectedDataAvailable
        else { resolve(NSNull()); return }
        resolve(conversationProcessInstance)
    }
}
