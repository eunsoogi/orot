import XCTest

extension HealthImportUITests {
    @MainActor
    func node(_ app: XCUIApplication, _ id: String) -> XCUIElement {
        UITestConditions.element(app, id)
    }

    @MainActor
    func launch(
        _ app: XCUIApplication, scenario: String, updated: Bool = false, arguments: [String] = [],
        workoutFixture: (mode: String, utcMidnight: Int64)? = nil,
    ) {
        // This journey tests health import, not first-run appearance onboarding.
        app.launchArguments = [
            "-OROT_TEST_SCENARIO", scenario,
            "-OROT_HEALTH_IMPORT_APPEARANCE", "synthetic",
        ] + arguments + (updated ? ["-OROT_HEALTH_FIXTURE_UPDATED"] : [])
            + (workoutFixture.map {
                ["-OROT_RECORDS_WORKOUT_FIXTURE", $0.mode, "-OROT_RECORDS_WORKOUT_UTC_MIDNIGHT", String($0.utcMidnight)]
            } ?? [])
        app.launch()
        let conversation = "rag-conversation-screen"
        let failure = "healthkit-fixture-failure"
        let recordSync = "onboarding-sync-scroll"
        // The Later action may sit below the viewport. Wait for its owning scroll view.
        NavigationUITestConditions.route(app, markers: [conversation, failure, recordSync])
        if node(app, recordSync).exists, !node(app, failure).exists {
            FirstRunOnboardingUITestConditions.skipRecordSync(app, before: node(app, conversation))
            NavigationUITestConditions.route(app, markers: [conversation, failure])
        }
        let failedFixture = UITestConditions.element(app, failure)
        // The fixture renders a terminal state when startup cannot mount the app.
        if failedFixture.exists {
            capture(app, "health-import-fixture-failure")
            XCTFail("Health import startup: \(failedFixture.label)")
            return
        }
        DebugUITestConditions.dismissWarningToast(app)
    }

    @MainActor
    func assertCompletedSyncStatus(
        _ app: XCUIApplication,
        fromHealthDataSettings: Bool = true,
    ) throws {
        if fromHealthDataSettings {
            try NavigationUITestConditions.tapNavigation(app, "navigation-back")
            NavigationUITestConditions.route(app, markers: ["settings-title"])
        } else {
            try NavigationUITestConditions.openTab(app, "settings", markers: ["settings-title"])
        }
        tap(app, "settings-open-permissions-and-sync")
        NavigationUITestConditions.route(app, markers: ["settings-permissions-and-sync-title"])
        XCTAssertTrue(UITestConditions.element(app, "settings-sync-status-message").exists)
        let message = UITestConditions.element(app, "settings-sync-status-message")
        XCTAssertTrue(
            UITestConditions.text(message).contains("동기화 완료"),
            app.debugDescription,
        )
        try NavigationUITestConditions.tapNavigation(app, "navigation-back")
        NavigationUITestConditions.route(app, markers: ["settings-title"])
    }

    /// Prove the general pulse reached Records before checking whether it contributes to the workout chart.
    @MainActor
    func assertGeneralHeartRateDetail(_ app: XCUIApplication, bpm: Int) throws {
        tap(app, "health-record-filter-heart_rate")
        tap(app, "health-record-open-detail-heart_rate")
        NavigationUITestConditions.route(app, markers: ["health-records-detail-title"])
        let value = UITestConditions.element(app, "health-record-row-0-value")
        FormUITestConditions.reveal(value, in: app, scrollID: "health-records-detail-scroll", requireHittable: false)
        // Records displays normalized heart rate in BPM, regardless of the HealthKit source unit.
        UITestConditions.value(value, equals: "\(bpm) BPM")
        try NavigationUITestConditions.tapNavigation(app, "navigation-back")
        NavigationUITestConditions.route(app, markers: ["health-records-title"])
    }

