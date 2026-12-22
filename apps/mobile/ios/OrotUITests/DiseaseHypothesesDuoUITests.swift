import XCTest

/// Exercises the saved-summary reader with synthetic evidence and no external dispatch.
final class DiseaseHypothesesDuoUITests: OrotFailFastTestCase {
    override func setUp() {
        super.setUp()
        continueAfterFailure = false
    }

    @MainActor
    func testDuoReflowPreservesSelectedEvidenceAndSummaryActions() throws {
        let app = XCUIApplication()
        app.launchArguments = [
            "-OROT_TEST_SCENARIO", "summary-visual",
            "-AppleLanguages", "(en)", "-AppleLocale", "en_US",
        ]
        app.launch()
        defer {
            XCUIDevice.shared.orientation = .portrait
            UITestConditions.terminateStandaloneApp(app)
        }

        XCTAssertTrue(FixtureSetupUITestConditions.appears(node(app, "summary-visual-picker"), in: app))
        node(app, "summary-visual-save").tap()
        XCTAssertTrue(FixtureSetupUITestConditions.appears(node(app, "summary-visual-save-saved"), in: app))
        node(app, "summary-visual-open").tap()
        NavigationUITestConditions.route(app, markers: ["summary-history-screen"])

        let row = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "합성 요약 모델")).firstMatch
        XCTAssertTrue(UITestConditions.exists(row))
        row.tap()
        XCTAssertTrue(UITestConditions.exists(node(app, "symptom-summary-saved")))
        message(app, "합성 체중 기록은 70.5 kg이에요.")
        let citation = app.buttons.matching(
            NSPredicate(format: "label CONTAINS %@", "원문 근거 열기"),
        ).firstMatch
        UITestConditions.scrollTo(citation, in: app)
        XCTAssertEqual(citation.label, "원문 근거 열기 건강 기록 2026-10-20")

        let previousFrame = app.frame
        XCUIDevice.shared.orientation = .landscapeLeft
        let orientationChanged = XCTNSPredicateExpectation(
            predicate: NSPredicate { _, _ in
                let frame = app.frame
                return !frame.isEmpty && frame.width > frame.height &&
                    (abs(frame.width - previousFrame.width) > 0.5 ||
                        abs(frame.height - previousFrame.height) > 0.5)
            },
            object: nil,
        )
        XCTAssertEqual(UITestConditions.wait(for: [orientationChanged]), .completed)
        NavigationUITestConditions.route(app, markers: ["summary-history-screen"])
        XCTAssertTrue(UITestConditions.exists(node(app, "summary-history-columns")))
        XCTAssertTrue(UITestConditions.exists(node(app, "summary-history-columns-primary")))
        XCTAssertTrue(UITestConditions.exists(node(app, "symptom-summary-saved")))
        message(app, "합성 체중 기록은 70.5 kg이에요.")
        UITestConditions.scrollTo(citation, in: app)
        XCTAssertEqual(citation.label, "원문 근거 열기 건강 기록 2026-10-20")

        // Opening the exact source and returning must keep the selected saved result.
        citation.tap()
        NavigationUITestConditions.route(app, markers: ["ai-feature-source-detail"])
        try NavigationUITestConditions.tapNavigation(app, "navigation-back")
        NavigationUITestConditions.route(app, markers: ["summary-history-screen"])
        XCTAssertTrue(UITestConditions.exists(node(app, "symptom-summary-saved")))
        message(app, "합성 체중 기록은 70.5 kg이에요.")
    }

    @MainActor
    private func node(_ app: XCUIApplication, _ id: String) -> XCUIElement {
        UITestConditions.element(app, id)
    }

    @MainActor
    private func message(_ app: XCUIApplication, _ text: String) {
        let message = app.staticTexts.matching(NSPredicate(format: "label == %@", text)).firstMatch
        XCTAssertTrue(UITestConditions.exists(message), app.debugDescription)
        UITestConditions.scrollTo(message, in: app)
    }
}
