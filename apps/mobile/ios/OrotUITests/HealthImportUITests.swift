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

        tap(app, "health-record-filter-heart_rate")
        tap(app, "health-record-open-detail-heart_rate")
        NavigationUITestConditions.route(app, markers: ["health-records-detail-title"])
        UITestConditions.value(node(app, "health-record-row-0-value"), equals: "72 count/min")
        tap(app, "navigation-back")
        NavigationUITestConditions.route(app, markers: ["health-records-title"])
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
        for mode in ["linked", "empty"] {
            launch(app, scenario: "common-observations", workoutFixture: mode)
            if mode == "linked" {
                try saveAutoSyncSelection(app, features: ["workouts", "heartRate"])
                try assertCompletedSyncStatus(app)
            }
            try openHealthLibrary(app)
            let owners: [HealthRecordsBoundaryUITestConditions.Owner] = [
                .init(identifier: "health-records-scroll"), .init(identifier: "health-record-category-filter", horizontal: true),
            ]
            try HealthRecordsBoundaryUITestConditions.tap(app, identifier: "health-record-filter-workouts", owners: owners, testCase: self)
            let chart = node(app, "health-records-workout-heart-rate-chart")
            if mode == "linked" {
                XCTAssertTrue(chart.waitForAppearance(), app.debugDescription)
                FormUITestConditions.reveal(chart, in: app, scrollID: "health-records-scroll")
                for text in ["운동 심박수. 104 BPM. 출처", "최저 90 BPM, 최고 150 BPM, 평균 120 BPM", "측정되지 않음", "건강 앱이 운동에 연결한"] {
                    XCTAssertTrue(chart.label.contains(text), chart.label)
                }
                XCTAssertFalse(chart.label.contains("195 BPM"), chart.label)
                try assertWorkoutChartVoiceOver(chart)
            } else {
                XCTAssertTrue(app.staticTexts["이 기간에 표시할 운동 심박수 기록이 없어요."].waitForAppearance(), app.debugDescription)
                XCTAssertFalse(chart.exists)
            }
            capture(app, "records-workout-heart-rate-\(mode)")
            app.terminate()
        }
    }

    @MainActor
    private func launch(_ app: XCUIApplication, scenario: String, updated: Bool = false, workoutFixture: String? = nil) {
        // This journey tests health import, not first-run appearance onboarding.
        app.launchArguments = [
            "-OROT_TEST_SCENARIO", scenario,
            "-OROT_HEALTH_IMPORT_APPEARANCE", "synthetic",
        ]
        if updated {
            app.launchArguments.append("-OROT_HEALTH_FIXTURE_UPDATED")
        }
        if let workoutFixture { app.launchArguments += ["-OROT_RECORDS_WORKOUT_FIXTURE", workoutFixture] }
        app.launch()
        NavigationUITestConditions.route(app, markers: ["rag-conversation-screen"])
        DebugUITestConditions.dismissWarningToast(app)
    }

    @MainActor
    private func openHealthDataSettings(_ app: XCUIApplication) throws {
        try NavigationUITestConditions.openTab(app, "settings", markers: ["settings-title"])
        tap(app, "settings-open-health-data")
        NavigationUITestConditions.route(app, markers: ["health-data-title"])
    }

    @MainActor
    private func saveAutoSyncSelection(
        _ app: XCUIApplication,
        features: [String],
    ) throws {
        try openHealthDataSettings(app)
        for feature in features {
            tap(app, "health-data-feature-\(feature)")
        }
        tap(app, "health-data-save")
        let saved = node(app, "health-data-status")
        let completed = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            saved.exists && UITestConditions.text(saved).contains("자동 동기화 설정을 저장했어요.")
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [completed]), .completed, app.debugDescription)
    }

    @MainActor
    private func assertCompletedSyncStatus(
        _ app: XCUIApplication,
        fromHealthDataSettings: Bool = true,
    ) throws {
        if fromHealthDataSettings {
            tap(app, "navigation-back")
            NavigationUITestConditions.route(app, markers: ["settings-title"])
        } else {
            try NavigationUITestConditions.openTab(app, "settings", markers: ["settings-title"])
        }
        tap(app, "settings-open-sync-status")
        NavigationUITestConditions.route(app, markers: ["settings-sync-status-title"])
        XCTAssertTrue(node(app, "settings-sync-status-message").exists)
        let message = node(app, "settings-sync-status-message")
        XCTAssertTrue(
            UITestConditions.text(message).contains("마지막 동기화에서 선택한 기록을 확인했어요."),
            app.debugDescription,
        )
        tap(app, "navigation-back")
        NavigationUITestConditions.route(app, markers: ["settings-title"])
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
        tap(app, "navigation-back")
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
    private func openHealthLibrary(_ app: XCUIApplication) throws {
        try NavigationUITestConditions.openTab(app, "records", markers: ["records-title"])
        tap(app, "records-open-health-library")
        NavigationUITestConditions.route(app, markers: ["health-records-title"])
    }

    @MainActor
    private func node(_ app: XCUIApplication, _ id: String) -> XCUIElement {
        UITestConditions.element(app, id)
    }

    @MainActor
    private func tap(_ app: XCUIApplication, _ id: String) {
        let target = node(app, id)
        XCTAssertTrue(target.waitForAppearance(), app.debugDescription)
        UITestConditions.scrollTo(target, in: app)
        target.tap()
    }

    @MainActor
    private func capture(_ app: XCUIApplication, _ name: String) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