    /// The chart wrapper owns measured geometry; its unique adjustable child owns spoken data and selection.
    @MainActor
    func assertWorkoutChartPlot(_ app: XCUIApplication) -> XCUIElement {
        let plots = app.descendants(matching: .any).matching(identifier: "health-records-workout-heart-rate-chart-plot")
        let plot = plots.firstMatch
        XCTAssertTrue(plot.waitForAppearance(), app.debugDescription)
        XCTAssertEqual(plots.count, 1)
        let label = plot.label
        for text in ["운동 심박수. 측정값 104 BPM. 출처", "최저 90 BPM, 최고 150 BPM, 평균 120 BPM", "측정되지 않음", "건강 앱이 운동에 연결한"] {
            XCTAssertTrue(label.contains(text), "Missing \(text): \(label)")
        }
        XCTAssertFalse(label.contains("195 BPM"), label)
        return plot
    }

    /// The accessibility summary can exist before the SVG plot paints. Check its actual labeled scale.
    @MainActor
    func assertRenderedWorkoutChartScale(_ chart: XCUIElement, in app: XCUIApplication) throws {
        let sample = RenderedTextUITestConditions.sample(chart, in: app)
        XCTAssertTrue(sample.appFrame.contains(sample.frame), chart.debugDescription)
        let screenshot = XCTAttachment(screenshot: sample.screenshot)
        screenshot.name = "records-workout-heart-rate-rendered-scale"
        screenshot.lifetime = .keepAlways
        add(screenshot)
        let visible = try RenderedTextUITestConditions.recognizedText(in: sample).joined(separator: " ")
        for bpm in ["90", "150"] {
            XCTAssertNotNil(visible.range(of: #"\b"# + bpm + #"\s*BPM\b"#, options: .regularExpression), visible)
        }
    }

    /// Uses the system screen reader and the stock adjustable chart's real gesture.
    @MainActor
    func assertWorkoutChartVoiceOver(_ chart: XCUIElement, in app: XCUIApplication, fixtureUTCMidnight: Int64) throws {
        guard #available(iOS 27.0, *) else {
            XCTFail("The VoiceOver speech service requires iOS 27")
            return
        }
        let session = VoiceOverTestSession()
        session.registerRestoration(in: self)
        // Leave ordinary touch enabled for the empty-state relaunch, even if an assertion fails.
        defer { try? session.prepareForStandardInteraction() }
        do {
            try session.assertSpeech(from: chart, expected: "운동 심박수", forbiddenTerms: [], phase: "workout-chart-focus", testCase: self)
        } catch {
            #if targetEnvironment(simulator)
                recordWorkoutStockVoiceOverControl(after: error, chart: chart, in: app)
            #endif
            throw error
        }

        // Decrement starts at the newest calendar slot. The range fixture is two UTC days old,
        // so local date boundaries can place up to three missing slots before it.
        let range = "최저 90 BPM, 최고 150 BPM, 평균 120 BPM"
        for _ in 0 ..< 4 where !chart.label.contains(range) || chart.label.contains("측정되지 않음") {
            let previous = chart.label
            chart.swipeDown()
            let changed = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in chart.label != previous }, object: nil)
            XCTAssertEqual(UITestConditions.wait(for: [changed], on: [chart]), .completed, chart.debugDescription)
        }
        XCTAssertTrue(chart.label.contains(range), chart.label)
        XCTAssertFalse(chart.label.contains("측정되지 않음"), chart.label)
        // Records bins the fixture's UTC noon sample in the device's time zone.
        let rangeInstant = Date(timeIntervalSince1970: TimeInterval(fixtureUTCMidnight - 2 * 86400 + 43200))
        let day = ISO8601DateFormatter()
        day.formatOptions = [.withFullDate]
        day.timeZone = .current
        let expected = "\(day.string(from: rangeInstant)), 운동 심박수, \(range)"
        try session.assertSpeech(from: chart, expected: expected, forbiddenTerms: ["195"], phase: "workout-chart-selected-range", testCase: self)
    }

    /// Observation only, after the original chart read failed. It never substitutes for that result.
    @available(iOS 27.0, *)
    @MainActor
    private func recordWorkoutStockVoiceOverControl(after chartError: Error, chart: XCUIElement, in app: XCUIApplication) {
        let environment = ProcessInfo.processInfo.environment
        let failure = chartError as NSError
        guard environment["OROT_RECORDS_WORKOUT_VOICEOVER_CONTROL"] == "YES",
              let fixtureSession = environment["OROT_IOS_FIXTURE_SESSION"], UUID(uuidString: fixtureSession) != nil,
              let mode = app.launchArguments.firstIndex(of: "-OROT_RECORDS_WORKOUT_FIXTURE"),
              app.launchArguments.dropFirst(mode + 1).first == "linked",
              failure.domain == "com.apple.xctest.voiceoverservice", failure.code == 3
        else { return }

        func receipt(_ result: String) {
            let observation = XCTAttachment(string: "initial_chart=no_speech;stock_back=\(result)")
            observation.name = "workout-chart-stock-voiceover-control"
            observation.lifetime = .keepAlways
            add(observation)
        }

        let service = XCUIDevice.shared.voiceOverService
        guard app.state == .runningForeground, chart.exists, service.isEnabled else {
            receipt("scene_or_service_unavailable")
            return
        }
        let visible = app.buttons.matching(identifier: "navigation-back").allElementsBoundByIndex.filter {
            $0.exists && $0.isHittable
        }
        guard visible.count == 1, let back = visible.first, !back.frame.isEmpty, back.frame.intersects(app.frame) else {
            receipt("button_missing_or_ambiguous")
            return
        }
        // Keep any XCTest touch issue from preventing the caller from rethrowing the chart error.
        // The extra issue, if any, still fails this opt-in diagnostic run.
        let previous = continueAfterFailure
        continueAfterFailure = true
        defer { continueAfterFailure = previous }
        back.tap() // Single focus touch only. Never activate or navigate.
        do {
            let output = try service.currentSpeech()
            receipt(output.utterance.contains("이전 화면으로 돌아가기") ? "expected_speech" : "different_speech")
        } catch {
            let unavailable = error as NSError
            receipt(unavailable.domain == "com.apple.xctest.voiceoverservice" && unavailable.code == 3 ? "no_speech" : "service_error")
        }
    }

    @MainActor
    func capture(_ app: XCUIApplication, _ name: String) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}

