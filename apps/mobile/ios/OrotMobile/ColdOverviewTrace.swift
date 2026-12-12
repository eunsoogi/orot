import Foundation

/// This launch-only diagnostic accepts closed categories and bounded relative numbers.
/// The log excludes paths, contents, identities and wall-clock timestamps from JavaScript.
enum ColdOverviewTrace {
    static func handle(_ feature: String, lane: String, payload: String) -> Bool {
        guard feature == "cold_overview" else { return false }
        guard UserDefaults.standard.string(forKey: "OROT_COLD_OVERVIEW_TRACE") == "enabled",
              payload.utf8.count <= 200,
              let body = try? JSONDecoder().decode(Receipt.self, from: Data(payload.utf8)),
              body.lane == lane, lanes.contains(lane), stages.contains(body.stage),
              outcomes.contains(body.outcome), (0 ... 4096).contains(body.attempt),
              (0 ... 300_000).contains(body.elapsedMs)
        else { return true }
        writer?.append(body)
        return true
    }

    private struct Receipt: Codable {
        let lane: String
        let stage: String
        let outcome: String
        let attempt: Int
        let elapsedMs: Double
    }

    private static let writer = TraceWriter()

    /// Keep one append-only file per opt-in process in the app's private cache.
    private final class TraceWriter: @unchecked Sendable {
        private let lock = NSLock()
        private let file: FileHandle

        init?() {
            do {
                let manager = FileManager.default
                let cache = try manager.url(for: .cachesDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
                let directory = cache.appendingPathComponent("ColdOverviewTrace", isDirectory: true)
                try manager.createDirectory(at: directory, withIntermediateDirectories: true)
                let url = directory.appendingPathComponent(UUID().uuidString + ".jsonl")
                guard manager.createFile(atPath: url.path, contents: nil) else { return nil }
                file = try FileHandle(forWritingTo: url)
            } catch {
                return nil
            }
        }

        func append(_ receipt: Receipt) {
            lock.lock()
            defer { lock.unlock() }
            // Encode only validated fields, even if the caller sent extra JSON.
            guard var data = try? JSONEncoder().encode(receipt) else { return }
            data.append(10)
            try? file.write(contentsOf: data)
        }
    }

    private static let lanes: Set<String> = [
        "entry", "database", "ordinary", "recentChanges", "deferredSteps", "visitQuestions",
        "nextVisit", "workoutHeart", "savedReports", "healthSummary", "possibility",
    ]
    private static let stages: Set<String> = [
        "owner", "foreground", "key", "protection", "writer", "admission",
        "read", "projection", "publication", "commit", "reveal",
        "pointerCatalogQueue", "pointerCatalogExecute", "pointerSessionQueue", "pointerSessionExecute",
    ]
    private static let outcomes: Set<String> = [
        "started", "completed", "failed", "discarded", "unavailable",
        "ready", "verified-empty", "bypassed",
    ]
}
