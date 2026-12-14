import Foundation

final class LocalMedGemmaImportTicket: @unchecked Sendable {
    static func issue(_ request: LocalMedGemmaImportTicketRequest, lifetime: TimeInterval) -> LocalMedGemmaImportTicket? {
        LocalMedGemmaImportTickets.issue(request.proof, lifetime: lifetime)
    }

    fileprivate struct Key: Hashable {
        let high: UInt64
        let low: UInt64
    }

    fileprivate let key: Key
    fileprivate init(_ key: Key) {
        self.key = key
    }

    var parts: (UInt64, UInt64) {
        (key.high, key.low)
    }

    deinit { LocalMedGemmaImportTickets.discard(key) }
}

private enum LocalMedGemmaImportTickets {
    private static let lock = NSLock()
    private struct Entry {
        let proof: LocalMedGemmaReceivedInventory.HeldExplicitRead
        let expires: TimeInterval
    }

    private static var pending: [LocalMedGemmaImportTicket.Key: Entry] = [:]

    static func issue(_ proof: LocalMedGemmaReceivedInventory.HeldExplicitRead,
                      lifetime: TimeInterval) -> LocalMedGemmaImportTicket?
    {
        guard lifetime > 0, lifetime <= 15, proof.runtimeScopeIsCurrent else { return nil }
        let raw = UUID().uuid
        let key = withUnsafeBytes(of: raw) {
            LocalMedGemmaImportTicket.Key(
                high: $0.loadUnaligned(as: UInt64.self),
                low: $0.loadUnaligned(fromByteOffset: MemoryLayout<UInt64>.size, as: UInt64.self),
            )
        }
        let ticket: LocalMedGemmaImportTicket? = lock.withLock {
            guard pending.count < 8, pending[key] == nil else { return nil }
            pending[key] = Entry(proof: proof, expires: ProcessInfo.processInfo.systemUptime + lifetime)
            return LocalMedGemmaImportTicket(key)
        }
        if ticket != nil {
            DispatchQueue.global(qos: .utility).asyncAfter(deadline: .now() + lifetime) { discard(key) }
        }
        return ticket
    }

    static func discard(_ key: LocalMedGemmaImportTicket.Key) {
        let discarded = lock.withLock { pending.removeValue(forKey: key) }
        withExtendedLifetime(discarded) {}
    }

    static func claim(_ key: LocalMedGemmaImportTicket.Key) -> UnsafeMutableRawPointer? {
        let entry = lock.withLock { pending.removeValue(forKey: key) }
        guard let entry, ProcessInfo.processInfo.systemUptime < entry.expires,
              entry.proof.runtimeScopeIsCurrent else { return nil }
        return Unmanaged.passRetained(entry.proof).toOpaque()
    }
}

@_cdecl("OrotLocalMedGemmaImportProofClaim")
func orotImportProofClaim(_ high: UInt64, _ low: UInt64) -> UnsafeMutableRawPointer? {
    LocalMedGemmaImportTickets.claim(.init(high: high, low: low))
}
