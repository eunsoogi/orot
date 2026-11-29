import Foundation

/// One exact ordered receipt borrowed from an independently mounted native
/// owner. The current draft deliberately has no default factory for that owner.
@MainActor
enum OwnedSentPhotoColdRead {
    typealias Intent = OwnedSentPhotoGroupWriter.Intent
    typealias Selection = ConversationPhotoSettingsEnrollmentIssuer.Selection

    struct Owner {
        let current: @MainActor () -> Bool
        /// Sticky through native lock, SQL row retirement/deletion, route,
        /// connection/generation, selected pair and enrollment loss.
        let workerCurrent: @Sendable () -> Bool
        /// Canonical protected primary reproof of an existing committed group.
        /// No reply marker, JS SQL handle, or upcoming write may supply this.
        let confirmCommitted: @MainActor (Intent) async -> Bool
    }

    private final class Demand: @unchecked Sendable {
        private let lock = NSLock()
        private var live = true
        func current() -> Bool {
            lock.withLock { live }
        }

        func retire() {
            lock.withLock { live = false }
        }
    }

    private static let worker = DispatchQueue(label: "orot.sent-photo-cold-read", qos: .utility)
    private static var occupied = false

    /// One synchronous publication keeps the final row decision adjacent to
    /// paint. The mounted consumer still owns retirement of already visible media.
    static func present(
        _ intent: Intent, owner: Owner,
        device: ConversationPhotoDeviceSeal, enrollment: ConversationPhotoDeviceSeal.Binding,
        selected: Selection,
        openFiles: @escaping @Sendable () throws -> OwnedSentPhotoGroupWriter = { try .localWorker() },
        publish: @MainActor ([Data]) -> Void,
    ) async -> Bool {
        func current() -> Bool {
            !Task.isCancelled && owner.workerCurrent() && owner.current()
        }
        guard !occupied, intent.valid, current() else { return false }
        occupied = true
        defer { occupied = false }
        guard await owner.confirmCommitted(intent), current() else { return false }
        let demand = Demand()
        defer { demand.retire() }
        let workerCurrent = owner.workerCurrent
        let snapshot: OwnedSentPhotoGroupWriter.ColdSnapshot? = await withTaskCancellationHandler {
            await withCheckedContinuation { continuation in
                worker.async {
                    guard demand.current(), workerCurrent() else { continuation.resume(returning: nil); return }
                    let snapshot = try? openFiles().readColdSnapshot(intent) { demand.current() && workerCurrent() }
                    continuation.resume(returning: snapshot)
                }
            }
        } onCancel: {
            demand.retire()
        }
        guard let snapshot, snapshot.intent == intent, current(),
              await owner.confirmCommitted(intent), current()
        else { return false }
        // Authenticate only inside the existing noninteractive native key
        // scope. Main performs bounded CPU only, never file IO or raw key export.
        guard let images = device.withAuthentication(enrollment, selected: selected, currentPair: current, use: { auth in
            try? snapshot.authenticate(auth, current: current)
        }) ?? nil, current(), await owner.confirmCommitted(intent), current()
        else { return false }
        publish(images)
        return true
    }
}
