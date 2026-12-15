import Foundation

/// A bounded native viewer lifetime bound to the exact Records route.
@objc(MedicalDocumentViewerLifetime)
final class MedicalDocumentViewerLifetime: NSObject {
    private final class Grant: Sendable {
        let id: String
        let hash: String
        init(_ id: String, _ hash: String) {
            self.id = id
            self.hash = hash
        }
    }

    private final class Registry: @unchecked Sendable {
        private let lock = NSLock()
        private var entries: [UInt64: Grant] = [:]
        private var mostRecentPaint: (Grant, UUID)?

        func begin(_ key: UInt64, _ grant: Grant) -> Bool {
            lock.withLock {
                guard entries[key] == nil, entries.count < 8 else { return false }
                entries[key] = grant
                return true
            }
        }

        func end(_ key: UInt64) -> Grant? {
            lock.withLock {
                guard let removed = entries.removeValue(forKey: key) else { return nil }
                if mostRecentPaint?.0 === removed {
                    mostRecentPaint = nil
                }
                return removed
            }
        }

        func publish(_ key: UInt64, grant: Grant, paint: UUID) -> Bool {
            lock.withLock {
                guard entries[key] === grant else { return false }
                mostRecentPaint = (grant, paint)
                return true
            }
        }

        func claim(_ key: UInt64) -> Grant? {
            lock.withLock { entries[key] }
        }
    }

    private static let registered = Registry()
    @MainActor private static var currentGrant: Grant?
    @MainActor private static var activeViewer: MedicalDocumentRetainedViewer?

    /// These bridge calls synchronously change only a small locked registry.
    /// They never block on the main actor or access UIKit on the calling thread.
    @objc(begin:sourceID:hash:) static func begin(_ revision: String, sourceID: String, hash: String) -> NSNumber {
        guard let key = UInt64(revision), key > 0, String(key) == revision else { return NSNumber(value: false) }
        return NSNumber(value: registered.begin(key, Grant(sourceID, hash)))
    }

    @objc(end:) static func end(_ revision: String) -> NSNumber {
        guard let key = UInt64(revision), let retired = registered.end(key) else { return NSNumber(value: false) }
        DispatchQueue.main.async {
            if currentGrant === retired {
                activeViewer?.retire()
            }
        }
        return NSNumber(value: true)
    }

    @MainActor static func attach(
        _ viewer: MedicalDocumentRetainedViewer, owner: UInt64, sourceID: String, hash: String,
    ) -> Bool {
        guard let grant = registered.claim(owner), grant.id == sourceID, grant.hash == hash,
              activeViewer == nil
        else { return false }
        currentGrant = grant
        activeViewer = viewer
        return true
    }

    @MainActor static func current(_ viewer: MedicalDocumentRetainedViewer, owner: UInt64) -> Bool {
        guard let currentGrant, activeViewer === viewer else { return false }
        return registered.claim(owner) === currentGrant
    }

    /// This exact paint and a synchronous route revocation share one lock.
    /// No UIKit call, parse, pixels or execution closure enters the transaction.
    @MainActor static func publish(
        _ viewer: MedicalDocumentRetainedViewer, owner: UInt64, paint: UUID,
    ) -> Bool {
        guard let currentGrant, activeViewer === viewer else { return false }
        return registered.publish(owner, grant: currentGrant, paint: paint)
    }

    @MainActor static func workerWitness(
        _ viewer: MedicalDocumentRetainedViewer, owner: UInt64,
    ) -> @Sendable () -> Bool {
        guard let currentGrant, activeViewer === viewer else { return { false } }
        return { registered.claim(owner) === currentGrant }
    }

    @MainActor static func detach(_ viewer: MedicalDocumentRetainedViewer) {
        guard activeViewer === viewer else { return }
        currentGrant = nil
        activeViewer = nil
    }
}
