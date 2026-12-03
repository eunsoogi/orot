import XCTest

final class VisitPreparationUITests: OrotFailFastTestCase {
    /// Uses the normal schedule route and verifies an edited note after an app restart.
    @MainActor
    func testVisitPreparationNotePersistsForSelectedAppointment() throws {
        let app = XCUIApplication()
        let session = UUID().uuidString
        let clinic = "Synthetic preparation clinic"
        let note = "Synthetic visit follow-up"
        defer { UITestConditions.terminateStandaloneApp(app) }
        try ReminderJourneyForm.start(app, session: session, large: true)
        let id = try ReminderJourneyForm.create(app, clinic: clinic, start: ReminderJourneyForm.time(minutesAhead: 120))
        ReminderJourneyForm.tap(app, "appointment-open-preparation")
        func preparationAction(_ identifier: String) -> XCUIElement {
            let control = UITestConditions.element(app, identifier)
            XCTAssertTrue(UITestConditions.exists(control))
            FormUITestConditions.reveal(control, in: app, scrollID: "navigation-route-scroll")
            XCTAssertTrue(control.isHittable)
            return control
        }
        preparationAction("visit-preparation-edit").tap()
        let input = app.textViews["visit-preparation-note"]
        XCTAssertTrue(UITestConditions.exists(input))
        FormUITestConditions.reveal(input, in: app, scrollID: "navigation-route-scroll")
        XCTAssertTrue(input.isHittable)
        input.tap()
        input.typeText(note)
        preparationAction("visit-preparation-save").tap()
        XCTAssertTrue(UITestConditions.exists(app.staticTexts[note]))
        app.terminate()
        try ReminderJourneyForm.start(app, session: session, large: true)
        ReminderJourneyForm.tap(app, "appointment-select-\(id)")
        ReminderJourneyForm.tap(app, "appointment-open-preparation")
        let restored = app.staticTexts[note]
        XCTAssertTrue(UITestConditions.exists(restored))
        FormUITestConditions.reveal(restored, in: app, scrollID: "navigation-route-scroll")
        XCTAssertTrue(restored.isHittable)
    }
}
