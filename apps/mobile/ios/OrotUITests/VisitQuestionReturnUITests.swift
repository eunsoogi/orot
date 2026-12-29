import XCTest

extension VisitQuestionConsentUITests {
    /// The save runs on the app's encrypted database, whose native protection number moves when the app is left.
    /// Only the generated questions are synthetic. A refused save ends the wait at once and names its error.
    @MainActor
    func testQuestionsAreSavedAfterTheAppIsLeftAndReopened() throws {
        UITestConditions.waitLimit = .seconds(120)
        defer { UITestConditions.waitLimit = nil }
        let app = XCUIApplication()
        defer { app.terminate() }
        app.launchArguments = [
            "-OROT_TEST_PROFILE", "next-visit-questions", "-OROT_VISIT_QUESTION_PERSISTENCE", "synthetic",
            "-OROT_VISIT_QUESTION_SAVE", "app",
        ]
        app.launch()
        XCTAssertTrue(FixtureSetupUITestConditions.appears(UITestConditions.element(app, "visit-persistence-ready"), in: app), app.debugDescription)
        XCTAssertTrue(FixtureSetupUITestConditions.appears(UITestConditions.element(app, "next-visit-saved-empty"), in: app), app.debugDescription)
        let process = UITestConditions.text(UITestConditions.element(app, "visit-persistence-process"))
        XCTAssertFalse(process.isEmpty)
        let generate = UITestConditions.element(app, "next-visit-generate")
        _ = try XCTUnwrap(FormUITestConditions.reveal(generate, in: app, scrollID: "next-visit-questions-scroll"))
        XCTAssertTrue(generate.isHittable)
        generate.tap()
        let draft = UITestConditions.element(app, "next-visit-question-text-0")
        XCTAssertTrue(FixtureSetupUITestConditions.appears(draft, in: app), app.debugDescription)
        let question = try XCTUnwrap(draft.value as? String)
        XCTAssertFalse(question.isEmpty)

        XCUIDevice.shared.press(.home)
        XCTAssertTrue(FixtureSetupUITestConditions.wait(in: app, on: [app]) {
            app.state == .runningBackground || app.state == .runningBackgroundSuspended
        }, "The app did not reach the background")
        app.activate()
        XCTAssertTrue(FixtureSetupUITestConditions.wait(in: app, on: [app]) { app.state == .runningForeground })
        XCTAssertEqual(UITestConditions.text(UITestConditions.element(app, "visit-persistence-process")), process)
        XCTAssertEqual(draft.value as? String, question)

        let save = UITestConditions.element(app, "next-visit-review-save")
        _ = try XCTUnwrap(FormUITestConditions.reveal(save, in: app, scrollID: "next-visit-questions-scroll"))
        XCTAssertTrue(save.isHittable)
        save.tap()
        XCTAssertTrue(FixtureSetupUITestConditions.appears(UITestConditions.element(app, "next-visit-saved-list"), in: app), app.debugDescription)
        let snapshot = UITestConditions.element(app, "visit-persistence-snapshot")
        XCTAssertTrue(FixtureSetupUITestConditions.wait(in: app, on: [snapshot]) {
            UITestConditions.text(snapshot).hasPrefix("[\"")
        }, app.debugDescription)
        XCTAssertEqual(UITestConditions.text(UITestConditions.element(app, "visit-persistence-process")), process)
    }
}
