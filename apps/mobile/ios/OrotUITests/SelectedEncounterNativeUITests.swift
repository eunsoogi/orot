import XCTest

/// Run this focused case on a fresh, disposable Simulator. The probe refuses
/// to replace an existing database or its Keychain items.
final class SelectedEncounterNativeUITests: OrotFailFastTestCase {
    @MainActor
    func testStockPanelDispatchesOnceAndRejectsStoppedOrRevokedPages() throws {
        // A broad XCTest selection must not launch the app on an ordinary install.
        try XCTSkipUnless(
            ProcessInfo.processInfo.environment["OROT_SELECTED_ENCOUNTER_NATIVE_DIAGNOSTIC"] == "YES",
            "This diagnostic requires an explicitly selected disposable Simulator.",
        )
        let app = XCUIApplication()
        app.launchArguments = [
            "-OROT_TEST_PROFILE", "speech", "-OROT_TRANSCRIPTION_PROBE_MODE", "selected-encounter-native",
            "-OROT_REVIEW_FIXTURE", UUID().uuidString,
        ]
        app.launch()
        defer { UITestConditions.terminateStandaloneApp(app) }
        guard requireFixtureReady(app) else { return }
        try tap(app, "encounter-start")
        try report(app, prepared: 1, arms: 1, cancellations: 0, held: false, revoked: false, starts: 1)

        try control(app, "reset-panel", receipt: "reset-panel")
        try control(app, "hold", receipt: "hold")
        try tap(app, "encounter-start")
        try report(app, prepared: 2, arms: 1, cancellations: 0, held: true, revoked: false, starts: 1)
        try tap(app, "encounter-cancel")
        try control(app, "release", receipt: "release")
        try report(app, prepared: 2, arms: 1, cancellations: 1, held: false, revoked: false, starts: 1)

        try control(app, "reset-panel", receipt: "reset-panel")
        try control(app, "revoke", receipt: "revoke-on-arm")
        try tap(app, "encounter-start")
        try report(app, prepared: 3, arms: 2, cancellations: 2, held: false, revoked: true, starts: 1)
    }

