import XCTest

/// Exercises the actual chart consumers using only the existing synthetic test entries.
final class ChartConsumerAcceptanceUITests: OrotFailFastTestCase {
    /// The synthetic visit and chart retain their dates at native large text in both window shapes.
    @MainActor
    func testOverviewNextVisitKeepsLongClinicAndScheduleReadable() throws {
        let app = XCUIApplication()
        let original = XCUIDevice.shared.orientation
        defer {
            app.terminate()
            XCUIDevice.shared.orientation = original
        }
        XCUIDevice.shared.orientation = .portrait
        app.launchArguments = [
            "-OROT_E2E_PROBE", "medical-appointment-app-navigation",
            "-OROT_HOME_CONVERSATION_VISIT", "long-clinic",
            "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL",
            "-AppleLanguages", "(ko)", "-AppleLocale", "ko_KR",
        ]
        app.launch()
        // A fresh Simulator must save an appearance through the real UI before Overview can mount.
        try RoutesAppearanceUITestConditions.prepare(app)
        try NavigationUITestConditions.openTab(app, "overview", markers: ["overview-title"])
        let compact = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            app.frame.width < 600 && app.frame.width < app.frame.height
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [compact]), .completed)
        let compactTitleHeight = try verifyLongNextVisit(app)
        let chartDate = UITestConditions.element(app, "overview-metric-chart-sleep-selected-point")
        _ = try XCTUnwrap(FormUITestConditions.reveal(chartDate, in: app, scrollID: "navigation-route-scroll"))
        XCTAssertNotNil(chartDate.label.range(of: #"\d{4}-\d{2}-\d{2}"#, options: .regularExpression), chartDate.label)

        XCUIDevice.shared.orientation = .landscapeLeft
        let expanded = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            app.frame.width >= 600 && app.frame.width > app.frame.height
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [expanded]), .completed)
        let expandedTitleHeight = try verifyLongNextVisit(app)
        XCTAssertGreaterThanOrEqual(compactTitleHeight + 1, expandedTitleHeight)
        let action = UITestConditions.element(app, "overview-prepare-visit")
        _ = try XCTUnwrap(FormUITestConditions.reveal(action, in: app, scrollID: "navigation-route-scroll"))
        XCTAssertTrue(action.isHittable, action.debugDescription)
        action.tap()
        NavigationUITestConditions.route(app, markers: ["visit-day-questions"])
    }

    @MainActor
    private func verifyLongNextVisit(_ app: XCUIApplication) throws -> CGFloat {
        let title = UITestConditions.element(app, "overview-next-appointment-clinic")
        // A large title can span the viewport; require both ends in the actual reading lane.
        let scroll = UITestConditions.element(app, "navigation-route-scroll")
        XCTAssertTrue(FormUITestConditions.readingEdgesReachable(title, app: app, page: scroll, scroll: scroll))
        XCTAssertEqual(title.label, "합성 대학병원 심장내과 장기 추적 진료와 검사 결과 상담을 위한 통합 외래 진료센터")
        let card = UITestConditions.element(app, "overview-next-appointment")
        XCTAssertTrue(card.exists)
        XCTAssertGreaterThan(title.frame.height, 44)
        XCTAssertGreaterThanOrEqual(title.frame.minX, card.frame.minX - 1)
        XCTAssertLessThanOrEqual(title.frame.maxX, card.frame.maxX + 1)
        let schedule = UITestConditions.element(app, "overview-next-visit-time")
        _ = try XCTUnwrap(FormUITestConditions.reveal(schedule, in: app, scrollID: "navigation-route-scroll",
                                                      requireHittable: false))
        XCTAssertNotNil(schedule.label.range(of: #"\d{4}년 \d{1,2}월 \d{1,2}일.*10:15.*11:15"#, options: .regularExpression), schedule.label)
        let removedBanner = app.staticTexts.matching(NSPredicate(format: "label MATCHES %@", #"^\d{4}년 .* · 현지 시간 .+$"#))
        XCTAssertEqual(removedBanner.count, 0)
        XCTAssertEqual(app.buttons.matching(identifier: "overview-prepare-visit").count, 1)
        return title.frame.height
    }

    /// Recover the shared appointment read through Schedule and return to an empty Overview.
    @MainActor
    func testOverviewNextVisitShowsEmptyAfterScheduleRetry() throws {
        let app = XCUIApplication()
        defer { app.terminate() }
        app.launchArguments = [
            "-OROT_E2E_PROBE", "medical-appointment-app-navigation",
            "-OROT_HOME_APPOINTMENT_TIMING", "retry-empty",
            "-AppleLanguages", "(ko)", "-AppleLocale", "ko_KR",
        ]
        app.launch()
        try RoutesAppearanceUITestConditions.prepare(app)
        NavigationUITestConditions.route(app, markers: ["overview-title"])
        let failure = app.staticTexts["예약을 불러오지 못했어요. 다시 시도해 주세요."]
        XCTAssertTrue(failure.waitForAppearance(), app.debugDescription)
        XCTAssertFalse(UITestConditions.element(app, "overview-open-schedule").exists)
        XCTAssertFalse(UITestConditions.element(app, "overview-prepare-visit").exists)

        // Schedule is pushed from Records, so exercise its actual entry and back stack.
        try NavigationUITestConditions.openTab(app, "records", markers: ["records-title"])
        let schedule = UITestConditions.element(app, "records-open-schedule")
        _ = try XCTUnwrap(FormUITestConditions.reveal(schedule, in: app, scrollID: "navigation-route-scroll"))
        XCTAssertTrue(schedule.exists && schedule.isEnabled && schedule.isHittable, app.debugDescription)
        schedule.tap()
        NavigationUITestConditions.route(app, markers: ["schedule-retry"])
        let retry = UITestConditions.element(app, "schedule-retry")
        XCTAssertTrue(retry.exists && retry.isEnabled && retry.isHittable, app.debugDescription)
        retry.tap()
        NavigationUITestConditions.route(app, markers: ["calendar-title"])
        XCTAssertFalse(retry.exists)
        try NavigationUITestConditions.tapNavigation(app, "navigation-back")
        NavigationUITestConditions.route(app, markers: ["records-title"])

        try NavigationUITestConditions.openTab(app, "overview", markers: ["overview-title", "overview-open-schedule"])
        let emptyAction = UITestConditions.element(app, "overview-open-schedule")
        _ = try XCTUnwrap(FormUITestConditions.reveal(emptyAction, in: app, scrollID: "navigation-route-scroll"))
        XCTAssertFalse(failure.exists)
        XCTAssertFalse(UITestConditions.element(app, "overview-next-appointment-clinic").exists)
        XCTAssertFalse(UITestConditions.element(app, "overview-prepare-visit").exists)
        XCTAssertTrue(emptyAction.isHittable, app.debugDescription)
        emptyAction.tap()
        NavigationUITestConditions.route(app, markers: ["calendar-title"])
    }

    /// The plot and one exact selected measurement remain reachable at XXXL on both iPhone layouts.
    @MainActor
    func testHomeLargeTextChartValuesRemainReachable() throws {
        let app = XCUIApplication()
        defer { app.terminate() }
        app.launchArguments = [
            "-OROT_E2E_PROBE", "medical-appointment-app-navigation",
            "-OROT_HOME_APPOINTMENT_TIMING", "YES",
            "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL",
            "-UIUserInterfaceStyle", "Light",
            "-AppleLanguages", "(ko)", "-AppleLocale", "ko_KR",
        ]
        app.launch()
        try NavigationUITestConditions.openTab(app, "overview", markers: ["overview-title"])
        let navigation = try NavigationUITestConditions.navigationAction(app, "navigation-tab-overview")
        let homeScroll = UITestConditions.element(app, "navigation-route-scroll")
        let card = UITestConditions.element(app, "overview-metric-sleep")
        XCTAssertTrue(card.waitForAppearance())
        OverviewMetricScrollUITestConditions.revealCard(
            card, in: app, homeScroll: homeScroll, navigationOcclusion: navigation.toolbar,
        )
        XCTAssertTrue(card.exists && card.isHittable, card.debugDescription)
        OverviewMetricGeometryConditions.captureCard(card, in: app, testCase: self)
        let chart = UITestConditions.element(app, "overview-metric-chart-sleep")
        XCTAssertTrue(chart.exists, app.debugDescription)
        XCTAssertGreaterThan(chart.frame.height, 250, "Large text must retain space for the native plot")
        XCTAssertFalse(app.staticTexts["큰 글자에서는 아래 목록으로 값을 확인하세요."].exists)
        let scroll = homeScroll.scrollViews.firstMatch
        XCTAssertTrue(scroll.exists)
        let selected = UITestConditions.element(app, "overview-metric-chart-sleep-selected-point")
        UITestConditions.scrollTo(selected, in: scroll)
        XCTAssertTrue(selected.exists && selected.isHittable, selected.debugDescription)
        XCTAssertTrue(selected.label.contains("출처: 건강 기록"), selected.label)
        let dateCount = (try? NSRegularExpression(pattern: #"\d{4}-\d{2}-\d{2}"#))?
            .numberOfMatches(in: selected.label, range: NSRange(selected.label.startIndex..., in: selected.label)) ?? 0
        XCTAssertEqual(dateCount, 1, selected.label)
        let previous = UITestConditions.element(app, "overview-metric-chart-sleep-selected-point-previous")
        XCTAssertTrue(previous.exists && previous.isHittable, previous.debugDescription)
        let initialLabel = selected.label
        previous.tap()
        let changed = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in selected.label != initialLabel }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [changed]), .completed, selected.debugDescription)
        XCTAssertNotEqual(selected.label, initialLabel)
        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = "home-large-text-selected-chart-detail"
        screenshot.lifetime = .keepAlways
        add(screenshot)
    }

    /// Actual speech exposes provenance and both saved pressure values while the plot uses dark colors.
    @MainActor
    func testBloodPressureValuesAndDiastolicVoiceOver() throws {
        guard #available(iOS 27.0, *) else {
            XCTFail("The VoiceOver speech service requires iOS 27")
            return
        }
        let app = XCUIApplication()
        let voiceOver = VoiceOverTestSession()
        voiceOver.registerRestoration(in: self)
        try voiceOver.prepareForStandardInteraction()
        app.launchArguments = [
            "-OROT_TEST_SCENARIO", "blood-pressure-visual",
            "-UIUserInterfaceStyle", "Dark",
            "-AppleLanguages", "(ko)", "-AppleLocale", "ko_KR",
        ]
        app.launch()
        defer { app.terminate() }
        try NavigationUITestConditions.openTab(app, "records", markers: ["records-title"])
        try HealthRecordsBoundaryUITestConditions.tap(
            app, identifier: "records-open-health-library",
            owners: [.init(identifier: "navigation-route-scroll")], testCase: self,
        )
        try HealthRecordsBoundaryUITestConditions.tap(
            app, identifier: "health-record-filter-blood_pressure",
            owners: [.init(identifier: "health-records-scroll"), .init(identifier: "health-record-category-filter", horizontal: true)],
            testCase: self,
        )
        let chart = UITestConditions.element(app, "health-record-chart-blood_pressure")
        XCTAssertTrue(chart.waitForAppearance(), app.debugDescription)
        let scroll = UITestConditions.element(app, "health-records-scroll").scrollViews.firstMatch
        XCTAssertTrue(scroll.exists, app.debugDescription)
        UITestConditions.scrollTo(chart, in: scroll)
        XCTAssertTrue(chart.label.contains("2026년"), chart.label)
        XCTAssertTrue(chart.label.contains("121 mmHg"), chart.label)
        XCTAssertTrue(chart.label.contains("79 mmHg"), chart.label)
        XCTAssertTrue(chart.label.contains("디자인 검증용 데이터"), chart.label)
        let darkCapture = XCTAttachment(screenshot: app.screenshot())
        darkCapture.name = "blood-pressure-selected-chart-dark"
        darkCapture.lifetime = .keepAlways
        add(darkCapture)

        try voiceOver.assertSpeech(
            from: chart,
            expected: "121",
            forbiddenTerms: [],
            phase: "selected-systolic-value",
            testCase: self,
        )
        try voiceOver.assertSpeech(
            from: chart,
            expected: "79",
            forbiddenTerms: [],
            phase: "selected-diastolic-value",
            testCase: self,
        )

        try voiceOver.assertSpeech(
            from: chart,
            expected: "디자인 검증용 데이터",
            forbiddenTerms: [],
            phase: "selected-source",
            testCase: self,
        )

        let initialLabel = chart.label
        // An adjustable VoiceOver element changes with a one-finger downward swipe.
        chart.swipeDown()
        let changed = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in chart.label != initialLabel }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [changed]), .completed, chart.debugDescription)
        XCTAssertTrue(chart.label.contains("122 mmHg"), chart.label)
        XCTAssertTrue(chart.label.contains("78 mmHg"), chart.label)
        try voiceOver.assertSpeech(
            from: chart,
            expected: "122",
            forbiddenTerms: [],
            phase: "previous-selected-systolic-value",
            testCase: self,
        )
    }
}