/// Keep content-free fixture diagnostics separate from the chart assertions.
extension HealthImportUITests {
    @MainActor
    func recordHealthImportSaveOutcome(_ app: XCUIApplication, completed: Bool, message: String) {
        let success = completed && message == "자동 동기화 설정을 저장했어요."
        print("OROT_HEALTH_FIXTURE_STAGE save-outcome \(completed ? (success ? "complete" : "non-success") : "interrupted")")
        if !success {
            let diagnostic = app.descendants(matching: .any)["health-import-diagnostic"]
            if diagnostic.exists {
                print("OROT_HEALTH_FIXTURE_DIAGNOSTIC \(diagnostic.label)")
            }
        }
    }
}

/// A checkbox is only authoritative after the protected selection write settles.
enum HealthImportSelectionUITestConditions {
    @MainActor
    static func set(_ feature: String, enabled: Bool, in app: XCUIApplication) {
        let choice = UITestConditions.element(app, "health-data-feature-\(feature)")
        XCTAssertTrue(choice.waitForAppearance(), app.debugDescription)
        FormUITestConditions.reveal(choice, in: app, scrollID: "settings-permissions-and-sync-scroll")
        let ready = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in choice.isEnabled }, object: nil)
        guard UITestConditions.wait(for: [ready], on: [choice]) == .completed else {
            XCTFail("Selection never became available: \(feature)")
            return
        }
        if UITestConditions.checkboxIsChecked(choice) != enabled {
            choice.tap()
        }
        let saved = XCTNSPredicateExpectation(
            predicate: NSPredicate { _, _ in choice.isEnabled && UITestConditions.checkboxIsChecked(choice) == enabled },
            object: nil,
        )
        XCTAssertEqual(UITestConditions.wait(for: [saved], on: [choice]), .completed, app.debugDescription)
    }
}
