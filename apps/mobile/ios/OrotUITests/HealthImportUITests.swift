import XCTest

/// Uses Simulator fixtures only; these journeys do not read personal HealthKit samples.
final class HealthImportUITests: OrotFailFastTestCase {
    override func setUp() {
        super.setUp()
        continueAfterFailure = false
    }

    @MainActor
    func testDisplayOnlyBloodPressureCompletionCounts() throws {
        let app = XCUIApplication()
        defer { app.terminate() }
        launch(app, scenario: "blood-pressure-visual")

        try NavigationUITestConditions.openTab(app, "records", markers: ["records-title"])
        XCTAssertFalse(node(app, "records-new-recording").exists)
        XCTAssertTrue(node(app, "records-open-saved-recordings").exists)
        XCTAssertTrue(node(app, "records-open-health-library").exists)
        XCTAssertFalse(node(app, "records-health-import").exists)
        XCTAssertFalse(node(app, "records-open-blood-pressure").exists)

        try openHealthDataSettings(app)
        let bloodPressure = node(app, "health-data-feature-bloodPressure")
        FormUITestConditions.reveal(bloodPressure, in: app, scrollID: "settings-permissions-and-sync-scroll")
        XCTAssertTrue(bloodPressure.exists && bloodPressure.isHittable)
        XCTAssertGreaterThanOrEqual(bloodPressure.frame.height, 44)
        XCTAssertFalse(node(app, "unified-import-start").exists)
        capture(app, "settings-compact-blood-pressure-choice")
    }

    @MainActor
    func testSyntheticBloodPressurePersistsAndReplaysAfterProcessRestart() throws {
        let app = XCUIApplication()
        defer { app.terminate() }
        launch(app, scenario: "blood-pressure")
        try saveAutoSyncSelection(app, features: ["bloodPressure", "medications"])
        try assertCompletedSyncStatus(app)
        try assertBloodPressureLibrary(app)
        capture(app, "blood-pressure-settings-auto-sync")

        // Changed native values require a new launch query; persisted completion text alone cannot pass.
        app.terminate()
        launch(app, scenario: "blood-pressure", updated: true)
        try assertCompletedSyncStatus(app, fromHealthDataSettings: false)
        try assertBloodPressureLibrary(app, systolic: 124, dose: 2)
        capture(app, "blood-pressure-library-after-auto-sync-relaunch")
    }

    @MainActor
    func testCommonObservationsUseEncryptedStorageAndIdempotentReplay() throws {
        let app = XCUIApplication()
        defer { app.terminate() }
        launch(app, scenario: "common-observations")
        try saveAutoSyncSelection(app, features: ["heartRate", "steps", "bodyMass"])
        try assertCompletedSyncStatus(app)
        try openHealthLibrary(app)

        try assertGeneralHeartRateDetail(app, bpm: 72)
        tap(app, "health-record-filter-steps")
        tap(app, "health-record-open-detail-steps")
        NavigationUITestConditions.route(app, markers: ["health-records-detail-title"])
        UITestConditions.value(node(app, "health-record-row-0-value"), equals: "1200 count")
        capture(app, "common-observations-settings-auto-sync")
    }

