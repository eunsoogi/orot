import XCTest

/// Synthetic probes prepare protected storage before they mount the screen under test. A failed
/// preparation is final: the screen never appears, so a wait for that screen alone cannot end.
/// These waits keep an unfinished preparation pending and report a final failure with its label.
@MainActor
enum FixtureSetupUITestConditions {
    /// Probe markers whose label is `failed`, or a fixed label that starts or ends with it, after a final failure.
    private static let markers = [
        "assistant-reply-fixture-state", "classification-consent-setup", "daily-reminder-history-fixture",
        "history-fixture-preparation-state", "home-fixture-seed-state", "medical-document-fixture-state",
        "memory-fixture-state", "provider-selection-probe-summary", "recording-library-visual-status",
        "route-responsiveness-seed", "routes-generated-records-fixture-state", "saved-layout-fixture-receipt",
        "saved-report-source-fixture-status", "settings-boundary-status", "settings-canonical-open-status",
        "settings-consent-native-setup", "settings-consent-native-status", "summary-visual-fixture-state",
        "visit-persistence-failure",
    ]

    /// The review probe adds its setup step and error category to `failed`, so the assertion message names both.
    static func waitForReview(_ app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
        UITestConditions.value(UITestConditions.element(app, "encounter-probe-ready"), equals: "ready", rejectingLabelPrefix: "failed",
                               file: file, line: line)
    }

    /// The review probe reports a rejected deletion as final instead of leaving its previous report in place.
    static func waitForReviewReport(
        _ app: XCUIApplication, equals expected: String, file: StaticString = #filePath, line: UInt = #line,
    ) {
        let rejected = expected == "removed" ? "remove-failed" : "cleanup-failed"
        UITestConditions.value(UITestConditions.element(app, "encounter-probe-report"), equals: expected, rejectingLabelPrefix: rejected,
                               file: file, line: line)
    }

    static func appears(
        _ element: XCUIElement, in app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line,
    ) -> Bool {
        wait(in: app, on: [element], file: file, line: line) { element.exists }
    }

    /// Completion comes only from `condition`. A failed probe records its label and returns false.
    static func wait(
        in app: XCUIApplication, on elements: @autoclosure () -> [XCUIElement],
        cancelled: () -> Bool = { withUnsafeCurrentTask { $0?.isCancelled ?? false } },
        file: StaticString = #filePath, line: UInt = #line, until condition: @escaping @MainActor () -> Bool,
    ) -> Bool {
        let failed = NSPredicate(format: "identifier IN %@ AND (label BEGINSWITH 'failed' OR label ENDSWITH 'failed' OR label CONTAINS '=failed;')", markers)
        let marker = app.staticTexts.matching(failed).firstMatch
        var failure: String?
        let settled = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            if condition() {
                return true
            }
            guard marker.exists, let snapshot = try? marker.snapshot() else { return false }
            failure = snapshot.label
            return true
        }, object: nil)
        let completed = UITestConditions.wait(for: [settled], on: elements() + [marker], cancelled: cancelled, file: file, line: line) == .completed
        if let failure {
            XCTFail("Fixture setup failed; last observation \(failure)", file: file, line: line)
        }
        return completed && failure == nil
    }
}
