import XCTest

extension HealthImportUITests {
    @MainActor
    func tapHealthFixtureSync(_ app: XCUIApplication, declineCalendar: Bool) {
        tap(app, "settings-sync-retry")
        guard declineCalendar else { return }
        // The shared Sync action may also ask for Calendar. This fixture must not grant it.
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        let alerts = springboard.alerts.matching(NSPredicate(
            format: "label CONTAINS[c] %@ OR label CONTAINS[c] %@", "캘린더", "calendar",
        ))
        let declined = alerts.firstMatch.buttons.matching(NSPredicate(
            format: "label IN %@", ["허용 안 함", "허용하지 않음", "Don’t Allow", "Don't Allow"],
        )).firstMatch
        if declined.waitForExistence(timeout: 8) {
            declined.tap()
        }
    }

    /// Foreground return never rereads a settled failure, so one press of the section Retry owns the second read.
    @MainActor
    func retryOverviewWorkoutHeartRate(_ app: XCUIApplication, retry: XCUIElementQuery, ordinary: XCUIElement, workout: XCUIElement) {
        FormUITestConditions.reveal(retry.firstMatch, in: app, scrollID: "navigation-route-scroll", keyboardMayBeVisible: false)
        let identity = node(app, "assistant-floating-identity")
        XCTAssertFalse(identity.exists && identity.frame.intersects(retry.firstMatch.frame), "The assistant identity covers Retry: \(identity.frame), \(retry.firstMatch.frame)")
        retry.firstMatch.tap()
        // An accepted press withdraws Retry at once. A press taken by the identity opens its editor instead.
        let editor = node(app, "assistant-appearance-scroll")
        let answered = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in editor.exists || retry.count == 0 }, object: nil)
        let response = XCTWaiter.wait(for: [answered], timeout: 15)
        XCTAssertFalse(editor.exists, "The Retry press opened the assistant editor")
        XCTAssertEqual(response, .completed, "The Retry press had no effect")
        // The app ends one read within its 15 second setup and 35 second transport limits. A second refusal has its own sentence.
        let expected = "건강 앱이 운동에 연결한 심박수, 123 BPM"
        var label = ""
        let settled = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            label = workout.exists ? UITestConditions.text(workout) : ""
            return label == expected || label.hasPrefix("운동 기록에 접근할 수 없어요.")
        }, object: nil)
        _ = XCTWaiter.wait(for: [settled], timeout: 60)
        XCTAssertEqual(label, expected)
        // Removing the section alert and Retry moves the panel, so measure it again before checking hit targets.
        FormUITestConditions.reveal(node(app, "overview-heart-panel"), in: app, scrollID: "navigation-route-scroll", requireHittable: false, keyboardMayBeVisible: false)
        XCTAssertTrue(ordinary.isHittable && workout.isHittable)
        XCTAssertTrue(UITestConditions.text(ordinary).contains("72 BPM"))
        XCTAssertEqual(retry.count, 0)
        capture(app, "overview-workout-heart-after-retry")
    }

    /// The real deadline must end the first capture before the one user-triggered retry can publish.
    @MainActor
    func assertRecordsWorkoutNativeDeadlineRequiresExplicitRetry() throws {
        let app = XCUIApplication()
        defer { UITestConditions.terminateStandaloneApp(app) }
        let midnight = Int64(floor(Date().timeIntervalSince1970 / 86400)) * 86400
        launch(app, scenario: "common-observations", arguments: ["-OROT_PROVIDER_DIAGNOSTICS"],
               workoutFixture: ("deadline", midnight))
        try saveAutoSyncSelection(app, features: ["workouts", "heartRate"], declineCalendar: true)
        try assertCompletedSyncStatus(app)
        try openHealthLibrary(app)
        try HealthRecordsBoundaryUITestConditions.tap(app, identifier: "health-record-filter-workouts", owners: [
            .init(identifier: "health-records-scroll"), .init(identifier: "health-record-category-filter", horizontal: true),
        ], testCase: self)
        let retry = node(app, "health-records-workout-heart-rate-retry")
        let chart = node(app, "health-records-workout-heart-rate-chart")
        XCTAssertTrue(retry.waitForExistence(timeout: 35), app.debugDescription)
        XCTAssertFalse(chart.exists)
        UITestConditions.scrollTo(retry, in: app)
        XCTAssertTrue(retry.isHittable)
        retry.tap()
        XCTAssertTrue(chart.waitForAppearance(), app.debugDescription)
        XCTAssertFalse(retry.exists)
        _ = assertWorkoutChartPlot(app)

        try NavigationUITestConditions.tapNavigation(app, "navigation-back")
        NavigationUITestConditions.route(app, markers: ["records-title"])
        try NavigationUITestConditions.openTab(app, "settings", markers: ["settings-title"])
        tap(app, "settings-read-process-diagnostic-witness")
        let cancellation = app.staticTexts["workout native cancelled"]
        XCTAssertTrue(cancellation.waitForAppearance(), app.debugDescription)
        // Use one element per emitted receipt, not VoiceOver's duplicate text descendants.
        // The native ring is bounded at 32; a full ring cannot prove no earlier extra reads.
        let receipts = (0 ..< 32).compactMap { index -> String? in
            let row = app.staticTexts["settings-process-diagnostic-receipt-\(index)"].firstMatch
            return row.exists ? row.label : nil
        }
        XCTAssertLessThan(receipts.count, 32)
        let observed = receipts.filter { $0.hasPrefix("workout native ") }
            .map { String($0.dropFirst("workout native ".count)) }
            .filter { $0 != "overviewBridgeReceived" }
        XCTAssertEqual(observed.count, 7, observed.joined(separator: ", "))
        XCTAssertEqual(observed.filter { $0 != "cancelled" }, [
            "bridgeReceived", "started", "timeout", "bridgeReceived", "started", "available",
        ])
        XCTAssertEqual(observed.filter { $0 == "cancelled" }.count, 1)
        // The acceptance callback can run after the timeout has already resolved to React.
        let timeoutIndex = try XCTUnwrap(observed.firstIndex(of: "timeout"))
        let cancellationIndex = try XCTUnwrap(observed.firstIndex(of: "cancelled"))
        XCTAssertGreaterThan(cancellationIndex, timeoutIndex)
    }
}
