import XCTest

/// App-backed synthetic UI cases use the real onboarding UI when a choice is missing.
/// Existing choices are retained; no fixture storage or production gate is bypassed.
@MainActor
enum RoutesAppearanceUITestConditions {
    static func prepare(_ app: XCUIApplication) throws {
        let conversation = UITestConditions.element(app, "rag-conversation-screen")
        let onboarding = UITestConditions.element(app, "assistant-appearance-scroll")
        FirstRunOnboardingUITestConditions.passWelcome(app, untilAnyOf: [conversation, onboarding])
        let ready = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            conversation.exists || onboarding.exists
        }, object: nil)
        guard UITestConditions.wait(for: [ready]) == .completed else {
            XCTFail("Routes appearance preparation was interrupted")
            throw PreparationFailure.interrupted
        }
        if !conversation.exists {
            // The stable identifier lets reveal prove the owning AX window even when multiple windows exist.
            let star = UITestConditions.element(app, "assistant-appearance-avatar-star")
            _ = try XCTUnwrap(FormUITestConditions.reveal(star, in: app, scrollID: "assistant-appearance-scroll"))
            XCTAssertEqual(star.label, "별")
            guard star.isHittable else { throw PreparationFailure.unreachable }
            star.tap()
            let save = app.buttons["assistant-appearance-save"]
            _ = try XCTUnwrap(FormUITestConditions.reveal(save, in: app, scrollID: "assistant-appearance-scroll"))
            guard save.isEnabled, save.isHittable else { throw PreparationFailure.unreachable }
            save.tap()
            FirstRunOnboardingUITestConditions.skipRecordSync(app, before: conversation)
        }
        // Wait for the encrypted preference commit and actual production App mount.
        guard UITestConditions.exists(conversation) else { throw PreparationFailure.interrupted }
        XCTAssertFalse(onboarding.exists, app.debugDescription)
    }

    private enum PreparationFailure: Error { case interrupted, unreachable }
}

/// First-run onboarding shows Welcome before the assistant step and, on a device
/// with Health data, Record Sync after it. UI cases that need the app take the
/// real path: Start, the assistant choice, then Later, which writes only the
/// onboarding completion mark and requests no Health access.
@MainActor
enum FirstRunOnboardingUITestConditions {
    /// Waits for Welcome or any of `markers`; taps Start when Welcome is shown.
    static func passWelcome(_ app: XCUIApplication, untilAnyOf markers: [XCUIElement]) {
        let start = UITestConditions.element(app, "onboarding-welcome-start")
        let ready = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            start.exists || markers.contains { $0.exists }
        }, object: nil)
        guard UITestConditions.wait(for: [ready]) == .completed, start.exists else { return }
        _ = FormUITestConditions.reveal(start, in: app, scrollID: "onboarding-welcome-scroll")
        start.tap()
    }

    /// After the assistant step, taps Later if Record Sync appears before `marker`.
    static func skipRecordSync(_ app: XCUIApplication, before marker: XCUIElement) {
        let later = UITestConditions.element(app, "onboarding-sync-later")
        let ready = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            later.exists || marker.exists
        }, object: nil)
        guard UITestConditions.wait(for: [ready]) == .completed, later.exists else { return }
        _ = FormUITestConditions.reveal(later, in: app, scrollID: "onboarding-sync-scroll")
        later.tap()
    }
}
