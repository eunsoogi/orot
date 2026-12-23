import XCTest

/// Delete keeps its place on real screens while the number of page actions changes.
/// The probe shows the production pages with synthetic data and never deletes anything.
@MainActor
final class PageActionDeletePlaceUITests: OrotFailFastTestCase {
    private let control = "page-action-places-control"
    private let start = "encounter-start"
    private let save = "encounter-save"
    private let deny = "encounter-deny"
    private let export = "recording-export-menu"
    private let recordingDelete = "saved-recording-detail-delete"
    private let close = "diet-export-cancel"
    private let share = "diet-export-execute"
    private let dietDelete = "diet-export-delete"

    func testDeleteKeepsItsPlaceOnAnOrdinaryIPhone() throws {
        continueAfterFailure = false
        let app = XCUIApplication()
        defer { UITestConditions.terminateStandaloneApp(app) }
        // The top row of the app at full width.
        let header = recording(app, launch: ["-OROT_PAGE_ACTIONS", "recording"])
        try walkReview(header, loading: true)
        header.assertSteadyDelete(testCase: self)

        // Three actions fit the 320pt bottom row and four do not.
        let row = recording(app, launch: ["-OROT_PAGE_ACTIONS", "recording", "-OROT_PAGE_ACTIONS_LANE", "narrow"], lane: 320)
        try walkReview(row, loading: true)
        row.assertSteadyDelete(testCase: self)
        XCTAssertEqual(row.samples.filter { $0.sample.frame(PageActionPlaces.more) != nil }.count, 2, "Only the two candidate states need More")

        let diet = try selectMeal(app)
        try toggleUndo(diet)
        diet.assertSteadyDelete(testCase: self)
    }

    /// Needs an open Duo, see `OpenDuoWindow`.
    func testDeleteKeepsItsPlaceOnDuoAcrossRotation() throws {
        continueAfterFailure = false
        let app = XCUIApplication()
        let duo = OpenDuoWindow(app)
        defer { UITestConditions.terminateStandaloneApp(app) }
        // The review stays loading through the first rotation, and rejected through the second.
        // Together both layouts show 0, 1 and 2 actions.
        let arguments = ["-OROT_PAGE_ACTIONS", "recording"] + duo.arguments
        let review = recording(app, launch: arguments)
        try duo.show(landscape: true)
        try sampleReview(review, "loading", [], landscape: true)
        try duo.show(landscape: false)
        try walkReview(review, loading: true)
        launch(app, arguments)
        try duo.show(landscape: true)
        try walkReview(review, loading: true, landscape: true)
        try duo.show(landscape: false)
        try sampleReview(review, "rejected", [start])
        review.assertSteadyDelete(testCase: self)
        duo.assertInnerWindows(review)

        let diet = try selectMeal(app, landscape: true, arguments: duo.arguments) { try duo.show(landscape: true) }
        try toggleUndo(diet, landscape: true)
        try duo.show(landscape: false)
        try toggleUndo(diet)
        diet.assertSteadyDelete(testCase: self)
        duo.assertInnerWindows(diet)
    }

    /// Speech from the system service, apart from the tree order that the other tests read.
    func testVoiceOverReadsPageActionsInOrderAndKeepsFocusOnDelete() throws {
        guard #available(iOS 27.0, *) else {
            XCTFail("The VoiceOver speech service requires iOS 27")
            return
        }
        continueAfterFailure = false
        let voiceOver = VoiceOverTestSession()
        voiceOver.registerRestoration(in: self)
        try voiceOver.prepareForStandardInteraction()
        let service = XCUIDevice.shared.voiceOverService
        let app = XCUIApplication()
        defer { UITestConditions.terminateStandaloneApp(app) }
        let places = recording(app, launch: [
            "-OROT_PAGE_ACTIONS", "recording", "-OROT_PAGE_ACTIONS_LANE", "narrow",
            // Long enough to turn VoiceOver on and focus Delete before the candidates arrive.
            "-OROT_PAGE_ACTIONS_START_DELAY_MS", "30000",
        ], lane: 320)
        let more = app.buttons[PageActionPlaces.more]
        func speak(_ output: XCUIVoiceOverService.Output, _ expected: String, _ phase: String) {
            assertVoiceOverSpeechOutput(output, expected: expected, phase: phase, testCase: self)
        }
        try sampleReview(places, "loading", [])
        app.buttons[control].tap()
        try sampleReview(places, "ready", [start])
        app.buttons[start].tap()
        XCTAssertTrue(more.waitForExistence(timeout: 60))
        try sampleReview(places, "candidates", [save, deny])
        try voiceOver.assertSpeech(from: app.buttons[save], expected: "선택한 후보 검토 후 저장", forbiddenTerms: [], phase: "order-save", testCase: self)
        try speak(service.moveForward(), "더 보기", "order-more")
        try speak(service.moveForward(), "녹음 삭제", "order-delete")

