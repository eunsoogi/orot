import Foundation
import OpenAIProvider

/// Optional glue for one already committed, independently enrolled native
/// reservation. Never construct these ports from a React flag or JS SQL handle.
enum OwnedSentPhotoGroupComposition {
    typealias Intent = OwnedSentPhotoGroupWriter.Intent

    struct WorkerPorts: Sendable {
        let current: @Sendable () -> Bool
        let nowMillis: @Sendable () -> Int64
        let openFiles: @Sendable () throws -> OwnedSentPhotoGroupWriter
        /// This port verifies the ordered SQL claim. The lease owns the surrounding native proofs.
        let ownsClaim: @Sendable (Intent) -> Bool
        /// The authentic native primary owns the transaction and repeats current
        /// and exact protected-row proof through final commit. False never unlinks.
        let adopt: @Sendable (OwnedSentPhotoGroupWriter.SealedGroup, @Sendable () -> Bool) -> Bool
    }

    /// Only CPU and scoped HMAC on the main actor. The returned closure captures
    /// fixed tags, not borrowed pointers, images, an authenticator or a device key.
    @MainActor
    static func prepare(
        intent: Intent, identity: OwnedPhotoAcceptedSourceBinding.ByteIdentity,
        borrowed: [UnsafeRawBufferPointer], stillBorrowed: @escaping @Sendable () -> Bool,
        device: ConversationPhotoDeviceSeal, enrollment: ConversationPhotoDeviceSeal.Binding,
        selected: ConversationPhotoSettingsEnrollmentIssuer.Selection,
        currentPair: () -> Bool, ports: WorkerPorts,
    ) -> DecodedPhotoCustody.Writer? {
        let nativeCurrent: @Sendable () -> Bool = { stillBorrowed() && ports.current() }
        guard nativeCurrent(), currentPair() else { return nil }
        let now: @Sendable () -> UInt64 = { DispatchTime.now().uptimeNanoseconds }
        let deadline = now() + OwnedSentPhotoWorkerLease.maximumLifetime
        let prepared = device.withAuthentication(enrollment, selected: selected, currentPair: currentPair) { authenticator in
            OwnedSentPhotoWorkerLease.prepare(
                intent: intent, identity: identity, jpegs: borrowed.map { Data($0) },
                authentication: authenticator, deadline: deadline, ticks: now, nativeCurrent: nativeCurrent,
            )
        } ?? nil
        guard let prepared, nativeCurrent() else { return nil }
        return { exact, buffers, live in
            guard !Thread.isMainThread else { prepared.retire(); return }
            let current: @Sendable () -> Bool = {
                live() && now() < deadline && nativeCurrent() && now() < deadline
            }
            // Constructing the file owner opens no files. Copy borrowed pixels only inside the live lease.
            guard let files = try? ports.openFiles(), let sealed = try? files.stageOnWorker(
                intent, sent: exact, borrowed: buffers, prepared: prepared,
                now: ports.nowMillis,
                ownsClaim: ports.ownsClaim,
            ), current()
            else { return }
            _ = ports.adopt(sealed, current)
        }
    }
}
