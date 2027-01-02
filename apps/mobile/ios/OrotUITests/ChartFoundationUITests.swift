import XCTest

/// Exercises the synthetic shared chart through native touch and actual VoiceOver speech.
final class ChartFoundationUITests: OrotFailFastTestCase {
    /// Confirms actual app chart touch after property updates, restoration, and remount.
    @MainActor
    func testChartPropertyUpdatesAndRemount() throws {
        let app = XCUIApplication()
        app.launchArguments = ["-OROT_TEST_SCENARIO", "chart-property-foundation"]
        app.launch()
        defer { UITestConditions.terminateStandaloneApp(app) }
        let toggle = app.buttons["변경 및 복원"]
        let remount = app.buttons["다시 생성"]
        XCTAssertTrue(toggle.exists && toggle.isHittable)
        toggle.tap()
        XCTAssertTrue(app.staticTexts["상태: 변경 / 적중: 0"].exists)
        let canvas = app.otherElements["chart-property-foundation"]
        XCTAssertTrue(canvas.exists && canvas.isHittable, canvas.debugDescription)
        func tapCurrentMark() throws {
            let target = app.staticTexts["chart-property-target"]
            let values = target.label.split(separator: ",").compactMap { Double($0) }
            XCTAssertEqual(values.count, 2, target.label)
            let x = try XCTUnwrap(values.first)
            let y = try XCTUnwrap(values.last)
            XCTAssertTrue((0 ..< Double(canvas.frame.width)).contains(x))
            XCTAssertTrue((0 ..< Double(canvas.frame.height)).contains(y))
            canvas.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: x, dy: y)).tap()
        }
        try tapCurrentMark()
        XCTAssertTrue(app.staticTexts["상태: 변경 / 적중: 1"].exists)
        XCTAssertTrue(app.staticTexts["선택: 2035-01-01"].exists)
        toggle.tap()
        XCTAssertTrue(app.staticTexts["상태: 기본 / 적중: 1"].exists)
        try tapCurrentMark()
        XCTAssertTrue(app.staticTexts["상태: 기본 / 적중: 2"].exists)
        remount.tap()
        XCTAssertTrue(app.staticTexts["상태: 기본 / 적중: 2"].exists)
        try tapCurrentMark()
        XCTAssertTrue(app.staticTexts["상태: 기본 / 적중: 3"].exists)
        XCTAssertTrue(app.staticTexts["선택: 2035-01-01"].exists)
    }

    @MainActor
    func testDenseChartPagesAndVoiceOverValues() throws {
        guard #available(iOS 27.0, *) else {
            XCTFail("This test requires the iOS 27 VoiceOver service")
            return
        }
        let app = XCUIApplication()
        let voiceOver = VoiceOverTestSession()
        voiceOver.registerRestoration(in: self)
        try voiceOver.prepareForStandardInteraction()
        app.launchArguments = ["-OROT_TEST_SCENARIO", "chart-foundation"]
        app.launch()
        defer { UITestConditions.terminateStandaloneApp(app) }

        let scroll = app.scrollViews.firstMatch
        let selected = UITestConditions.element(app, "synthetic-pressure-chart-selected-point")
        let previous = UITestConditions.element(app, "synthetic-pressure-chart-selected-point-previous")
        UITestConditions.scrollTo(previous, in: scroll)
        for _ in 0 ..< 3 {
            XCTAssertTrue(previous.exists && previous.isHittable, previous.debugDescription)
            previous.tap()
        }
        XCTAssertTrue(selected.label.contains("120 mmHg"), selected.label)
        XCTAssertTrue(selected.label.contains("80 mmHg"), selected.label)
        try voiceOver.assertSpeech(from: selected, expected: "120", forbiddenTerms: [], phase: "selected-systolic-value", testCase: self)
        try voiceOver.assertSpeech(from: selected, expected: "80", forbiddenTerms: [], phase: "selected-diastolic-value", testCase: self)
        try voiceOver.prepareForStandardInteraction()
        verifyDenseChartPages(in: app)
    }

    /// Preserve the paging and outlier oracle when the host cannot return VoiceOver speech.
    @MainActor
    func testDenseChartPagesKeepOutlierReachable() {
        let app = XCUIApplication()
        app.launchArguments = ["-OROT_TEST_SCENARIO", "chart-foundation"]
        app.launch()
        defer { UITestConditions.terminateStandaloneApp(app) }
        verifyDenseChartPages(in: app)
    }

    @MainActor
    private func verifyDenseChartPages(in app: XCUIApplication) {
        let scroll = app.scrollViews.firstMatch
        let next = UITestConditions.element(app, "dense-health-chart-next")
        UITestConditions.scrollTo(next, in: scroll)
        XCTAssertTrue(next.exists && next.isHittable, next.debugDescription)
        guard next.exists, next.isHittable else { return }
        let page = UITestConditions.element(app, "dense-health-chart-page")
        XCTAssertEqual(page.label, "1 / 3쪽")
        let started = Date()
        next.tap()
        // React commits the page update after the native tap returns.
        UITestConditions.value(page, equals: "2 / 3쪽")
        print("CHART_PAGE_TAP_SECONDS \(Date().timeIntervalSince(started))")
        XCTAssertTrue(next.exists && next.isHittable, next.debugDescription)
        next.tap()
        UITestConditions.value(page, equals: "3 / 3쪽")

        let selected = UITestConditions.element(app, "dense-health-chart-selected-point")
        UITestConditions.scrollTo(selected, in: scroll)
        XCTAssertTrue(selected.exists && selected.isHittable, selected.debugDescription)
        XCTAssertTrue(selected.label.contains("199회/분"), selected.label)
    }
}