    @MainActor
    func testWorkoutHeartRateChartReportsLinkedRangesSingletonsAndMissingDays() throws {
        let app = XCUIApplication()
        defer { app.terminate() }
        // Both app launches must reproduce the same imported workout timestamps across UTC midnight.
        let utcMidnight = Int64(floor(Date().timeIntervalSince1970 / 86400)) * 86400
        for mode in ["linked", "empty"] {
            print("OROT_HEALTH_FIXTURE_STAGE launch-start \(mode)")
            launch(app, scenario: "common-observations", workoutFixture: (mode, utcMidnight))
            print("OROT_HEALTH_FIXTURE_STAGE conversation-ready \(mode)")
            if mode == "linked" {
                print("OROT_HEALTH_FIXTURE_STAGE save-start")
                try saveAutoSyncSelection(app, features: ["workouts", "heartRate"], declineCalendar: true)
                print("OROT_HEALTH_FIXTURE_STAGE save-complete")
                try assertCompletedSyncStatus(app)
                print("OROT_HEALTH_FIXTURE_STAGE sync-complete")
            }
            try openHealthLibrary(app)
            if mode == "linked" {
                try assertGeneralHeartRateDetail(app, bpm: 195)
            }
            let owners: [HealthRecordsBoundaryUITestConditions.Owner] = [
                .init(identifier: "health-records-scroll"), .init(identifier: "health-record-category-filter", horizontal: true),
            ]
            try HealthRecordsBoundaryUITestConditions.tap(app, identifier: "health-record-filter-workouts", owners: owners, testCase: self)
            print("OROT_HEALTH_FIXTURE_STAGE chart-entry \(mode)")
            let chart = node(app, "health-records-workout-heart-rate-chart")
            if mode == "linked" {
                XCTAssertTrue(chart.waitForAppearance(), app.debugDescription)
                // Measure visible plot geometry before VoiceOver independently tests focus and speech.
                FormUITestConditions.reveal(chart, in: app, scrollID: "health-records-scroll", requireHittable: false)
                let plot = assertWorkoutChartPlot(app)
                try assertRenderedWorkoutChartScale(chart, in: app)
                try assertWorkoutChartVoiceOver(plot, in: app, fixtureUTCMidnight: utcMidnight)
            } else {
                XCTAssertTrue(app.staticTexts["이 기간에 표시할 운동 심박수 기록이 없어요."].waitForAppearance(), app.debugDescription)
                XCTAssertFalse(chart.exists)
            }
            capture(app, "records-workout-heart-rate-\(mode)")
            app.terminate()
        }
    }

