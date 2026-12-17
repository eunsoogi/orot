import Foundation

/// Used under the cache's lock. File mutations may retire a source while ImageIO
/// is reading. Unrelated mutations may invalidate a read once, never its scope.
struct MealPhotoCardReadAuthority {
    enum Check: Equatable { case current, retry, retired }

    enum Change {
        case touch(Set<String>)
        case retain(Set<String>)

        func affects(_ id: String) -> Bool {
            switch self {
            case let .touch(ids): ids.contains(id)
            case let .retain(ids): !ids.contains(id)
            }
        }
    }

    private struct Read {
        let id: String
        var revision: UInt64
        var retried = false
    }

    private var revision: UInt64 = 0
    private var reads: [UUID: Read] = [:]
    private var mutations: [UUID: Change] = [:]

    func admits(_ id: String) -> Bool {
        !mutations.values.contains { $0.affects(id) }
    }

    mutating func start(_ id: String) -> UUID {
        let ticket = UUID()
        reads[ticket] = Read(id: id, revision: revision)
        return ticket
    }

    mutating func begin(_ change: Change) -> UUID {
        revision &+= 1
        reads = reads.filter { !change.affects($0.value.id) }
        let token = UUID()
        mutations[token] = change
        return token
    }

    mutating func end(_ token: UUID) {
        mutations.removeValue(forKey: token)
    }

    mutating func finish(_ ticket: UUID) {
        reads.removeValue(forKey: ticket)
    }

    mutating func retireAll() {
        reads.removeAll()
    }

    mutating func prepare(_ ticket: UUID) -> Bool {
        guard var read = reads[ticket] else { return false }
        read.revision = revision
        reads[ticket] = read
        return true
    }

    mutating func check(_ ticket: UUID) -> Check {
        guard var read = reads[ticket] else { return .retired }
        if read.revision == revision {
            return .current
        }
        guard !read.retried else {
            finish(ticket)
            return .retired
        }
        read.retried = true
        read.revision = revision
        reads[ticket] = read
        return .retry
    }
}

/// The cost of retained decoded pixels, excluding the views that still display their
/// own image. Visible views retain an independent strong reference on eviction.
private let mealPhotoRetainedDecodedBytes = 32 * 1024 * 1024

struct MealPhotoDecodedLRU<Value> {
    private let limit: Int
    private var entries: [(key: String, value: Value, bytes: Int, sourceID: String?)] = []
    private(set) var retainedBytes = 0
    init(limit: Int = mealPhotoRetainedDecodedBytes) {
        self.limit = max(0, limit)
    }

    mutating func value(for key: String) -> Value? {
        guard let index = entries.firstIndex(where: { $0.key == key }) else { return nil }
        let found = entries.remove(at: index)
        entries.append(found)
        return found.value
    }

    mutating func put(_ value: Value, key: String, bytes: Int, sourceID: String? = nil) {
        if let index = entries.firstIndex(where: { $0.key == key }) {
            retainedBytes -= entries.remove(at: index).bytes
        }
        guard bytes > 0, bytes <= limit else { return }
        while retainedBytes > limit - bytes, !entries.isEmpty {
            retainedBytes -= entries.removeFirst().bytes
        }
        entries.append((key, value, bytes, sourceID))
        retainedBytes += bytes
    }

    mutating func removeSources(affected: (String) -> Bool) {
        let removed = entries.filter { entry in entry.sourceID.map(affected) ?? false }
        let keys = Set(removed.map(\.key))
        entries.removeAll { keys.contains($0.key) }
        retainedBytes -= removed.reduce(0) { $0 + $1.bytes }
    }

    mutating func clear() {
        entries.removeAll()
        retainedBytes = 0
    }
}
