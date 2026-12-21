import XCTest

/// Compares press-to-content time on the real router with and without an overlapping synthetic workout write.
/// Times come from the app's test-only native observer; XCUITest supplies the gestures and never the clock.
final class ForegroundResponsivenessUITests: OrotFailFastTestCase {
    private struct Receipt: Codable {
        let sequence: Int
        let kind, from, to, outcome, continuity, writer: String
        let releaseMs, presentedMs, usableMs, frameGapMs, probeMs: Double?
        let writerStartMs, writerEndMs, overlapMs: Double?
    }

    private struct Sample: Codable {
        let launch, round: Int
        let writes: Bool
        let expected: String
        let receipt: Receipt
    }

    private enum JourneyFailure: Error { case missingReceipt(String), unexpected(String), startup(String), outOfTime(String) }

    /// One pass per launch fits the hosted job's 20-minute limit, which also covers Simulator boot and preparation.
    /// The mirrored launches stay whole, so repeating the run adds balanced samples instead of a one-sided tail.
    private static let rounds = 1
    /// Stop early enough to attach what was measured; a cancelled job keeps no finished result bundle.
    private static let budget: TimeInterval = 12 * 60
    @MainActor private var deadline = Date.distantFuture
    @MainActor private var samples: [Sample] = []
    @MainActor private var lastSequence = 0

    @MainActor
    func testRoutesReachSavedContentWithAndWithoutSyntheticWrites() throws {
        let app = XCUIApplication()
        deadline = Date(timeIntervalSinceNow: Self.budget)
        defer { UITestConditions.terminateStandaloneApp(app) }
        do {
            // The mirrored order keeps a warm-up trend from favouring either condition.
            for (launch, writes) in [false, true, true, false].enumerated() {
                try start(app, launch: launch, writes: writes)
                for round in 0 ..< Self.rounds {
                    // One background return per screen and condition is enough for continuity.
                    let returns = launch < 2 && round == Self.rounds - 1
                    try journey(app, launch: launch, round: round, writes: writes, returns: returns)
                }
                app.terminate()
            }
        } catch {
            // Keep every completed measurement when a later step stops the journey.
            try attachSamples()
            throw error
        }
        try attachSamples()
        for sample in samples {
            let receipt = sample.receipt
            XCTAssertNotEqual(receipt.continuity, "blank", "\(receipt)")
            if receipt.kind == "resume" {
                XCTAssertTrue(["retained", "replaced"].contains(receipt.continuity), "\(receipt)")
            }
            if receipt.kind != "mount" {
                XCTAssertTrue(sample.writes ? ["overlapped", "missed"].contains(receipt.writer) : receipt.writer == "off", "\(receipt)")
            }
        }
        // Only overlapped samples support the comparison; the summary counts the missed ones.
        XCTAssertTrue(samples.contains { $0.receipt.kind == "press" && $0.receipt.writer == "overlapped" })
    }

    @MainActor
    private func start(_ app: XCUIApplication, launch: Int, writes: Bool) throws {
        app.launchArguments = [
            "-OROT_TEST_SCENARIO", "route-responsiveness", "-OROT_TEST_ROUTE_RESPONSIVENESS", "YES",
            "-OROT_TEST_ROUTE_WRITER", writes ? "YES" : "NO", "-AppleLanguages", "(en)", "-AppleLocale", "en_US",
        ]
        app.launch()
        let overview = UITestConditions.element(app, "navigation-tab-overview")
        try waitForSeededApp(app, overview: overview)
        FirstRunOnboardingUITestConditions.skipRecordSync(app, before: overview)
        let end = deadline
        XCTAssertTrue(UITestConditions.exists(overview, cancelled: { Date() >= end }))
        lastSequence = 0
        try record(app, launch: launch, round: 0, writes: writes, kinds: ["mount"], expected: "overview")
    }

