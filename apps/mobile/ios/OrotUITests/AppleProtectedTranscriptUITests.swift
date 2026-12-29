import XCTest

final class AppleProtectedTranscriptUITests: OrotFailFastTestCase {
    /// The fixture refuses existing database files or Keychain items before opening storage.
    @MainActor
    func testFreshInstallReadsRevisedTranscriptThroughProtectedOwner() throws {
        try XCTSkipUnless(
            ProcessInfo.processInfo.environment["OROT_SELECTED_ENCOUNTER_NATIVE_DIAGNOSTIC"] == "YES",
            "This diagnostic requires an explicitly selected disposable Simulator.",
        )
        let app = XCUIApplication()
        app.launchArguments = [
            "-OROT_TEST_PROFILE", "speech", "-OROT_TRANSCRIPTION_PROBE_MODE", "selected-encounter-native",
            "-OROT_REVIEW_FIXTURE", UUID().uuidString, "-OROT_SELECTED_ENCOUNTER_APPLE_READ", "YES",
        ]
        app.launch()
        defer { UITestConditions.terminateStandaloneApp(app) }
        let status = UITestConditions.element(app, "selected-encounter-native-setup")
        var terminal: String?
        let outcome = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            guard let snapshot = try? status.snapshot() else { return false }
            terminal = [snapshot.label, snapshot.value as? String].compactMap(\.self).first {
                $0 == "apple-protected-read-ready" || $0 == "invalid-fixture" ||
                    ($0.hasPrefix("fixture-") && $0.hasSuffix("-failed"))
            }
            return terminal != nil
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [outcome], on: [status]), .completed)
        XCTAssertEqual(terminal, "apple-protected-read-ready")
        let receipt = XCTAttachment(string: terminal ?? "missing-protected-read-receipt")
        receipt.name = "apple-protected-transcript-fresh-install"
        receipt.lifetime = .keepAlways
        add(receipt)
    }

    /// A real scene suspension retires the prior Apple review before fresh approval.
    @MainActor
    func testProtectedAppleReviewRequiresFreshApprovalAfterForegroundReturn() throws {
        try XCTSkipUnless(
            ProcessInfo.processInfo.environment["OROT_SELECTED_ENCOUNTER_NATIVE_DIAGNOSTIC"] == "YES",
            "This diagnostic requires an explicitly selected disposable Simulator.",
        )
        let app = XCUIApplication()
        let token = UUID().uuidString
        let source = "synthetic-selected-encounter-\(token):9"
        app.launchArguments = [
            "-OROT_TEST_PROFILE", "speech", "-OROT_TRANSCRIPTION_PROBE_MODE", "selected-encounter-native",
            "-OROT_REVIEW_FIXTURE", token, "-OROT_SELECTED_ENCOUNTER_APPLE_REVIEW", "YES",
        ]
        app.launch()
        defer { UITestConditions.terminateStandaloneApp(app) }
        let setup = UITestConditions.element(app, "selected-encounter-native-setup")
        let initialized = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            guard let snapshot = try? setup.snapshot() else { return false }
            return snapshot.label == "ready" || snapshot.label == "invalid-fixture" ||
                snapshot.label.hasSuffix("-failed")
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [initialized], on: [setup]), .completed)
        XCTAssertEqual(try setup.snapshot().label, "ready")

        let row = app.buttons.matching(identifier: "recording-details-\(source)").firstMatch
        FormUITestConditions.reveal(row, in: app, scrollID: "navigation-route-scroll")
        XCTAssertTrue(row.isHittable)
        row.tap()
        guard RecordingFixtureUITestConditions.startSavedAnalysis(app) else { return }

        let candidate = FormUITestConditions.multilineInput(app, identifier: "encounter-text-candidate-0")
        FormUITestConditions.reveal(candidate, in: app, scrollID: "navigation-route-scroll", requireHittable: false)
        XCTAssertEqual(candidate.value as? String, "추적 방문")
        let save = UITestConditions.element(app, "encounter-save")
        XCTAssertTrue(save.exists && save.isEnabled && save.isHittable)
        try assertNoSavedReview(app, sequence: 1)

        // Home exercises the app's native scene suspension. It does not assert an OS data lock.
        XCUIDevice.shared.press(.home)
        let background = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            app.state == .runningBackground || app.state == .runningBackgroundSuspended
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [background], on: [app]), .completed)
        app.activate()
        let retired = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            app.state == .runningForeground && !candidate.exists && !save.exists
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [retired], on: [app, candidate, save]), .completed)
        XCTAssertTrue(UITestConditions.exists(UITestConditions.element(app, "encounter-review-panel")))
        try assertNoSavedReview(app, sequence: 2)

        guard RecordingFixtureUITestConditions.startSavedAnalysis(app) else { return }
        FormUITestConditions.reveal(candidate, in: app, scrollID: "navigation-route-scroll", requireHittable: false)
        XCTAssertEqual(candidate.value as? String, "추적 방문 계획")
        XCTAssertTrue(save.exists && save.isEnabled && save.isHittable)
        try assertNoSavedReview(app, sequence: 3)

        save.tap()
        let status = UITestConditions.element(app, "encounter-status")
        let saved = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label CONTAINS %@", "저장했어요"), object: status)
        XCTAssertEqual(UITestConditions.wait(for: [saved], on: [status]), .completed)
        let after = try readReview(app, sequence: 4)
        let records = try XCTUnwrap(after["records"] as? [[String: Any]])
        XCTAssertEqual(records.count, 1)
        XCTAssertEqual(records.first?["concept"] as? String, "encounter_plan")
        XCTAssertEqual(records.first?["text"] as? String, "추적 방문 계획")
        XCTAssertEqual(records.first?["status"] as? String, "reviewed")
        // Keep all four provenance links: recording, r2 segment, and the candidate's text/audio evidence.
        let revised = source + ":segment:8:r2"
        let sources = try XCTUnwrap(records.first?["sources"] as? [String])
        XCTAssertEqual(sources.count, 4)
        XCTAssertEqual(Set(sources).count, sources.count)
        XCTAssertEqual(Array(sources.prefix(2)), [source, revised])
        let owner = "%3A" + source.replacingOccurrences(of: ":", with: "%253A") + "%3A"
        let links = Array(sources.dropFirst(2))
        let suffixes = links.map { $0.components(separatedBy: ":candidate-0:evidence:0:").last }
        XCTAssertEqual(suffixes, ["text", "audio"])
        XCTAssertTrue(links.allSatisfy { $0.hasPrefix("encounter:") && $0.contains(owner) })
        XCTAssertEqual(Set(links.map { $0.components(separatedBy: ":evidence:").first }).count, 1)
        XCTAssertEqual(sources.filter { $0.contains(":segment:") }, [revised])
        let evidence = try XCTUnwrap(after["spans"] as? [[String: Any]])
        XCTAssertEqual(evidence.count, 2)
        XCTAssertTrue(evidence.allSatisfy { $0["segment"] as? String == revised })
        let kinds = evidence.compactMap { ($0["locator"] as? [String: Any])?["kind"] as? String }
        XCTAssertEqual(Set(kinds), ["text_range", "audio_time_range"])
    }

    @MainActor
    private func assertNoSavedReview(_ app: XCUIApplication, sequence: Int) throws {
        let result = try readReview(app, sequence: sequence)
        XCTAssertTrue(try XCTUnwrap(result["records"] as? [[String: Any]]).isEmpty)
        XCTAssertTrue(try XCTUnwrap(result["spans"] as? [[String: Any]]).isEmpty)
    }

    @MainActor
    private func readReview(_ app: XCUIApplication, sequence: Int) throws -> [String: Any] {
        let read = UITestConditions.element(app, "selected-encounter-detail-read")
        XCTAssertTrue(read.exists && read.isHittable)
        read.tap()
        let receipt = UITestConditions.element(app, "selected-encounter-detail-receipt")
        let prefix = "\(sequence):"
        let updated = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            (try? receipt.snapshot().label.hasPrefix(prefix)) == true
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [updated], on: [receipt]), .completed)
        let data = try Data(receipt.snapshot().label.dropFirst(prefix.count).utf8)
        let attachment = XCTAttachment(data: data, uniformTypeIdentifier: "public.json")
        attachment.name = "apple-protected-review-save-\(sequence)"
        attachment.lifetime = .keepAlways
        add(attachment)
        return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    }
}
