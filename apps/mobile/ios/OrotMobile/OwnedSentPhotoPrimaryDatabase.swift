import Foundation

/// The Objective-C adapter is immutable. Its injected canonical owner
/// serializes all SQL against connection retirement and writes.
final class OwnedSentPhotoPrimaryDatabase: @unchecked Sendable {
    typealias Intent = OwnedSentPhotoGroupWriter.Intent
    private let database: OrotOwnedSentPhotoGroupDatabase

    init(connection: OrotOwnedSentPhotoConnection) {
        database = .init(connection: connection)
    }

    func installSchema(current: @escaping @Sendable () -> Bool) -> Bool {
        database.installSchema(current: current)
    }

    func makeConnection(enrollment: String) -> OwnedSentPhotoCanonicalComposition.Connection {
        .init(mutate: { [self] mutation, intent, now, current in
            guard intent.valid, current() else { return false }
            let action: OrotOwnedSentPhotoMutation = switch mutation {
            case .reserve: .reserve
            case .claim: .claim
            case .adopt: .adopt
            }
            // The Objective-C bridge borrows the gate only for this synchronous write.
            return withoutActuallyEscaping(current) { gate in
                database.mutate(action, receipt: Self.receipt(intent, enrollment: enrollment), now: now, current: gate)
            }
        }, ownsStaging: { [self] intent in
            database.ownsStaging(Self.receipt(intent, enrollment: enrollment))
        }, openFiles: {
            try .localWorker()
        }, nowMillis: {
            Int64(Date().timeIntervalSince1970 * 1000)
        })
    }

    func committed(reply: String, enrollment: String) -> Intent? {
        guard let row = database.readCommitted(reply: reply, enrollment: enrollment),
              row.reply == reply, row.enrollment == enrollment,
              let writer = UUID(uuidString: row.writer) else { return nil }
        let files = row.files.compactMap { UUID(uuidString: $0) }
        guard files.count == row.files.count else { return nil }
        let intent = Intent(reply: row.reply, sessionID: row.session, sessionVersion: row.version,
                            generation: row.generation, writerEpoch: writer, expiresAtMs: row.expires, files: files)
        return intent.valid ? intent : nil
    }

    /// Cleanup needs its own protected lifecycle witness and no media consent.
    /// A failed or interrupted unlink leaves the receipt available for retry.
    func cleanupNext(
        now: Int64, revokedEnrollment: String?, current: @escaping @Sendable () -> Bool,
    ) -> Bool {
        guard !Thread.isMainThread, current() else { return false }
        _ = database.retirePending(now: now, revokedEnrollment: revokedEnrollment, current: current)
        guard current(), let address = database.nextCleanupFile(), let file = UUID(uuidString: address),
              let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
        else { return false }
        let compartment = OwnedSentPhotoFiles(container: support, protection: .device)
        do {
            try compartment.cleanup(file: file) { [self] _ in
                current() && database.confirmsCleanup(file: address)
            }
            return current() && database.finishCleanup(file: address, current: current)
        } catch {
            return false
        }
    }

    private static func receipt(_ intent: Intent, enrollment: String) -> OrotOwnedSentPhotoGroupReceipt {
        .init(reply: intent.reply, session: intent.sessionID, enrollment: enrollment,
              writer: intent.writerEpoch.uuidString.lowercased(), version: intent.sessionVersion,
              generation: intent.generation, expires: intent.expiresAtMs,
              files: intent.files.map { $0.uuidString.lowercased() })
    }
}
