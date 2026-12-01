import Foundation
import OpenAIProvider

/// Exact pre-signed records only. The device key and the general authenticator
/// stay in their existing synchronous MainActor scope.
final class OwnedSentPhotoWorkerLease: @unchecked Sendable {
    private enum Phase { case ready, writing, retired }
    static let maximumLifetime: UInt64 = 5_000_000_000
    private let lock = NSLock()
    private var phase: Phase = .ready
    let intent: OwnedSentPhotoGroupWriter.Intent
    private let records: [OwnedSentPhotoEnvelope.WorkerTag]
    private let deadline: UInt64
    private let ticks: @Sendable () -> UInt64
    private let nativeCurrent: @Sendable () -> Bool

    fileprivate init(
        intent: OwnedSentPhotoGroupWriter.Intent, records: [OwnedSentPhotoEnvelope.WorkerTag],
        deadline: UInt64, ticks: @escaping @Sendable () -> UInt64,
        nativeCurrent: @escaping @Sendable () -> Bool,
    ) {
        self.intent = intent
        self.records = records
        self.deadline = deadline
        self.ticks = ticks
        self.nativeCurrent = nativeCurrent
    }

    /// Native lock/route/selection retirement and cancellation must retire this
    /// lease synchronously. No later unlock or equivalent-looking scope revives it.
    func retire() {
        lock.withLock { phase = .retired }
    }

    private func current(in expected: Phase) -> Bool {
        guard lock.withLock({ phase == expected }) else { return false }
        if ticks() >= deadline || !nativeCurrent() || ticks() >= deadline {
            retire()
            return false
        }
        return lock.withLock { phase == expected }
    }

    /// A successful SQL lookup cannot renew an expired or retired writer.
    func confirmsClaim(_ exact: OwnedSentPhotoGroupWriter.Intent, read: () -> Bool) -> Bool {
        exact == intent && current(in: .writing) && read() && current(in: .writing)
    }

    func use<Result>(
        exact: OwnedSentPhotoGroupWriter.Intent, work: (OwnedSentPhotoEnvelope.Seal) throws -> Result,
    ) throws -> Result {
        guard exact == intent, current(in: .ready), lock.withLock({
            guard phase == .ready else { return false }
            phase = .writing
            return true
        }) else { throw OwnedSentPhotoFiles.Failure.denied }
        defer { retire() }
        let writing = { self.current(in: .writing) }
        guard writing() else { throw OwnedSentPhotoFiles.Failure.denied }
        let output = try work(.workerFixed(records, current: writing))
        guard writing() else { throw OwnedSentPhotoFiles.Failure.denied }
        return output
    }

    @MainActor
    static func prepare(
        intent: OwnedSentPhotoGroupWriter.Intent, identity: OwnedPhotoAcceptedSourceBinding.ByteIdentity,
        jpegs: [Data], authentication: ConversationPhotoDeviceSeal.Authentication,
        deadline: UInt64, ticks: @escaping @Sendable () -> UInt64,
        nativeCurrent: @escaping @Sendable () -> Bool,
    ) -> OwnedSentPhotoWorkerLease? {
        let start = ticks()
        func current() -> Bool {
            ticks() < deadline && nativeCurrent() && ticks() < deadline
        }
        guard deadline > start, deadline - start <= maximumLifetime, current(),
              intent.valid, identity.reply == intent.reply,
              OwnedSentPhotoGroupWriter.validJPEGs(jpegs, count: intent.files.count),
              identity.matchesBorrowedBytes(jpegs)
        else { return nil }
        let seal = OwnedSentPhotoEnvelope.Seal(authentication).scoped(to: OwnedSentPhotoGroupWriter.manifest(intent))
        var records: [OwnedSentPhotoEnvelope.WorkerTag] = []
        for (file, jpeg) in zip(intent.files, jpegs) {
            guard current(),
                  let tag = OwnedSentPhotoEnvelope.prepareWorkerTag(jpeg: jpeg, reply: intent.reply, file: file, seal: seal),
                  current()
            else { return nil }
            records.append(tag)
        }
        return Self(intent: intent, records: records, deadline: deadline, ticks: ticks, nativeCurrent: nativeCurrent)
    }
}
