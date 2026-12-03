import Foundation

/// Shared by the exact native destination and the existing bounded EventKit worker.
/// No record data or EventKit identifiers are retained here.
final class ScheduleTimelineReadAuthority: @unchecked Sendable {
    struct Read {
        fileprivate let owner: String
        fileprivate let generation: UUID
        fileprivate let activation: UUID
        let startDay: Int
        let endDay: Int
    }

    private struct Owner {
        var active = true
        var activation = UUID()
        var receipts: [(String, Read)] = []
    }

    static let shared = ScheduleTimelineReadAuthority()
    private let lock = NSLock()
    private var generation = UUID()
    private var owners: [String: Owner] = [:]

    /// The same invalidation that retires a range can reject a parked upcoming snapshot.
    var currentGeneration: String {
        lock.withLock { generation.uuidString }
    }

    func issueOwner() -> String? {
        lock.withLock {
            guard owners.count < 16 else { return nil }
            let owner = UUID().uuidString
            owners[owner] = Owner()
            return owner
        }
    }

    func retire(_ owner: String) {
        lock.withLock { _ = owners.removeValue(forKey: owner) }
    }

    /// Presentation can survive ordinary inactivity, but a read begun before
    /// suspension may not finish either while parked or after resumption.
    func park(_ owner: String) {
        lock.withLock {
            guard var issued = owners[owner], issued.active else { return }
            issued.active = false
            issued.activation = UUID()
            owners[owner] = issued
        }
    }

    func resume(_ owner: String) -> Bool {
        lock.withLock {
            guard var issued = owners[owner] else { return false }
            issued.active = true
            owners[owner] = issued
            return true
        }
    }

    /// Rotate first, before any asynchronous delivery to an attached UIKit host.
    func invalidate() {
        lock.withLock {
            generation = UUID()
            owners.removeAll()
        }
    }

    func begin(owner: String, startDay: Int, endDay: Int) -> Read? {
        lock.withLock {
            guard let issued = owners[owner], issued.active, startDay >= 0, endDay > startDay, endDay - startDay <= 32 else { return nil }
            return Read(owner: owner, generation: generation, activation: issued.activation, startDay: startDay, endDay: endDay)
        }
    }

    func finish(_ read: Read) -> String? {
        lock.withLock {
            guard read.generation == generation, var owner = owners[read.owner], owner.active,
                  read.activation == owner.activation else { return nil }
            let id = UUID().uuidString
            owner.receipts.append((id, read))
            if owner.receipts.count > 16 {
                owner.receipts.removeFirst()
            }
            owners[read.owner] = owner
            return id
        }
    }

    /// Readback for an already queued tap, never an EventKit query or source grant.
    func receiptsCurrent(owner: String, receipts: [String]) -> Bool {
        admits(owner: owner, receipts: receipts, days: [])
    }

    func admits(owner: String, receipts: [String], days: [Int]) -> Bool {
        lock.withLock {
            guard let issued = owners[owner], issued.active, (1 ... 4).contains(receipts.count), Set(receipts).count == receipts.count else { return false }
            let matched = receipts.compactMap { id in issued.receipts.first { $0.0 == id }?.1 }
            guard matched.count == receipts.count else { return false }
            return days.allSatisfy { day in matched.contains { $0.startDay <= day && day < $0.endDay } }
        }
    }
}