    @MainActor
    func testSavedRecordingDetailReviewsTerminalRevisionAndSavesOnlyOnApproval() throws {
        try XCTSkipUnless(
            ProcessInfo.processInfo.environment["OROT_SELECTED_ENCOUNTER_NATIVE_DIAGNOSTIC"] == "YES",
            "This diagnostic requires an explicitly selected disposable Simulator.",
        )
        let app = XCUIApplication()
        let token = UUID().uuidString
        let base = "synthetic-selected-encounter-\(token)"
        app.launchArguments = [
            "-OROT_TEST_PROFILE", "speech", "-OROT_TRANSCRIPTION_PROBE_MODE", "selected-encounter-native",
            "-OROT_REVIEW_FIXTURE", token, "-OROT_SELECTED_ENCOUNTER_DETAIL", "YES",
        ]
        app.launch()
        defer { UITestConditions.terminateStandaloneApp(app) }
        guard requireFixtureReady(app) else { return }

        try openDetail(app, source: base + ":9")
        guard RecordingFixtureUITestConditions.startSavedAnalysis(app) else { return }
        try verifyCandidates(app)
        try checkWidths(app, expected: ["9": [8, 1]])
        try tap(app, "encounter-deny")
        try NavigationUITestConditions.tapNavigation(app, "navigation-back")

        try openDetail(app, source: base + ":65")
        guard RecordingFixtureUITestConditions.startSavedAnalysis(app) else { return }
        let progress = UITestConditions.element(app, "encounter-batch-progress")
        FormUITestConditions.reveal(progress, in: app, scrollID: "navigation-route-scroll", requireHittable: false)
        UITestConditions.value(progress, equals: "전사 묶음 1개를 처리했어요.")
        XCTAssertFalse(UITestConditions.element(app, "encounter-save").exists)
        let report = UITestConditions.element(app, "selected-encounter-native-report")
        let held = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            (try? report.snapshot().label.contains(#""held":true"#)) == true
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [held], on: [report]), .completed)
        try control(app, "release", receipt: "release")
        try verifyCandidates(app)
        try checkWidths(app, expected: ["9": [8, 1], "65": [8, 8, 8, 8, 8, 8, 8, 8, 1]])
        let before = try detailReceipt(app, sequence: 1)
        XCTAssertEqual(try XCTUnwrap(before["records"] as? [[String: Any]]).count, 0)
        XCTAssertEqual(try XCTUnwrap(before["spans"] as? [[String: Any]]).count, 0)
        try tap(app, "encounter-save")
        UITestConditions.value(UITestConditions.element(app, "encounter-status"), equals: "검토한 기록을 저장했어요.", rejectingLabelPrefix: "이 검토를 사용할 수 없어요.")

        let readback = try detailReceipt(app, sequence: 2)
        let records = try XCTUnwrap(readback["records"] as? [[String: Any]])
        XCTAssertEqual(records.count, 2)
        XCTAssertEqual(Set(records.compactMap { $0["concept"] as? String }), ["encounter_medication_statement", "encounter_plan"])
        for row in records {
            XCTAssertEqual(row["status"] as? String, "reviewed")
            XCTAssertTrue((row["sources"] as? [String])?.contains(base + ":65") == true)
        }
        let quote = "합성약을 논의하고 추적 방문을 계획해요."
        let spans = try XCTUnwrap(readback["spans"] as? [[String: Any]])
        XCTAssertEqual(spans.count, 4)
        var locators: [String: Int] = [:]
        for span in spans {
            XCTAssertEqual(span["segment"] as? String, base + ":65:segment:64:r2")
            XCTAssertEqual(span["text"] as? String, quote)
            let locator = try XCTUnwrap(span["locator"] as? [String: Any])
            let kind = try XCTUnwrap(locator["kind"] as? String)
            locators[kind, default: 0] += 1
            if kind == "text_range" {
                XCTAssertEqual(locator["startOffset"] as? Int, 0)
                XCTAssertEqual(locator["endOffset"] as? Int, quote.utf16.count)
            } else {
                XCTAssertEqual(kind, "audio_time_range")
                XCTAssertEqual(locator["startMs"] as? Int, 2560)
                XCTAssertEqual(locator["endMs"] as? Int, 2600)
            }
        }
        XCTAssertEqual(locators, ["text_range": 2, "audio_time_range": 2])
        try NavigationUITestConditions.tapNavigation(app, "navigation-back")
        try openDetail(app, source: base + ":65")
        let analysisMenu = app.buttons["recording-analysis-menu"]
        XCTAssertTrue(UITestConditions.exists(analysisMenu) && analysisMenu.isEnabled)
        XCTAssertFalse(UITestConditions.element(app, "encounter-save").exists)
        UITestConditions.value(UITestConditions.element(app, "encounter-status"), equals: "검토한 기록을 저장했어요.", rejectingLabelPrefix: "이 검토를 사용할 수 없어요.")
        XCTAssertEqual(try detailReceipt(app, sequence: 3) as NSDictionary, readback as NSDictionary)
        try checkWidths(app, expected: ["9": [8, 1], "65": [8, 8, 8, 8, 8, 8, 8, 8, 1]])
    }

