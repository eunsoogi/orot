import Foundation

/// Binds the picker and cold reader to the same scoped native database lease.
/// The app bootstrap must provide a mounted session and the independently
/// activated local enrollment. Neither is inferred from JavaScript.
@MainActor
enum OwnedSentPhotoCanonicalComposition {
    typealias Owner = OwnedSentPhotoCanonicalOwner
    typealias Intent = Owner.Intent

    enum Mutation: Sendable {
        case reserveClaimed, adopt
    }

    struct Connection: Sendable {
        /// Each mutation repeats the exact current reply, session, enrollment
        /// and complete ordered-intent checks inside the canonical transaction.
        let mutate: @Sendable (Mutation, Intent, Int64, @Sendable () -> Bool) -> Bool
        let ownsClaimed: @Sendable (Intent) -> Bool
        let openFiles: @Sendable () throws -> OwnedSentPhotoGroupWriter
        let nowMillis: @Sendable () -> Int64
    }

    @MainActor struct Session {
        let id: String
        let version: Int64
        let generation: Int64
        let account: String
        let enrollment: Owner.Enrollment
        let connection: Connection
        /// Covers the exact route, native enrollment and connection lifecycle.
        /// Loss is sticky and observable on the file worker and main actor.
        let current: @Sendable () -> Bool
        let observeWorkerLoss: (@escaping @Sendable () -> Void) -> () -> Void
        let observeDisplayLoss: (@escaping @MainActor () -> Void) -> () -> Void
        let admitsDisplay: @Sendable (String) -> Bool
        let committedGroup: @MainActor (String) async -> Intent?

        func isReady() -> Bool {
            !id.isEmpty && version >= 0 && generation >= 0 && current() && enrollment.current()
        }
    }

    static func make(
        capture: @escaping @MainActor () -> Session?,
        display: @escaping @MainActor (UUID) async -> Session?,
    ) -> Owner {
        .init(openDisplay: { route in
            guard let session = await display(route), session.isReady() else { return nil }
            return Owner.Display(
                sessionID: session.id, sessionVersion: session.version, generation: session.generation,
                enrollment: session.enrollment, workerCurrent: session.current, admits: session.admitsDisplay,
                committed: session.committedGroup, observeLoss: session.observeDisplayLoss,
            )
        }, openCapture: {
            guard let session = capture(), session.isReady() else { return nil }
            let connection = session.connection
            let ownerCurrent = session.current
            return Owner.Capture(
                account: session.account, enrollment: session.enrollment, workerCurrent: ownerCurrent,
                observeLoss: session.observeWorkerLoss,
                reserve: { identity, count, stillBorrowed in
                    guard session.isReady(), (1 ... 3).contains(count) else { return nil }
                    let now = connection.nowMillis()
                    // Wall time identifies durable abandoned staging. The
                    // existing worker lease separately enforces monotonic time.
                    guard now >= 0, now <= Int64.max - 30000 else { return nil }
                    let intent = Intent(
                        reply: identity.reply, sessionID: session.id, sessionVersion: session.version,
                        generation: session.generation, writerEpoch: UUID(), expiresAtMs: now + 30000,
                        files: (0 ..< count).map { _ in UUID() },
                    )
                    // Allocate and claim the entire ordered group in the existing pre-tag transaction.
                    let current: @Sendable () -> Bool = { stillBorrowed() && ownerCurrent() }
                    guard intent.valid, connection.mutate(.reserveClaimed, intent, now, current),
                          stillBorrowed(), session.isReady() else { return nil }
                    return Owner.ReservedWrite(intent: intent, enrollment: session.enrollment, ports: .init(
                        current: ownerCurrent, nowMillis: connection.nowMillis, openFiles: connection.openFiles,
                        ownsReservation: { exact in
                            exact == intent && ownerCurrent() && connection.ownsClaimed(exact)
                        },
                        adopt: { sealed, stillBorrowed in
                            guard sealed.intent == intent, ownerCurrent(), stillBorrowed() else { return false }
                            return connection.mutate(.adopt, intent, connection.nowMillis()) {
                                ownerCurrent() && stillBorrowed()
                            }
                        },
                    ))
                },
            )
        })
    }
}
