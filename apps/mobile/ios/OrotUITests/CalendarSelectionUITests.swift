import XCTest

/// The native fixture never reads EventKit. This journey proves explicit selection, layout and local confirmation only.
final class CalendarSelectionUITests: OrotFailFastTestCase {
    override func setUp() {
        super.setUp()
        continueAfterFailure = false
    }

    @MainActor
    func testOnlyTheSelectedSyntheticEventIsConfirmedFromTheScheduleTab() throws {
        let app = XCUIApplication()
        defer { app.terminate() }
        // Match the expected Calendar labels while keeping the source event's zone distinct.
        app.launchArguments = ["-OROT_TEST_SCENARIO", "calendar", "-OROT_CALENDAR_PROBE", "synthetic", "-OROT_CALENDAR_DENSE_DAY", "YES", "-AppleLanguages", "(ko)", "-AppleLocale", "ko_KR", "-AppleTimeZone", "UTC"]
        app.launch()
        try openScheduleFromFreshFixture(app)
        XCTAssertFalse(UITestConditions.element(app, "calendar-connect").exists)
        UITestConditions.value(UITestConditions.element(app, "calendar-title"), equals: "일정")
        // Records pushes Schedule onto the stack. Find the scene that owns its calendar, independent of stack order.
        let scheduleScenes = app.descendants(matching: .any)
            .matching(NSPredicate(format: "identifier BEGINSWITH %@", "navigation-route-scene-"))
            .containing(.any, identifier: "schedule-continuous-route")
            .containing(.any, identifier: "calendar-title")
        let matchingScenes = scheduleScenes.allElementsBoundByIndex
        XCTAssertEqual(matchingScenes.count, 1, app.debugDescription)
        let scene = try XCTUnwrap(matchingScenes.first, app.debugDescription)
        XCTAssertTrue(scene.exists && !scene.frame.isEmpty && scene.frame.intersects(app.frame), app.debugDescription)
        let back = try NavigationUITestConditions.navigationAction(app, "navigation-back")
        XCTAssertTrue(back.control.isEnabled && back.control.isHittable, app.debugDescription)
        for identifier in ["calendar-screen", "calendar-title"] {
            let target = scene.descendants(matching: .any).matching(identifier: identifier).firstMatch
            XCTAssertTrue(target.exists && !target.frame.isEmpty)
            XCTAssertGreaterThanOrEqual(target.frame.minY - scene.frame.minY, 44)
        }
        capture(app, "calendar-top-safe-area")
        XCTAssertFalse(UITestConditions.element(app, "appointment-add").exists)
        XCTAssertFalse(UITestConditions.element(app, "calendar-connect").exists)
        let month = UITestConditions.element(app, "calendar-month-title")
        let loadedFixtureMonth = XCTNSPredicateExpectation(
            predicate: NSPredicate(format: "label == %@", "2035년 6월"),
            object: month,
        )
        XCTAssertEqual(XCTWaiter.wait(for: [loadedFixtureMonth], timeout: 5), .completed, app.debugDescription)
        UITestConditions.value(month, equals: "2035년 6월")
        FormUITestConditions.reveal(month, in: app, scrollID: "calendar-screen")
        let day = UITestConditions.element(app, "calendar-day-2035-06-02")
        UITestConditions.value(day, equals: "2035년 6월 2일, 합성 외래 방문, 합성 후속 방문, 합성 세 번째 일정, 일정 1개 더 있음")
        capture(app, "calendar-seven-column-grid")
        tap(app, "schedule-event-bar-2035-06-02-calendar-synthetic-clinic")
        let candidate = UITestConditions.element(app, "calendar-candidate-calendar-synthetic-clinic")
        XCTAssertTrue(candidate.waitForAppearance(), app.debugDescription)
        XCTAssertFalse(UITestConditions.element(app, "calendar-candidate-calendar-synthetic-unrelated").exists)
        XCTAssertTrue(candidate.isHittable, app.debugDescription)
        XCTAssertGreaterThanOrEqual(candidate.frame.width, 44, app.debugDescription)
        XCTAssertGreaterThanOrEqual(candidate.frame.height, 44, app.debugDescription)
        tap(app, "calendar-candidate-calendar-synthetic-clinic")
        let selectedBar = UITestConditions.element(app, "schedule-event-bar-2035-06-02-calendar-synthetic-clinic")
        XCTAssertTrue(selectedBar.waitForAppearance(), app.debugDescription)
        XCTAssertTrue(selectedBar.isSelected, app.debugDescription)
        capture(app, "calendar-selected-candidate-action")
        tap(app, "calendar-confirm-selected")
        let confirmation = UITestConditions.element(app, "calendar-confirm-selected")
        let absent = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in !confirmation.exists }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [absent]), .completed, app.debugDescription)
        XCTAssertFalse(UITestConditions.element(app, "schedule-next-visit-summary").exists)
        XCTAssertTrue(selectedBar.waitForAppearance(), app.debugDescription)
        XCTAssertTrue(selectedBar.isSelected, app.debugDescription)
        capture(app, "calendar-selected-appointment")

        // The date-specific overflow remains reachable without changing the saved visit.
        let overflow = app.buttons.matching(identifier: "schedule-date-event-overflow")
            .matching(NSPredicate(format: "label BEGINSWITH %@", "2035년 6월 2일, 일정 ")).firstMatch
        XCTAssertTrue(overflow.waitForAppearance(), app.debugDescription)
        FormUITestConditions.reveal(overflow, in: app, scrollID: "calendar-screen")
        XCTAssertTrue(overflow.isHittable, app.debugDescription)
        overflow.tap()
        let followup = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "합성 후속 방문,")).firstMatch
        XCTAssertTrue(followup.waitForAppearance(), app.debugDescription)
        followup.tap()
        let detailTime = UITestConditions.element(app, "schedule-event-detail-time")
        UITestConditions.value(detailTime, equals: "2035년 6월 2일 11:00–12:00 · Asia/Seoul")
        XCTAssertFalse(UITestConditions.element(app, "calendar-confirm-selected").exists)
        let close = UITestConditions.element(app, "schedule-event-sheet-close")
        XCTAssertTrue(close.waitForAppearance(), app.debugDescription)
        close.tap()
        XCTAssertTrue(selectedBar.isSelected, app.debugDescription)

        XCTAssertTrue(overflow.waitForAppearance(), app.debugDescription)
        overflow.tap()
        XCTAssertTrue(followup.waitForAppearance(), app.debugDescription)
        followup.tap()
        let followupCandidate = UITestConditions.element(app, "calendar-candidate-calendar-synthetic-followup")
        XCTAssertTrue(followupCandidate.waitForAppearance(), app.debugDescription)
        followupCandidate.tap()
        XCTAssertTrue(UITestConditions.element(app, "calendar-confirm-selected").waitForAppearance(), app.debugDescription)
        let draftBar = UITestConditions.element(app, "schedule-event-bar-2035-06-02-calendar-synthetic-followup")
        XCTAssertTrue(draftBar.waitForAppearance(), app.debugDescription)
        XCTAssertTrue(draftBar.isSelected, app.debugDescription)
    }

    @MainActor
    private func openScheduleFromFreshFixture(_ app: XCUIApplication) throws {
        // Save only a neutral appearance through the stock editor after fixture reset.
        let onboarding = UITestConditions.element(app, "assistant-appearance-scroll")
        let conversation = UITestConditions.element(app, "rag-conversation-screen")
        let disabled = UITestConditions.element(app, "calendar-probe-disabled")
        let startup = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            onboarding.exists || conversation.exists || disabled.exists
        }, object: nil)
        XCTAssertEqual(XCTWaiter.wait(for: [startup], timeout: 20), .completed, app.debugDescription)
        XCTAssertFalse(disabled.exists, "The synthetic Calendar bridge must be available")
        if onboarding.exists {
            let neutral = UITestConditions.element(app, "assistant-appearance-avatar-neutral")
            let save = UITestConditions.element(app, "assistant-appearance-save")
            XCTAssertTrue(neutral.isHittable, app.debugDescription)
            neutral.tap()
            _ = try XCTUnwrap(FormUITestConditions.reveal(save, in: app, scrollID: "assistant-appearance-scroll"))
            XCTAssertTrue(save.isEnabled && save.isHittable, app.debugDescription)
            save.tap()
        }
        XCTAssertTrue(conversation.waitForExistence(timeout: 20), app.debugDescription)

        let records = app.buttons["navigation-tab-records"]
        let more = app.buttons["navigation-page-action-overflow"]
        let rail = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in records.exists || more.exists }, object: nil)
        XCTAssertEqual(XCTWaiter.wait(for: [rail], timeout: 10), .completed, app.debugDescription)
        if try !NavigationPageActionUITestConditions.openOverflowTab(app, tab: "records") {
            try NavigationUITestConditions.tapNavigation(app, "navigation-tab-records")
        }
        let schedule = UITestConditions.element(app, "records-open-schedule")
        XCTAssertTrue(schedule.waitForExistence(timeout: 15), app.debugDescription)
        _ = try XCTUnwrap(FormUITestConditions.reveal(schedule, in: app, scrollID: "navigation-route-scroll"))
        XCTAssertTrue(schedule.isEnabled && schedule.isHittable, app.debugDescription)
        schedule.tap()
        XCTAssertTrue(UITestConditions.element(app, "calendar-title").waitForExistence(timeout: 15), app.debugDescription)
    }

    @MainActor
    private func tap(_ app: XCUIApplication, _ identifier: String) {
        let target = UITestConditions.element(app, identifier)
        XCTAssertTrue(target.waitForAppearance(), app.debugDescription)
        FormUITestConditions.reveal(target, in: app, scrollID: "calendar-screen")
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