extension HealthImportUITests {
    /// Prove the general pulse reached Records before checking whether it contributes to the workout chart.
    @MainActor
    func assertGeneralHeartRateDetail(_ app: XCUIApplication, bpm: Int) {
        tap(app, "health-record-filter-heart_rate")
        tap(app, "health-record-open-detail-heart_rate")
        NavigationUITestConditions.route(app, markers: ["health-records-detail-title"])
        let value = UITestConditions.element(app, "health-record-row-0-value")
        FormUITestConditions.reveal(value, in: app, scrollID: "health-records-detail-scroll", requireHittable: false)
        UITestConditions.value(value, equals: "\(bpm) count/min")
        tap(app, "navigation-back")
        NavigationUITestConditions.route(app, markers: ["health-records-title"])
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
    func assertWorkoutChartVoiceOver(_ chart: XCUIElement, fixtureLaunch: Date) throws {
        guard #available(iOS 27.0, *) else {
            XCTFail("The VoiceOver speech service requires iOS 27")
            return
        }
        let session = VoiceOverTestSession()
        session.registerRestoration(in: self)
        // Leave ordinary touch enabled for the empty-state relaunch, even if an assertion fails.
        defer { try? session.prepareForStandardInteraction() }
        try session.assertSpeech(from: chart, expected: "운동 심박수", forbiddenTerms: [], phase: "workout-chart-focus", testCase: self)

        // Decrement starts at the newest calendar slot. The range fixture is two UTC days old,
        // so local date boundaries can place up to three missing slots before it.
        let range = "최저 90 BPM, 최고 150 BPM, 평균 120 BPM"
        for _ in 0 ..< 4 where !chart.label.contains(range) || chart.label.contains("측정되지 않음") {
            let previous = chart.label
            chart.swipeDown()
            let changed = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in chart.label != previous }, object: nil)
            XCTAssertEqual(UITestConditions.wait(for: [changed]), .completed, chart.debugDescription)
        }
        XCTAssertTrue(chart.label.contains(range), chart.label)
        XCTAssertFalse(chart.label.contains("측정되지 않음"), chart.label)
        // The fixture's range belongs to UTC noon two days before launch. Records bins it in the device's time zone.
        let utcMidnight = floor(fixtureLaunch.timeIntervalSince1970 / 86400) * 86400
        let rangeInstant = Date(timeIntervalSince1970: utcMidnight - 2 * 86400 + 43200)
        let day = ISO8601DateFormatter()
        day.formatOptions = [.withFullDate]
        day.timeZone = .current
        let expected = "\(day.string(from: rangeInstant)) · 운동 심박수 · \(range)"
        try session.assertSpeech(from: chart, expected: expected, forbiddenTerms: ["195"], phase: "workout-chart-selected-range", testCase: self)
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