    /// Observe a terminal setup state so a failed fixture cannot consume the run budget.
    @MainActor
    private func requireFixtureReady(_ app: XCUIApplication) -> Bool {
        let status = UITestConditions.element(app, "selected-encounter-native-setup")
        var terminal: String?
        let outcome = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            guard let snapshot = try? status.snapshot() else { return false }
            terminal = [snapshot.label, snapshot.value as? String].compactMap(\.self).first {
                $0 == "ready" || $0 == "invalid-fixture" ||
                    ($0.hasPrefix("fixture-") && $0.hasSuffix("-failed"))
            }
            return terminal != nil
        }, object: nil)
        guard UITestConditions.wait(for: [outcome], on: [status]) == .completed else {
            XCTFail("Selected encounter fixture setup was interrupted")
            return false
        }
        XCTAssertEqual(terminal, "ready", "Selected encounter fixture setup failed")
        return terminal == "ready"
    }

    @MainActor
    private func openDetail(_ app: XCUIApplication, source: String) throws {
        let row = app.buttons.matching(identifier: "recording-details-\(source)").firstMatch
        FormUITestConditions.reveal(row, in: app, scrollID: "navigation-route-scroll")
        XCTAssertTrue(row.isHittable)
        row.tap()
        XCTAssertTrue(UITestConditions.exists(UITestConditions.element(app, "encounter-review-panel")))
    }

    @MainActor
    private func verifyCandidates(_ app: XCUIApplication) throws {
        for (index, expected) in ["합성약", "추적 방문"].enumerated() {
            let id = "encounter-text-candidate-\(index)"
            let field = FormUITestConditions.multilineInput(app, identifier: id)
            FormUITestConditions.reveal(field, in: app, scrollID: "navigation-route-scroll", requireHittable: false)
            XCTAssertEqual(field.value as? String, expected)
        }
        let evidence = UITestConditions.element(app, "encounter-evidence-candidate-0-0")
        let evidenceFrame = try XCTUnwrap(
            FormUITestConditions.reveal(evidence, in: app, scrollID: "navigation-route-scroll", requireHittable: false),
        )
        let quote = "합성약을 논의하고 추적 방문을 계획해요."
        // Fabric exposes paragraph text through AX elements. Bind the exact
        // label to this evidence row by its frame instead of AX ancestry.
        let matchingQuotes = app.staticTexts.matching(NSPredicate(format: "label == %@", quote))
        XCTAssertTrue(matchingQuotes.allElementsBoundByIndex.contains { text in
            guard let snapshot = try? text.snapshot() else { return false }
            return snapshot.label == quote && FormScrollGeometry.valid(snapshot.frame) && evidenceFrame.contains(snapshot.frame)
        }, "Expected the exact transcript quote inside the revealed evidence row")
    }

    @MainActor
    private func checkWidths(_ app: XCUIApplication, expected: [String: [Int]]) throws {
        let target = UITestConditions.element(app, "selected-encounter-native-report")
        let count = expected.values.reduce(0) { $0 + $1.count }
        var observed: [String: Any] = [:]
        let current = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            guard let snapshot = try? target.snapshot(),
                  let report = try? JSONSerialization.jsonObject(with: Data(snapshot.label.utf8)) as? [String: Any]
            else { return false }
            observed = report
            return (report["unexpected"] as? Int ?? 0) > 0
                || (report["widths"] as? [String: [Int]] == expected && report["completed"] as? Int == count)
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [current], on: [target]), .completed)
        XCTAssertEqual(observed["widths"] as? [String: [Int]], expected)
        XCTAssertEqual(observed["starts"] as? Int, count)
        XCTAssertEqual(observed["completed"] as? Int, count)
        XCTAssertEqual(observed["unexpected"] as? Int, 0)
        let data = try JSONSerialization.data(withJSONObject: observed, options: [.sortedKeys])
        let attachment = XCTAttachment(data: data, uniformTypeIdentifier: "public.json")
        attachment.name = "selected-encounter-detail-dispatch-\(count)"
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    @MainActor
    private func detailReceipt(_ app: XCUIApplication, sequence: Int) throws -> [String: Any] {
        try tap(app, "selected-encounter-detail-read")
        let target = UITestConditions.element(app, "selected-encounter-detail-receipt")
        let prefix = "\(sequence):"
        let current = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            (try? target.snapshot().label.hasPrefix(prefix)) == true
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [current], on: [target]), .completed)
        let raw = try Data(target.snapshot().label.dropFirst(prefix.count).utf8)
        let attachment = XCTAttachment(data: raw, uniformTypeIdentifier: "public.json")
        attachment.name = "selected-encounter-detail-receipt-\(sequence)"
        attachment.lifetime = .keepAlways
        add(attachment)
        return try XCTUnwrap(JSONSerialization.jsonObject(with: raw) as? [String: Any])
    }

    @MainActor
    private func tap(_ app: XCUIApplication, _ id: String) throws {
        let element = UITestConditions.element(app, id)
        let actionable = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            element.exists && element.isHittable
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [actionable], on: [element]), .completed)
        element.tap()
    }

    @MainActor
    private func control(_ app: XCUIApplication, _ action: String, receipt: String) throws {
        try tap(app, "selected-encounter-native-\(action)")
        UITestConditions.value(UITestConditions.element(app, "selected-encounter-native-control"), equals: receipt, rejectingLabelPrefix: "fixture-control-failed")
    }

    @MainActor
    private func report(_ app: XCUIApplication, prepared: Int, arms: Int, cancellations: Int, held: Bool, revoked: Bool, starts: Int) throws {
        let target = UITestConditions.element(app, "selected-encounter-native-report")
        var observed = ""
        let expectation = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            guard let snapshot = try? target.snapshot() else { return false }
            observed = snapshot.label
            guard let value = try? JSONSerialization.jsonObject(with: Data(observed.utf8)) as? [String: Any] else { return false }
            return value["prepared"] as? Int == prepared && value["armCalls"] as? Int == arms
                && value["retired"] as? Int == cancellations && value["held"] as? Bool == held
                && value["revoked"] as? Bool == revoked && value["starts"] as? Int == starts
                && value["armed"] as? Int == starts && value["completed"] as? Int == 1
                && value["unexpected"] as? Int == 0
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [expectation], on: [target]), .completed, observed)
        let attachment = XCTAttachment(string: observed)
        attachment.name = "selected-encounter-native-\(prepared)-\(arms)-\(cancellations)"
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
