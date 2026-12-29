import XCTest

extension HealthImportUITests {
    /// Discover a plain Objective-C XCTest selector without adding cases to the workout test file.
    @MainActor
    @objc
    func testRecordsOwnedChartRetryAndDisplaySurviveAppSwitch() {
        do {
            try verifyOwnedStepsRetryAndAppSwitch()
        } catch {
            XCTFail("Owned steps chart fixture failed: \(error)")
        }
    }

    @MainActor
    private func verifyOwnedStepsRetryAndAppSwitch() throws {
        let app = XCUIApplication()
        defer { UITestConditions.terminateStandaloneApp(app) }
        launch(app, scenario: "common-observations", arguments: [
            "-OROT_TEST_RECORDS_STEPS_TIMEOUT", "YES", "-AppleLanguages", "(ko)", "-AppleLocale", "ko_KR",
        ])
        try saveAutoSyncSelection(app, features: ["heartRate", "steps", "bodyMass"], declineCalendar: true)
        try assertCompletedSyncStatus(app)
        try openHealthLibrary(app)
        try HealthRecordsBoundaryUITestConditions.tap(app, identifier: "health-record-filter-steps", owners: [
            .init(identifier: "health-records-scroll"),
            .init(identifier: "health-record-category-filter", horizontal: true),
        ], testCase: self)

        let retry = app.buttons["health-record-chart-retry-steps"]
        let plot = node(app, "health-record-chart-values-steps-plot")
        let witness = app.staticTexts["health-records-steps-read-witness"]
        let failed = "attempts=1;injected=1;returned=0;sameWindow=true"
        let recovered = "attempts=2;injected=1;returned=1;sameWindow=true"
        XCTAssertTrue(retry.waitForAppearance(), app.debugDescription)
        XCTAssertTrue(witness.exists)
        XCTAssertEqual(witness.label, failed)
        XCTAssertFalse(hasSyntheticSteps(plot))
        _ = try XCTUnwrap(FormUITestConditions.reveal(retry, in: app, scrollID: "health-records-scroll", keyboardMayBeVisible: false))
        XCTAssertTrue(retry.isHittable && retry.isEnabled)
        XCTAssertEqual(witness.label, failed, "Revealing the Retry control must not issue a read")
        // One explicit action, then prove there is no duplicate read or residual retry.
        retry.tap()
        let visible = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            self.hasSyntheticSteps(plot) && witness.label == recovered && !retry.exists
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [visible], on: [witness, retry]), .completed, app.debugDescription)
        _ = try XCTUnwrap(FormUITestConditions.reveal(plot, in: app, scrollID: "health-records-scroll",
                                                      requireHittable: false, keyboardMayBeVisible: false))
        let displayed = plot.label
        XCTAssertTrue(hasSyntheticSteps(plot))
        XCTAssertEqual(witness.label, recovered)
        capture(app, "records-steps-before-app-switch")

        XCUIDevice.shared.press(.home)
        let background = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            app.state == .runningBackground || app.state == .runningBackgroundSuspended
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [background], on: [app]), .completed)
        app.activate()
        let foreground = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            app.state == .runningForeground
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [foreground], on: [app]), .completed)
        // Read the first returned display before any app navigation or scrolling.
        XCTAssertTrue(plot.exists, app.debugDescription)
        XCTAssertEqual(plot.label, displayed)
        XCTAssertEqual(witness.label, recovered, "Return must neither replay nor refresh the settled chart")
        XCTAssertFalse(retry.exists)
        capture(app, "records-steps-after-app-switch")
    }

    @MainActor
    private func hasSyntheticSteps(_ plot: XCUIElement) -> Bool {
        guard plot.exists else { return false }
        let label = plot.label
        return label.contains("1,200걸음") || label.contains("1200걸음")
    }
}
