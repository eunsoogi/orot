import Foundation

/// Ephemeral ownership for an attached Conversation screen. JavaScript can
/// read or retire an epoch, but cannot claim the epoch for a native view.
final class ConversationPhotoRouteOwner: @unchecked Sendable {
    struct Witness: Equatable, Sendable {
        fileprivate let identity = UUID()
    }

    static let shared = ConversationPhotoRouteOwner()
    private let lock = NSLock()
    private var generation = UUID()
    private var claimed = false
    private var witness: Witness?
    private var liveView: (@MainActor () -> Bool)?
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
