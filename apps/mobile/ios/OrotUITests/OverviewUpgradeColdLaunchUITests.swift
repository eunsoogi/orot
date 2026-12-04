import XCTest

/// Run one selected case on the newly updated, dedicated synthetic installation.
/// The runner must retain the old seed and new installation receipts.
@MainActor
final class OverviewUpgradeColdLaunchUITests: XCTestCase {
    func testStorageOnlyRestoresOverviewOnTwoColdLaunches() throws {
        try checkOptIn(expectedSeed: "ready-storage-only")
        try assertTwoColdLaunches(workoutReading: nil)
    }

    func testNativeWorkoutAndSavedOverviewRestoreOnTwoColdLaunches() throws {
        try checkOptIn(expectedSeed: "ready-with-native-workout")
        let mean = try XCTUnwrap(
            ProcessInfo.processInfo.environment["OROT_TEST_OVERVIEW_WORKOUT_MEAN_BPM"].flatMap(Int.init),
            "Supply the expected displayed mean from the associated native fixture",
        )
        XCTAssertGreaterThan(mean, 0)
        try assertTwoColdLaunches(workoutReading: "\(mean) BPM")
    }

    private func checkOptIn(expectedSeed: String) throws {
        let environment = ProcessInfo.processInfo.environment
        try XCTSkipUnless(environment["OROT_TEST_OVERVIEW_UPGRADE_SEED_RECEIPT"] == expectedSeed,
                          "Select this case only after installing over its dedicated \(expectedSeed) fixture")
        continueAfterFailure = false
    }

    private func assertTwoColdLaunches(workoutReading: String?) throws {
        let app = XCUIApplication(bundleIdentifier: "com.orot.mobile")
        // Use the installed product entry with no route, fixture, or reload flags.
        XCTAssertEqual(app.state, .notRunning, "The first updated app launch must belong to this test")
        defer {
            if app.state != .notRunning {
                app.terminate()
            }
        }

        for phase in ["first-after-update", "immediate-relaunch"] {
            XCTAssertEqual(app.state, .notRunning, phase)
            let startedAt = ProcessInfo.processInfo.systemUptime
            app.launch()
            XCTAssertEqual(app.state, .runningForeground, phase)

            let scroll = UITestConditions.element(app, "navigation-route-scroll")
            let overview = try NavigationUITestConditions.navigationAction(app, "navigation-tab-overview")
            XCTAssertTrue(overview.control.isSelected, phase)
            var observations: [String] = []
            try observe(UITestConditions.element(app, "overview-next-appointment-clinic"),
                        text: "Synthetic outpatient visit", name: "next-visit",
                        app: app, scroll: scroll, startedAt: startedAt, observations: &observations)
            try observe(app.staticTexts["치료나 관리가 필요하다면 어떤 선택지가 있고 장단점은 무엇인가요?"],
                        name: "saved-visit-questions", app: app, scroll: scroll,
                        startedAt: startedAt, observations: &observations)
            for metric in ["sleep", "heartRate"] {
                try observe(UITestConditions.element(app, "overview-recent-change-\(metric)"),
                            text: "이전 7일", name: "recent-\(metric)", app: app, scroll: scroll,
                            startedAt: startedAt, observations: &observations)
            }
            try observe(app.staticTexts["Synthetic daily observation."], name: "daily-report",
                        app: app, scroll: scroll, startedAt: startedAt, observations: &observations)
            try observe(UITestConditions.element(app, "overview-sleep-stage-plot"), name: "sleep-chart",
                        app: app, scroll: scroll, startedAt: startedAt, observations: &observations)
            try observe(UITestConditions.element(app, "overview-fixture-ordinary-heart-value"),
                        text: "Synthetic Watch", name: "ordinary-heart-rate",
                        app: app, scroll: scroll, startedAt: startedAt, observations: &observations)
            if let workoutReading {
                try observe(UITestConditions.element(app, "overview-workout-heart-rate-result"),
                            text: "건강 앱이 운동에 연결한 심박수, \(workoutReading)", name: "native-workout-heart-rate",
                            app: app, scroll: scroll, startedAt: startedAt, observations: &observations)
            }
            try observe(app.staticTexts["Synthetic reported observation."], name: "disease-possibility",
                        app: app, scroll: scroll, startedAt: startedAt, observations: &observations)
            try observe(app.staticTexts["Synthetic summary heading"], name: "health-record-summary",
                        app: app, scroll: scroll, startedAt: startedAt, observations: &observations)
            XCTAssertTrue(overview.control.isSelected, phase)
            XCTAssertFalse(UITestConditions.element(app, "overview-metric-load-error").exists, phase)

            app.terminate()
            XCTAssertEqual(app.state, .notRunning, "Termination must precede the next cold launch")
            let mode = workoutReading == nil ? "storage-only" : "native-workout"
            let receipt = XCTAttachment(string: (["\(phase) \(mode)", "foreground → not running"] + observations).joined(separator: "\n"))
            receipt.name = "overview-upgrade-\(mode)-\(phase)"
            receipt.lifetime = .keepAlways
            add(receipt)
        }
    }

    /// Scroll only within Overview. Record when each assertion was observed,
    /// since viewport traversal does not measure the internal publication time.
    private func observe(
        _ element: XCUIElement, text: String? = nil, name: String,
        app: XCUIApplication, scroll: XCUIElement, startedAt: TimeInterval,
        observations: inout [String],
    ) throws {
        _ = try XCTUnwrap(FormUITestConditions.reveal(element, in: app, scroll: scroll,
                                                      requireHittable: false, keyboardMayBeVisible: false),
                          "Expected restored Overview content: \(name)")
        XCTAssertTrue(element.exists, name)
        if let text {
            XCTAssertTrue(UITestConditions.text(element).contains(text), name)
        }
        let millis = Int((ProcessInfo.processInfo.systemUptime - startedAt) * 1000)
        observations.append("\(name) observed after \(millis) ms")
    }
}
