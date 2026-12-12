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

    /// Launch the installed renderer with the storage-only seed and no provider requests.
    func testSavedAnalysisShowsDatesBodiesAndSources() throws {
        try checkOptIn(expectedSeed: "ready-storage-only")
        let possibilityDate = try XCTUnwrap(ProcessInfo.processInfo.environment["OROT_TEST_OVERVIEW_POSSIBILITY_DATE"])
        let app = XCUIApplication(bundleIdentifier: "com.orot.mobile")
        XCTAssertEqual(app.state, .notRunning, "The first updated app launch must belong to this test")
        defer { UITestConditions.terminateStandaloneApp(app) }
        app.launchArguments = ["-AppleLanguages", "(ko)", "-AppleLocale", "ko_KR"]
        app.launch()

        let scroll = UITestConditions.element(app, "navigation-route-scroll")
        let reports = [
            (kind: "health-summary", date: "10/5", text: "Synthetic summary heading",
             citation: "overview-artifact-health-summary-section-0-citation-0"),
            (kind: "possibilities", date: possibilityDate, text: "Synthetic reported observation.",
             citation: "generated-report-source-citation-0"),
        ]
        for report in reports {
            let live = UITestConditions.element(app, "overview-analysis-launcher-\(report.kind)-live")
            _ = try XCTUnwrap(FormUITestConditions.reveal(live, in: app, scroll: scroll,
                                                          requireHittable: false, keyboardMayBeVisible: false))
            let date = live.staticTexts["\(report.date)에 저장한 보고서"].firstMatch
            XCTAssertTrue(date.waitForAppearance(), "Expected saved date in \(report.kind): \(report.date)")
            RecordingFixtureUITestConditions.capture(app, "saved-analysis-\(report.kind)-launcher", testCase: self)

            let launcher = app.buttons["overview-open-analysis-\(report.kind)"]
            _ = try XCTUnwrap(FormUITestConditions.reveal(launcher, in: app, scroll: scroll,
                                                          requireHittable: true, keyboardMayBeVisible: false))
            launcher.tap()
            let detail = UITestConditions.element(app, "overview-analysis-\(report.kind)")
            XCTAssertTrue(detail.waitForAppearance())
            let detailScroll = try XCTUnwrap(app.scrollViews.matching(identifier: "navigation-route-scroll")
                .allElementsBoundByIndex.first(where: \.isHittable))
            let body = detail.staticTexts[report.text].firstMatch
            _ = try XCTUnwrap(FormUITestConditions.reveal(body, in: app, scroll: detailScroll,
                                                          requireHittable: false, keyboardMayBeVisible: false))
            RecordingFixtureUITestConditions.capture(app, "saved-analysis-\(report.kind)-body", testCase: self)
            let source = detail.buttons[report.citation].firstMatch
            _ = try XCTUnwrap(FormUITestConditions.reveal(source, in: app, scroll: detailScroll,
                                                          requireHittable: true, keyboardMayBeVisible: false))
            RecordingFixtureUITestConditions.capture(app, "saved-analysis-\(report.kind)-citation", testCase: self)
            source.tap()
            let destination = UITestConditions.element(app, "ai-feature-source-detail")
            let content = UITestConditions.element(app, "ai-feature-source-content")
            XCTAssertTrue(destination.waitForAppearance())
            XCTAssertTrue(content.waitForAppearance(), "Citation must resolve to actual retained evidence")
            RecordingFixtureUITestConditions.capture(app, "saved-analysis-\(report.kind)-source", testCase: self)
            let closeSheet = app.buttons["conversation-personal-source-close"]
            if closeSheet.exists {
                XCTAssertTrue(closeSheet.isHittable)
                closeSheet.tap()
            } else {
                try NavigationUITestConditions.tapNavigation(app, "navigation-back")
            }
            _ = try XCTUnwrap(FormUITestConditions.reveal(body, in: app, scroll: detailScroll,
                                                          requireHittable: false, keyboardMayBeVisible: false))
            XCTAssertFalse(content.exists)
            XCTAssertFalse(app.buttons["overview-analysis-back"].exists)
            try NavigationUITestConditions.tapNavigation(app, "navigation-back")
            _ = try XCTUnwrap(FormUITestConditions.reveal(live, in: app, scroll: scroll,
                                                          requireHittable: false, keyboardMayBeVisible: false))
            XCTAssertTrue(date.waitForAppearance())
        }
    }

    /// Open the stored Daily result and its real cited weight without a provider.
    func testSavedDailyOverviewDetailOpensSourceAndReopens() throws {
        try checkOptIn(expectedSeed: "ready-storage-only")
        let app = XCUIApplication(bundleIdentifier: "com.orot.mobile")
        XCTAssertEqual(app.state, .notRunning, "The installed product must start cold")
        defer { UITestConditions.terminateStandaloneApp(app) }
        let civilDate = DateFormatter()
        civilDate.locale = Locale(identifier: "ko_KR")
        civilDate.calendar = Calendar(identifier: .gregorian)
        civilDate.timeZone = .current
        civilDate.dateFormat = "yyyy년 M월 d일"
        let date = civilDate.string(from: Date())
        app.launch()

        let overview = UITestConditions.element(app, "navigation-route-scroll")
        let optionalSync = UITestConditions.element(app, "onboarding-sync-later")
        let dashboardReady = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            optionalSync.isHittable || overview.isHittable
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [dashboardReady]), .completed)
        // Optional sync can appear on the seeded installation. Leave it off
        // through the user-facing Later control; never approve permissions.
        if optionalSync.isHittable {
            optionalSync.tap()
        }
        let launch = UITestConditions.element(app, "overview-artifact-daily-report-details")
        let detail = UITestConditions.element(app, "overview-daily-report-detail")
        let subtitle = detail.staticTexts["\(date) · 비서의 분석"].firstMatch
        let savedBody = detail.staticTexts["Synthetic daily observation."].firstMatch
        try revealDailyControl(launch, in: overview, app: app)
        launch.tap()
        XCTAssertTrue(UITestConditions.exists(detail), app.debugDescription)
        try revealDailyControl(subtitle, in: detail, app: app)
        try revealDailyControl(savedBody, in: detail, app: app)
        captureDaily("saved-daily-overview-detail", app: app)

        let expand = UITestConditions.element(app, "overview-daily-report-source-detail-sources")
        try revealDailyControl(expand, in: detail, app: app)
        expand.tap()
        let citation = UITestConditions.element(app, "overview-daily-report-source-detail-individual-member-0")
        try revealDailyControl(citation, in: detail, app: app)
        citation.tap()

        let source = UITestConditions.element(app, "ai-feature-source-detail")
        let weight = source.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "68 kg")).firstMatch
        XCTAssertTrue(detail.waitForNonExistence(timeout: 10), "The Daily modal must dismiss before source navigation")
        XCTAssertTrue(UITestConditions.exists(source), app.debugDescription)
        try revealDailyControl(weight, in: source, app: app)
        XCTAssertFalse(UITestConditions.element(app, "ai-feature-source-missing").exists)
        XCTAssertFalse(UITestConditions.element(app, "ai-feature-source-changed").exists)
        captureDaily("saved-daily-overview-authorized-source", app: app)

        try NavigationUITestConditions.tapNavigation(app, "navigation-back")
        XCTAssertTrue(source.waitForNonExistence(timeout: 10), app.debugDescription)
        try revealDailyControl(launch, in: overview, app: app)
        XCTAssertFalse(UITestConditions.element(app, "overview-artifact-daily-report-create").exists)
        launch.tap()
        XCTAssertTrue(UITestConditions.exists(detail), app.debugDescription)
        try revealDailyControl(subtitle, in: detail, app: app)
        try revealDailyControl(savedBody, in: detail, app: app)
        try revealDailyControl(expand, in: detail, app: app)
        captureDaily("saved-daily-overview-reopened-detail", app: app)
    }

    private func revealDailyControl(_ control: XCUIElement, in scroll: XCUIElement, app: XCUIApplication) throws {
        XCTAssertTrue(UITestConditions.exists(scroll), app.debugDescription)
        _ = try XCTUnwrap(FormUITestConditions.reveal(control, in: app, scroll: scroll, keyboardMayBeVisible: false),
                          "The saved Daily element must be reachable: \(control)")
        XCTAssertTrue(control.isHittable, control.debugDescription)
    }

    private func captureDaily(_ name: String, app: XCUIApplication) {
        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = name
        screenshot.lifetime = .keepAlways
        add(screenshot)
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