    /// The entry reports `failed` when the encrypted store or the seed fails. No screen can follow, so end the run there.
    @MainActor
    private func waitForSeededApp(_ app: XCUIApplication, overview: XCUIElement) throws {
        let seed = UITestConditions.element(app, "route-responsiveness-seed")
        let sync = UITestConditions.element(app, "onboarding-sync-later")
        var failed = false
        let ready = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            failed = seed.exists && seed.label == "failed"
            return failed || overview.exists || sync.exists
        }, object: nil)
        let limit = min(deadline, Date(timeIntervalSinceNow: 180))
        guard UITestConditions.wait(for: [ready], cancelled: { Date() >= limit }) == .completed else {
            throw JourneyFailure.startup("no seeded screen before the limit")
        }
        if failed {
            throw JourneyFailure.startup("synthetic seed failed")
        }
    }

    @MainActor
    private func journey(_ app: XCUIApplication, launch: Int, round: Int, writes: Bool, returns: Bool) throws {
        func measure(_ expected: String, kinds: [String] = ["press"], action: () throws -> Void) throws {
            try action()
            try record(app, launch: launch, round: round, writes: writes, kinds: kinds, expected: expected)
            guard returns else { return }
            try returnFromBackground(app)
            try record(app, launch: launch, round: round, writes: writes, kinds: ["resume"], expected: expected)
        }
        func tab(_ name: String) throws {
            try measure(name) { try NavigationUITestConditions.tapNavigation(app, "navigation-tab-\(name)") }
        }
        func push(_ expected: String, _ element: XCUIElement) throws {
            _ = try XCTUnwrap(FormUITestConditions.reveal(element, in: app, scrollID: "navigation-route-scroll"))
            try measure(expected) { element.tap() }
        }
        func back(_ expected: String) throws {
            // Compact pages return by an edge swipe, wider pages by a Back button.
            try measure(expected, kinds: ["press", "swipe"]) {
                try NavigationUITestConditions.tapNavigation(app, "navigation-back")
            }
        }
        try tab("records")
        try push("memory", app.buttons["records-open-memory"])
        // The approved historical original has no attestation, so its row shows only this fixed notice.
        try push("memory-detail", app.buttons.matching(NSPredicate(
            format: "identifier BEGINSWITH %@ AND label CONTAINS %@",
            "saved-memory-entry-", "이 기억의 저장된 내용을 표시할 수 없어요.",
        )).firstMatch)
        try back("memory")
        try back("records")
        try push("schedule", app.buttons["records-open-schedule"])
        try back("records")
        try tab("diet")
        try tab("settings")
        try tab("overview")
    }

    @MainActor
    private func returnFromBackground(_ app: XCUIApplication) throws {
        XCUIDevice.shared.press(.home)
        let background = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            app.state == .runningBackground || app.state == .runningBackgroundSuspended
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [background]), .completed)
        app.activate()
        UITestConditions.waitForForeground(app)
    }

    /// Accessibility reads run on the app's main thread, so leave the measured interval alone before the first one.
    @MainActor
    private func record(_ app: XCUIApplication, launch: Int, round: Int, writes: Bool, kinds: [String], expected: String) throws {
        guard Date() < deadline else { throw JourneyFailure.outOfTime("before \(kinds) to \(expected)") }
        RunLoop.current.run(until: Date(timeIntervalSinceNow: 1.5))
        let marker = UITestConditions.element(app, "route-responsiveness-receipt")
        // The observer ends an unfinished action itself after 30 seconds and reports it.
        let limit = Date(timeIntervalSinceNow: 60)
        while Date() < limit {
            if marker.exists, let receipt = try? JSONDecoder().decode(Receipt.self, from: Data(marker.label.utf8)),
               receipt.sequence > lastSequence
            {
                lastSequence = receipt.sequence
                samples.append(Sample(launch: launch, round: round, writes: writes, expected: expected, receipt: receipt))
                print("OROT_ROUTE_RESPONSIVENESS launch=\(launch) round=\(round) \(marker.label)")
                guard kinds.contains(receipt.kind), receipt.to == expected, receipt.outcome == "usable" else {
                    throw JourneyFailure.unexpected("expected \(kinds) to \(expected): \(receipt)")
                }
                return
            }
            RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.25))
        }
        throw JourneyFailure.missingReceipt("\(kinds) to \(expected)")
    }

    /// First visits, revisits, mounts and foreground returns stay in separate rows.
    @MainActor
    private func attachSamples() throws {
        let groups = Dictionary(grouping: samples) { sample in
            let receipt = sample.receipt
            let visit = receipt.kind == "mount" || receipt.kind == "resume" ? "-" : sample.round == 0 ? "first" : "again"
            return [receipt.kind, receipt.from, receipt.to, visit, receipt.writer].joined(separator: "\t")
        }
        let rows = groups.sorted { $0.key < $1.key }.map { key, group -> String in
            let usable = group.compactMap { sample in
                sample.receipt.usableMs.map { $0 - (sample.receipt.releaseMs ?? 0) }
            }.sorted()
            let cell = { (value: Double?) in value.map { String(format: "%.1f", $0) } ?? "-" }
            let median = usable.isEmpty ? nil : (usable[(usable.count - 1) / 2] + usable[usable.count / 2]) / 2
            return ([key, String(group.count), cell(usable.first), cell(median), cell(usable.last)]
                + [\Receipt.frameGapMs, \.overlapMs, \.probeMs].map { path in cell(group.compactMap { $0.receipt[keyPath: path] }.max()) })
                .joined(separator: "\t")
        }
        let header = "kind\tfrom\tto\tvisit\twriter\tcount\tminMs\tmedianMs\tmaxMs\tmaxFrameGapMs\tmaxOverlapMs\tmaxProbeMs"
        let summary = XCTAttachment(string: ([header] + rows).joined(separator: "\n"))
        summary.name = "route-responsiveness-summary"
        let raw = try XCTAttachment(data: JSONEncoder().encode(samples), uniformTypeIdentifier: "public.json")
        raw.name = "route-responsiveness-samples"
        for attachment in [summary, raw] {
            attachment.lifetime = .keepAlways
            add(attachment)
        }
    }
}
