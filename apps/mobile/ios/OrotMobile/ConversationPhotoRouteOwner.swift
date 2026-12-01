import Foundation

/// Ephemeral ownership for an attached Conversation screen. JavaScript can
/// read or retire an epoch, but cannot claim the epoch for a native view.
final class ConversationPhotoRouteOwner: @unchecked Sendable {
    struct Witness: Equatable, Sendable {
        fileprivate let identity = UUID()
    }

    struct SessionHint: Equatable, Sendable {
        let id: String
        let version: Int64
    }

    struct MountedSession: Sendable {
        let hint: SessionHint
        fileprivate let epoch = UUID()
    }

    static let shared = ConversationPhotoRouteOwner()
    private let lock = NSRecursiveLock()
    private var generation = UUID()
    private var claimed = false
    private var witness: Witness?
    private var liveView: (@MainActor () -> Bool)?
    private var mountedSession: MountedSession?
    private var sessionLoss: [UUID: @Sendable () -> Void] = [:]
    #if OROT_TESTS
        private var observedOwner = 0
    #endif

    private func isolated<T>(_ body: () -> T) -> T {
        lock.lock()
        defer { lock.unlock() }
        return body()
    }

    func captureLogicalGeneration() -> UUID {
        isolated { generation }
    }

    /// Serialize the exact logical retirement even while React still paints
    /// the old Conversation root or has a pending native layout event.
    func retireLogicalRoute() {
        isolated {
            #if OROT_TESTS
                let retired = witness == nil ? nil : observedOwner
            #endif
            generation = UUID()
            claimed = false
            witness = nil
            liveView = nil
            retireMountedSession()
            #if OROT_TESTS
                if let retired {
                    TestLifecycleObservation.record("photo-route-native-retired", fields: [
                        "ownerOrdinal": retired, "current": false,
                    ])
                }
            #endif
        }
    }

    /// Only the UIKit mount calls this after checking its attached, visible
    /// app window and protection. A detached view cannot re-use the epoch.
    func claimAttachedView(
        generation expected: UUID,
        liveView: @escaping @MainActor () -> Bool,
    ) -> Witness? {
        isolated {
            guard generation == expected, !claimed else { return nil }
            claimed = true
            let native = Witness()
            witness = native
            self.liveView = liveView
            #if OROT_TESTS
                observedOwner += 1
            #endif
            return native
        }
    }

    func detach(_ expected: Witness) {
        isolated {
            guard witness == expected else { return }
            witness = nil
            liveView = nil
            retireMountedSession()
        }
    }

    /// Only the attached native view may nominate the app's current durable
    /// lease. Admission still needs canonical row/version/generation proof.
    func updateAttachedSession(_ hint: SessionHint?, attachment: Witness) {
        isolated {
            guard witness == attachment, mountedSession?.hint != hint else { return }
            retireMountedSession()
            mountedSession = hint.map { MountedSession(hint: $0) }
        }
    }

    @MainActor
    func captureMountedSession(for route: UUID) -> MountedSession? {
        guard let attached = captureCurrentAttachment(for: route) else { return nil }
        let session = isolated { generation == route ? mountedSession : nil }
        guard let session, attached(), isCurrent(session) else { return nil }
        return session
    }

    /// Token identity, rather than value equality, makes same-row replacement sticky.
    func isCurrent(_ session: MountedSession) -> Bool {
        isolated { mountedSession?.epoch == session.epoch }
    }

    /// The canonical finalizer repeats its captured mount predicate under
    /// this same lock. Logical retirement cannot pass between that check and commit.
    func whileRouteStable(finalize: () -> Bool) -> Bool {
        isolated(finalize)
    }

    func observeLoss(of session: MountedSession, notify: @escaping @Sendable () -> Void) -> () -> Void {
        let observer = UUID()
        let added = isolated {
            guard mountedSession?.epoch == session.epoch else { return false }
            sessionLoss[observer] = notify
            return true
        }
        if !added {
            DispatchQueue.main.async(execute: notify)
        }
        return { [weak self] in
            self?.isolated { _ = self?.sessionLoss.removeValue(forKey: observer) }
        }
    }

    private func retireMountedSession() {
        mountedSession = nil
        let pending = sessionLoss
        sessionLoss.removeAll()
        // Retirement is immediate under the lock. Observers can call back into
        // the route owner, so deliver after releasing the synchronous bridge.
        for handler in pending.values {
            DispatchQueue.main.async(execute: handler)
        }
    }

    /// Receipt consumers keep the exact weak UIKit probe captured at admission.
    /// A later mount cannot substitute for it, and an observed loss stays lost.
    @MainActor
    func captureCurrentAttachment(for logicalGeneration: UUID? = nil) -> (@MainActor () -> Bool)? {
        let attachment = isolated {
            logicalGeneration == nil || logicalGeneration == generation ? (witness, liveView) : (nil, nil)
        }
        guard let expected = attachment.0, let liveView = attachment.1 else { return nil }
        let current: @MainActor () -> Bool = { [weak self] in
            guard let self, isCurrent(expected) else { return false }
            // UIKit may synchronously trigger retirement; never call it under the ownership lock.
            guard liveView() else { detach(expected); return false }
            return isCurrent(expected)
        }
        return current() ? current : nil
    }

    func isCurrent(_ expected: Witness) -> Bool {
        isolated { witness == expected }
    }

    #if OROT_TESTS
        /// Only the already-validated UIKit mount calls this function. Keeping
        /// the observation under the existing lock preserves retire order.
        func observeProvenNativeMount(_ expected: Witness) {
            isolated {
                guard witness == expected else { return }
                TestLifecycleObservation.record("photo-route-native-mounted", fields: [
                    "ownerOrdinal": observedOwner, "current": true,
                ])
            }
        }
    #endif
}
