import BackgroundTasks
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

    var hasAttachedScene: Bool {
        hasCurrentWindow && scene?.activationState != .unattached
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
        if let task = leases.retire(requestId) {
            UIApplication.shared.endBackgroundTask(task)
        }
    }
}

/// Private generation registry for short native resources; old callback IDs cannot adopt a new grant.
struct ConversationShortLeaseBook<Resource> {
    private struct Entry {
        let epoch: UUID
        let resource: Resource
    }

    private var entries: [String: Entry] = [:]

    func contains(_ requestId: String) -> Bool {
        entries[requestId] != nil
    }

    mutating func register(_ resource: Resource, requestId: String, epoch: UUID) {
        precondition(entries[requestId] == nil)
        entries[requestId] = Entry(epoch: epoch, resource: resource)
    }

    mutating func retire(_ requestId: String, matching epoch: UUID? = nil) -> Resource? {
        guard let entry = entries[requestId], epoch == nil || entry.epoch == epoch else { return nil }
        entries.removeValue(forKey: requestId)
        return entry.resource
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
    #if OROT_TESTS && (targetEnvironment(simulator) || OROT_PHYSICAL_BACKGROUND_ROUTING_TEST)
        if let token = UserDefaults.standard.string(forKey: "OROT_TEST_BACKGROUND_TOKEN") {
            module.signalBackgroundFailure(token)
        }
    #endif
}

#if OROT_TESTS && (targetEnvironment(simulator) || OROT_PHYSICAL_BACKGROUND_ROUTING_TEST)
    /// Physical builds expose only the explicitly selected routing fixture.
    func conversationBackgroundFixtureAllowed(_ settings: UserDefaults) -> Bool {
        #if targetEnvironment(simulator)
            true
        #else
            settings.string(forKey: "OROT_TEST_BACKGROUND_ROUTING") == "1"
        #endif
    }

    /// Routing observes the continued grant even while the short lease remains active.
    func conversationFixtureGrant<Grant>(routing: Bool, owned: Bool, shortLease: Bool, grant: Grant?) -> Grant? {
        guard owned, routing || !shortLease else { return nil }
        return grant
    }

    /// Only fixed scheduler categories are allowed into the opt-in synthetic fixture log.
    func conversationSchedulerFailureCategory(isSchedulerDomain: Bool, code: Int) -> String {
        guard isSchedulerDomain else { return "other" }
        switch code {
        case 1: return "unavailable"
        case 2: return "tooManyPending"
        case 3: return "notPermitted"
        case 4: return "immediateRunIneligible"
        default: return "other"
        }
    }

    func observeConversationSubmissionFailure(_ error: Error) {
        let settings = UserDefaults.standard
        guard ProcessInfo.processInfo.arguments.contains("-OROT_CONVERSATION_EXECUTION_DIAGNOSTICS"),
              settings.string(forKey: "OROT_TEST_SCENARIO") == "conversation-background-retention",
              settings.string(forKey: "OROT_TEST_BACKGROUND_ROUTING") == "1" else { return }
        let failure = error as NSError
        let category = conversationSchedulerFailureCategory(isSchedulerDomain: failure.domain == BGTaskScheduler.errorDomain, code: failure.code)
        NSLog("OROT_CONVERSATION_EXECUTION submissionCategory=%@", category)
    }

    extension ConversationExecutionModule {
        /// Signal the test host only after the saved answer and an actual background lease coexist.
        @objc(signalBackgroundCommit:token:resolver:rejecter:)
        func signalBackgroundCommit(_ requestId: String, token: String, resolve: RCTPromiseResolveBlock, reject _: RCTPromiseRejectBlock) {
            let settings = UserDefaults.standard
            guard conversationBackgroundFixtureAllowed(settings), settings.string(forKey: "OROT_TEST_SCENARIO") == "conversation-background-retention",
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
    /// Unlike isActive, this is a real granted continued task, never a
    /// foreground visibility heuristic or a short-only UIKit reservation.
    @objc(isContinuedWorkCurrent:resolver:rejecter:)
    func isContinuedWorkCurrent(_ requestId: String, resolve: RCTPromiseResolveBlock, reject _: RCTPromiseRejectBlock) {
        resolve(ownsContinuedWork(requestId))
    }

    #if OROT_TESTS && (targetEnvironment(simulator) || OROT_PHYSICAL_BACKGROUND_ROUTING_TEST)
        func ownsShortLease(_ requestId: String) -> Bool {
            nativeOwnership.hasShortLease(requestId)
        }

    #endif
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
