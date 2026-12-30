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
        expectValue(UITestConditions.element(app, "calendar-title"), equals: "일정")
        // The route marker is a sibling of the pinned header and list in AX. Resolve their common window by independent markers.
        let back = try NavigationUITestConditions.backPresentation(app)
        let window = try FormWindowOwnership.resolveStage(app, observed: nil, required: [
            "navigation-visible-viewport", "schedule-continuous-route", "calendar-screen", "calendar-title",
            back.action?.control.identifier ?? back.surface.identifier,
        ])
        let viewport = window.descendants(matching: .any).matching(identifier: "navigation-visible-viewport").firstMatch.frame
        let route = window.descendants(matching: .any).matching(identifier: "schedule-continuous-route").firstMatch.frame
        XCTAssertFalse(viewport.isEmpty || route.isEmpty, app.debugDescription)
        XCTAssertTrue(viewport.contains(route), app.debugDescription)
        if let action = back.action {
            XCTAssertTrue(action.control.isEnabled && action.control.isHittable, app.debugDescription)
        }
        for identifier in ["calendar-screen", "calendar-title"] {
            let target = window.descendants(matching: .any).matching(identifier: identifier).firstMatch
            let frame = target.frame
            XCTAssertTrue(target.exists && !frame.isEmpty && route.contains(frame), app.debugDescription)
            // The route starts below the top safe area; measure total clearance once from the shared viewport.
            XCTAssertGreaterThanOrEqual(frame.minY - viewport.minY, 44)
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
        expectValue(month, equals: "2035년 6월")
        FormUITestConditions.reveal(month, in: app, scrollID: "calendar-screen")
        let day = UITestConditions.element(app, "calendar-day-2035-06-02")
        expectValue(day, equals: "2035년 6월 2일, 합성 외래 방문, 합성 후속 방문, 합성 세 번째 일정, 일정 1개 더 있음")
        capture(app, "calendar-seven-column-grid")
        try tapClinicEvent(app, in: window)
        let candidate = app.buttons["calendar-candidate-calendar-synthetic-clinic"]
        XCTAssertTrue(candidate.waitForExistence(timeout: 15), app.debugDescription)
        XCTAssertFalse(UITestConditions.element(app, "calendar-candidate-calendar-synthetic-unrelated").exists)
        XCTAssertTrue(candidate.isHittable, app.debugDescription)
        XCTAssertGreaterThanOrEqual(candidate.frame.width, 44, app.debugDescription)
        XCTAssertGreaterThanOrEqual(candidate.frame.height, 44, app.debugDescription)
        // The detail action belongs to the modal. The background calendar cannot reveal it.
        candidate.tap()
        let selectedBar = UITestConditions.element(app, "schedule-event-bar-2035-06-02-calendar-synthetic-clinic")
        XCTAssertTrue(selectedBar.waitForExistence(timeout: 15), app.debugDescription)
        XCTAssertTrue(selectedBar.isSelected, app.debugDescription)
        capture(app, "calendar-selected-candidate-action")
        // The draft panel is a sibling of the calendar scroll area and stays fixed while it scrolls.
        let panel = UITestConditions.element(app, "calendar-selection")
        let confirmation = window.buttons["calendar-confirm-selected"]
        XCTAssertTrue(confirmation.waitForExistence(timeout: 15), app.debugDescription)
        XCTAssertTrue(panel.exists, app.debugDescription)
        let confirmationFrame = confirmation.frame
        XCTAssertFalse(confirmationFrame.isEmpty, app.debugDescription)
        XCTAssertTrue(panel.frame.contains(confirmationFrame), app.debugDescription)
        XCTAssertTrue(window.frame.contains(confirmationFrame), app.debugDescription)
        XCTAssertTrue(confirmation.isEnabled && confirmation.isHittable, app.debugDescription)
        confirmation.tap()
        let absent = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in !confirmation.exists }, object: nil)
        XCTAssertEqual(XCTWaiter.wait(for: [absent], timeout: 15), .completed, app.debugDescription)
        XCTAssertFalse(UITestConditions.element(app, "schedule-next-visit-summary").exists)
        XCTAssertTrue(selectedBar.waitForExistence(timeout: 15), app.debugDescription)
        XCTAssertTrue(selectedBar.isSelected, app.debugDescription)
        capture(app, "calendar-selected-appointment")

        // The fourth event exceeds even the expanded grid's three inline slots.
        let overflowEventID = "calendar-synthetic-fourth"
        let draftBar = UITestConditions.element(app, "schedule-event-bar-2035-06-02-\(overflowEventID)")
        XCTAssertFalse(draftBar.exists, app.debugDescription)
        let overflow = app.buttons.matching(identifier: "schedule-date-event-overflow")
            .matching(NSPredicate(format: "label BEGINSWITH %@", "2035년 6월 2일, 일정 ")).firstMatch
        XCTAssertTrue(overflow.waitForExistence(timeout: 15), app.debugDescription)
        FormUITestConditions.reveal(overflow, in: app, scrollID: "calendar-screen")
        XCTAssertTrue(overflow.isHittable, app.debugDescription)
        overflow.tap()
        let overflowRow = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "합성 네 번째 일정,")).firstMatch
        XCTAssertTrue(overflowRow.waitForExistence(timeout: 15), app.debugDescription)
        XCTAssertTrue(overflowRow.isHittable, app.debugDescription)
        overflowRow.tap()
        let detailTime = UITestConditions.element(app, "schedule-event-detail-time")
        expectValue(detailTime, equals: "2035년 6월 2일 15:00–16:00 Asia/Seoul")
        XCTAssertFalse(UITestConditions.element(app, "calendar-confirm-selected").exists)
        capture(app, "calendar-overflow-event-detail")
        let close = UITestConditions.element(app, "schedule-event-sheet-close")
        XCTAssertTrue(close.waitForExistence(timeout: 15), app.debugDescription)
        XCTAssertTrue(close.isHittable, app.debugDescription)
        close.tap()
        let sheetDismissed = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in !detailTime.exists }, object: nil)
        XCTAssertEqual(XCTWaiter.wait(for: [sheetDismissed], timeout: 15), .completed, app.debugDescription)
        XCTAssertTrue(selectedBar.waitForExistence(timeout: 15), app.debugDescription)
        XCTAssertTrue(selectedBar.isSelected, app.debugDescription)
        XCTAssertFalse(confirmation.exists, app.debugDescription)

        XCTAssertTrue(overflow.waitForExistence(timeout: 15), app.debugDescription)
        XCTAssertTrue(overflow.isHittable, app.debugDescription)
        overflow.tap()
        XCTAssertTrue(overflowRow.waitForExistence(timeout: 15), app.debugDescription)
        XCTAssertTrue(overflowRow.isHittable, app.debugDescription)
        overflowRow.tap()
        let overflowCandidate = UITestConditions.element(app, "calendar-candidate-\(overflowEventID)")
        XCTAssertTrue(overflowCandidate.waitForExistence(timeout: 15), app.debugDescription)
        XCTAssertTrue(overflowCandidate.isHittable, app.debugDescription)
        overflowCandidate.tap()
        XCTAssertTrue(confirmation.waitForExistence(timeout: 15), app.debugDescription)
        expectValue(UITestConditions.element(app, "calendar-selected-event-title"), equals: "합성 네 번째 일정")
        XCTAssertTrue(draftBar.waitForExistence(timeout: 15), app.debugDescription)
        XCTAssertTrue(draftBar.isSelected, app.debugDescription)
        capture(app, "calendar-overflow-unsaved-draft")
    }

    @MainActor
    private func tapClinicEvent(_ app: XCUIApplication, in window: XCUIElement) throws {
        let buttons = window.buttons.matching(identifier: "schedule-event-bar-2035-06-02-calendar-synthetic-clinic")
        XCTAssertTrue(buttons.firstMatch.waitForExistence(timeout: 15), app.debugDescription)
        XCTAssertEqual(buttons.count, 1, app.debugDescription)
        let clinic = buttons.firstMatch
        let scroll = UITestConditions.element(app, "calendar-screen")
        let weekdays = UITestConditions.element(app, "schedule-pinned-weekdays")
        XCTAssertTrue(weekdays.exists, app.debugDescription)
        let frame = clinic.frame
        let weekdaysFrame = weekdays.frame
        let viewport = FormUITestConditions.unobstructedScrollFrame(
            scroll.frame.intersection(window.frame), target: frame, in: app, excluding: clinic.identifier,
        )
        let dateKeys = (27 ... 31).map { "2035-05-\($0)" } + ["2035-06-01", "2035-06-02"]
        let dates = dateKeys.map { key in
            let date = window.buttons["calendar-day-\(key)"]
            return "\(key): \(date.exists ? String(describing: date.frame) : "missing")"
        }
        let hittable = clinic.isHittable
        let attachment = XCTAttachment(string: """
        viewport=\(viewport)
        pinned weekdays=\(weekdaysFrame)
        clinic=\(frame), hittable=\(hittable)
        clinic week: \(dates.joined(separator: ", "))
        """)
        attachment.name = "calendar-clinic-before-reveal"
        attachment.lifetime = .keepAlways
        add(attachment)
        // Scroll only when position can explain the missed hit. Preserve the stationary failure otherwise.
        if !viewport.contains(frame) || frame.minY < weekdaysFrame.maxY {
            _ = try XCTUnwrap(FormUITestConditions.reveal(clinic, in: app, scroll: scroll))
        }
        XCTAssertTrue(clinic.isHittable, app.debugDescription)
        clinic.tap()
    }

    @MainActor
    private func openScheduleFromFreshFixture(_ app: XCUIApplication) throws {
        // Save only a neutral appearance through the stock editor after fixture reset.
        let onboarding = UITestConditions.element(app, "assistant-appearance-scroll")
        let conversation = UITestConditions.element(app, "rag-conversation-screen")
        let disabled = UITestConditions.element(app, "calendar-probe-disabled")
        FirstRunOnboardingUITestConditions.passWelcome(app, untilAnyOf: [onboarding, conversation, disabled])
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
            FirstRunOnboardingUITestConditions.skipRecordSync(app, before: conversation)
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
    private func expectValue(_ element: XCUIElement, equals expected: String, file: StaticString = #filePath, line: UInt = #line) {
        // A missing fixture label should fail the journey. Either native AX field can carry the rendered text.
        var last: String?
        let matches = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            guard let snapshot = try? element.snapshot() else { return false }
            let value = snapshot.value as? String
            last = "label=\(snapshot.label), value=\(value ?? "nil")"
            return snapshot.label == expected || value == expected
        }, object: nil)
        XCTAssertEqual(XCTWaiter.wait(for: [matches], timeout: 15), .completed,
                       "Expected \(expected). Last observation: \(last ?? "unavailable")", file: file, line: line)
    }

    @MainActor
    private func capture(_ app: XCUIApplication, _ name: String) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