    @MainActor
    func testOverviewWorkoutBusyFailureSurvivesForegroundUntilExplicitRetry() throws {
        let app = XCUIApplication()
        defer { app.terminate() }
        launch(app, scenario: "common-observations", arguments: ["-OROT_HEALTH_FIXTURE_WORKOUT_RECOVERY", "YES"])
        try saveAutoSyncSelection(app, features: ["heartRate", "workouts"])
        try assertCompletedSyncStatus(app)
        try NavigationUITestConditions.openTab(app, "overview", markers: ["overview-title"])

        let ordinary = node(app, "overview-fixture-ordinary-heart-value")
        let workout = node(app, "overview-workout-heart-rate-result")
        UITestConditions.value(workout, equals: "불러오지 못함")
        XCTAssertTrue(ordinary.waitForAppearance())
        FormUITestConditions.reveal(node(app, "overview-heart-panel"), in: app, scrollID: "navigation-route-scroll", requireHittable: false, keyboardMayBeVisible: false)
        XCTAssertTrue(ordinary.isHittable && workout.isHittable)
        XCTAssertTrue(UITestConditions.text(ordinary).contains("72 BPM"))
        XCTAssertFalse(app.buttons["overview-metric-workoutHeartRate-retry"].exists)
        let retry = app.buttons.matching(identifier: "overview-metric-load-retry")
        XCTAssertEqual(retry.count, 1)
        XCTAssertTrue(retry.firstMatch.isEnabled)
        capture(app, "overview-workout-heart-before-foreground")
        XCUIDevice.shared.press(.home)
        let background = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            app.state == .runningBackground || app.state == .runningBackgroundSuspended
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [background], on: [app]), .completed)
        app.activate()
        UITestConditions.waitForForeground(app)
        XCTAssertTrue(try NavigationUITestConditions.navigationAction(app, "navigation-tab-overview").control.isSelected)
        XCTAssertTrue(UITestConditions.text(ordinary).contains("72 BPM"))
        XCTAssertEqual(UITestConditions.text(workout), "불러오지 못함")
        XCTAssertTrue(retry.count == 1 && retry.firstMatch.isEnabled)
        capture(app, "overview-workout-heart-after-foreground")
        retryOverviewWorkoutHeartRate(app, retry: retry, ordinary: ordinary, workout: workout)
    }

    @MainActor
    private func openHealthDataSettings(_ app: XCUIApplication) throws {
        try NavigationUITestConditions.openTab(app, "settings", markers: ["settings-title"])
        tap(app, "settings-open-permissions-and-sync")
        NavigationUITestConditions.route(app, markers: ["settings-permissions-and-sync-title"])
    }

    @MainActor
    func saveAutoSyncSelection(
        _ app: XCUIApplication,
        features: [String], declineCalendar: Bool = false,
    ) throws {
        try openHealthDataSettings(app)
        for feature in features {
            HealthImportSelectionUITestConditions.set(feature, enabled: true, in: app)
        }
        tapHealthFixtureSync(app, declineCalendar: declineCalendar)
        let status = node(app, "settings-sync-status-message")
        var message = ""
        let completed = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            message = status.exists ? UITestConditions.text(status) : ""
            return message == "동기화 완료" && UITestConditions.element(app, "settings-sync-status-updated-at").exists
        }, object: nil)
        let result = UITestConditions.wait(for: [completed], on: [status, UITestConditions.element(app, "settings-sync-status-updated-at")])
        recordHealthImportSaveOutcome(app, completed: result == .completed, message: message)
        XCTAssertEqual(result == .completed ? message : nil, "동기화 완료")
    }

    @MainActor
    private func assertBloodPressureLibrary(_ app: XCUIApplication, systolic: Int = 120, dose: Int = 1) throws {
        try openHealthLibrary(app)
        let categoryFilter = node(app, "health-record-category-filter")
        let medicationFilter = node(app, "health-record-filter-medications")
        capture(app, "blood-pressure-chart-overview")
        let chart = node(app, "health-record-chart-blood_pressure")
        XCTAssertTrue(chart.exists, app.debugDescription)
        XCTAssertTrue(chart.label.contains("\(systolic) mmHg"), chart.label)
        XCTAssertTrue(chart.label.contains("80 mmHg"), chart.label)
        // The selected point keeps its source and values accessible, while visible card copy stays concise.
        XCTAssertFalse(
            app.staticTexts.matching(NSPredicate(format: "label == %@", chart.label)).firstMatch.exists,
            app.debugDescription,
        )
        tap(app, "health-record-open-detail-blood_pressure")
        NavigationUITestConditions.route(app, markers: ["health-records-detail-title"])
        UITestConditions.value(
            node(app, "health-record-row-0-systolic"),
            equals: "수축기 \(systolic) mmHg",
        )
        UITestConditions.value(
            node(app, "health-record-row-0-diastolic"),
            equals: "이완기 80 mmHg",
        )
        XCTAssertTrue(node(app, "health-record-row-0-time").exists)
        try NavigationUITestConditions.tapNavigation(app, "navigation-back")
        NavigationUITestConditions.route(app, markers: ["health-records-title"])
        // Reveal the nested horizontal filter vertically, then scroll it on its own axis.
        FormUITestConditions.reveal(
            categoryFilter,
            in: app,
            scrollID: "health-records-scroll",
            towardTop: true,
        )
        for _ in 0 ..< 8 {
            if categoryFilter.frame.contains(medicationFilter.frame) {
                break
            }
            categoryFilter.swipeLeft()
        }
        XCTAssertTrue(categoryFilter.frame.contains(medicationFilter.frame), app.debugDescription)
        medicationFilter.tap()
        tap(app, "health-record-open-detail-medications")
        NavigationUITestConditions.route(app, markers: ["health-records-detail-title"])
        UITestConditions.value(
            node(app, "health-record-medication-row-0-status"),
            equals: "복용함",
        )
        UITestConditions.value(
            node(app, "health-record-medication-row-0-dose"),
            equals: "\(dose) tablet",
        )
        capture(app, "medication-dose-event-detail")
    }

    @MainActor
    func openHealthLibrary(_ app: XCUIApplication) throws {
        try NavigationUITestConditions.openTab(app, "records", markers: ["records-title"])
        tap(app, "records-open-health-library")
        NavigationUITestConditions.route(app, markers: ["health-records-title"])
    }

    @MainActor
    func testRecordsWorkoutNativeDeadlineRequiresExplicitRetry() throws {
        try assertRecordsWorkoutNativeDeadlineRequiresExplicitRetry()
    }

    @MainActor
    func tap(_ app: XCUIApplication, _ id: String) {
        let target = node(app, id)
        XCTAssertTrue(target.waitForAppearance(), app.debugDescription)
        UITestConditions.scrollTo(target, in: app)
        target.tap()
    }
}