        try voiceOver.prepareForStandardInteraction()
        app.buttons[save].tap()
        try sampleReview(places, "saved", [start])
        app.buttons[start].tap()
        try voiceOver.assertSpeech(from: app.buttons[recordingDelete], expected: "녹음 삭제", forbiddenTerms: [], phase: "focus-before", testCase: self)
        XCTAssertFalse(more.exists, "The candidates arrived before Delete had focus")
        XCTAssertTrue(more.waitForExistence(timeout: 60))
        // Reading More next proves that focus was still on Delete when More appeared beside it.
        try speak(service.moveBackward(), "더 보기", "focus-after")
    }

    private func recording(_ app: XCUIApplication, launch arguments: [String], lane: CGFloat? = nil) -> PageActionPlaces {
        launch(app, arguments)
        return PageActionPlaces(app, actions: [start, save, deny, export], delete: recordingDelete, lane: lane)
    }

    private func launch(_ app: XCUIApplication, _ arguments: [String]) {
        app.launchArguments = ["-OROT_TEST_SCENARIO", "page-action-places", "-AppleLanguages", "(ko)", "-AppleLocale", "ko_KR"] + arguments
        app.launch()
    }

    /// A state is ready when its review actions are direct, or the first is and the rest are in More.
    @discardableResult
    private func sampleReview(_ places: PageActionPlaces, _ name: String, _ review: [String], landscape: Bool = false) throws -> PageActionPlaces.Sample {
        let wanted = review + [export]
        return try places.sample(name, landscape: landscape) { sample in
            let direct = places.actions.filter { sample.frame($0) != nil }
            guard direct.allSatisfy(wanted.contains) else { return false }
            guard sample.frame(PageActionPlaces.more) != nil else { return direct.count == wanted.count }
            return direct.first == wanted.first
        }
    }

    /// 0, 1 and 2 review actions, then the states after saving and after rejecting.
    private func walkReview(_ places: PageActionPlaces, loading: Bool, landscape: Bool = false) throws {
        let app = places.app
        if loading {
            try sampleReview(places, "loading", [], landscape: landscape)
            app.buttons[control].tap()
        }
        try sampleReview(places, "ready", [start], landscape: landscape)
        app.buttons[start].tap()
        try sampleReview(places, "candidates", [save, deny], landscape: landscape)
        app.buttons[save].tap()
        try sampleReview(places, "saved", [start], landscape: landscape)
        app.buttons[start].tap()
        let candidates = try sampleReview(places, "new candidates", [save, deny], landscape: landscape)
        reject(app, candidates)
        try sampleReview(places, "rejected", [start], landscape: landscape)
    }

    private func reject(_ app: XCUIApplication, _ sample: PageActionPlaces.Sample) {
        guard sample.frame(deny) == nil else { return app.buttons[deny].tap() }
        app.buttons[PageActionPlaces.more].tap()
        let menu = app.sheets.firstMatch
        let reject = menu.buttons["모두 거절"]
        let share = menu.buttons["녹음 내보내기"]
        XCTAssertTrue(reject.waitForExistence(timeout: 10) && share.exists, app.debugDescription)
        XCTAssertLessThan(reject.frame.midY, share.frame.midY)
        XCTAssertFalse(menu.buttons["녹음 삭제"].exists, "Delete has a direct place and must not be in More")
        reject.tap()
    }

    private func selectMeal(
        _ app: XCUIApplication, landscape: Bool = false, arguments: [String] = [], prepare: () throws -> Void = {},
    ) throws -> PageActionPlaces {
        launch(app, ["-OROT_PAGE_ACTIONS", "diet"] + arguments)
        try prepare()
        let select = app.buttons["diet-export-select"]
        let card = app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'diet-meal-card-synthetic'")).firstMatch
        let ready = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in card.exists && select.exists && select.isEnabled && select.isHittable }, object: nil)
        XCTAssertEqual(XCTWaiter.wait(for: [ready], timeout: 20), .completed, app.debugDescription)
        select.tap()
        let places = PageActionPlaces(app, actions: [close, share], delete: dietDelete)
        _ = try places.sample("nothing selected", landscape: landscape) { $0.frame(self.close) != nil }
        let scrolled = !card.isHittable
        if scrolled {
            app.swipeUp()
        }
        // The scenario control floats near the middle of the page, so tap the leading part of the card.
        card.coordinate(withNormalizedOffset: CGVector(dx: 0.25, dy: 0.25)).tap()
        if scrolled {
            app.swipeDown()
        }
        return places
    }

    /// Undo arrives and leaves while one meal stays selected.
    private func toggleUndo(_ places: PageActionPlaces, landscape: Bool = false) throws {
        try sampleSelection(places, "selection", undo: false, landscape: landscape)
        places.app.buttons[control].tap()
        try sampleSelection(places, "undo", undo: true, landscape: landscape)
        places.app.buttons[control].tap()
        try sampleSelection(places, "undo gone", undo: false, landscape: landscape)
    }

    private func sampleSelection(_ places: PageActionPlaces, _ name: String, undo: Bool, landscape: Bool = false) throws {
        let sample = try places.sample(name, landscape: landscape) {
            $0.enabled(self.dietDelete) && $0.enabled(self.close) && ($0.frame("diet-undo") != nil) == undo
        }
        // Close stays direct; Share is beside it or in More.
        XCTAssertTrue(places.app.buttons[close].isHittable)
        XCTAssertTrue(sample.frame(share) != nil || sample.frame(PageActionPlaces.more) != nil)
        guard undo, let button = sample.frame("diet-undo") else { return }
        XCTAssertTrue(places.app.buttons["diet-undo"].isHittable, "The Undo bar is covered in \(name)")
        let text = places.app.staticTexts["식사를 지웠어요."].firstMatch
        XCTAssertTrue(text.exists && sample.window.contains(text.frame), "The Undo text is clipped: \(text.frame)")
        XCTAssertFalse(text.frame.insetBy(dx: 0.5, dy: 0.5).intersects(button))
        for control in sample.controls where control.id != "diet-undo" {
            XCTAssertFalse(control.frame.intersects(text.frame), "\(control.id) covers the Undo text")
        }
    }
}
