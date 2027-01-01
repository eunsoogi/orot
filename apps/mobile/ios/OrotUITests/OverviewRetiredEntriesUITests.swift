import XCTest

final class OverviewRetiredEntriesUITests: OrotFailFastTestCase {
    /// The supported hosts expose the remaining visit and Records actions at accessibility text sizes.
    @MainActor
    func testRetiredEntriesStayAbsentFromOverviewRecordsAndSchedule() throws {
        let app = XCUIApplication()
        let clinic = "Synthetic Overview clinic"
        defer { UITestConditions.terminateStandaloneApp(app) }
        try ReminderJourneyForm.start(app, session: UUID().uuidString, large: true)
        let id = try ReminderJourneyForm.create(app, clinic: clinic, start: ReminderJourneyForm.time(minutesAhead: 120))

        let appointment = UITestConditions.element(app, "appointment-clinic-\(id)")
        XCTAssertTrue(appointment.waitForAppearance(), app.debugDescription)
        XCTAssertFalse(UITestConditions.element(app, "appointment-open-preparation").exists)
        try NavigationUITestConditions.tapNavigation(app, "navigation-back")
        NavigationUITestConditions.route(app, markers: ["calendar-title"])
        try NavigationUITestConditions.tapNavigation(app, "navigation-back")
        NavigationUITestConditions.route(app, markers: NavigationUITestConditions.recordsMarkers)
        try NavigationUITestConditions.openTab(app, "overview", markers: ["overview-title", "overview-next-appointment-clinic"])
        let nextVisit = UITestConditions.element(app, "overview-next-appointment-clinic")
        XCTAssertTrue(FormUITestConditions.readingEdgesReachable(
            nextVisit, app: app, page: UITestConditions.element(app, "navigation-route-scroll"),
            scroll: UITestConditions.element(app, "navigation-route-scroll"),
        ))
        XCTAssertEqual(nextVisit.label, clinic)
        for id in ["overview-quick-actions", "overview-prepare-visit", "visit-day-questions"] {
            XCTAssertFalse(UITestConditions.element(app, id).exists, app.debugDescription)
        }
        for label in ["진료 준비하기", "최근 건강 기록 보기", "건강 질문하기"] {
            XCTAssertFalse(app.buttons[label].exists, app.debugDescription)
        }

        try NavigationUITestConditions.openTab(app, "records", markers: ["records-title"])
        XCTAssertFalse(UITestConditions.element(app, "records-recent-view-all").exists)
        let schedule = app.buttons["records-open-schedule"]
        _ = try XCTUnwrap(FormUITestConditions.reveal(schedule, in: app, scrollID: "navigation-route-scroll"))
        XCTAssertTrue(schedule.isHittable && schedule.isEnabled)
        schedule.tap()
        let appointments = UITestConditions.element(app, "schedule-open-appointments")
        XCTAssertTrue(appointments.waitForAppearance(), app.debugDescription)
        XCTAssertFalse(UITestConditions.element(app, "appointment-preparation").exists)
    }
}
