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

    private static func modalLayoutEnabled(_ mode: String) -> Bool {
        mode == "seed" && ProcessInfo.processInfo.environment["OROT_TEST_MODAL_FIRST_LAYOUT"] == "1"
    }

    static func launchReview(_ app: XCUIApplication, mode: String) {
        if modalLayoutEnabled(mode) {
            app.launchArguments += ["-OROT_TEST_NAVIGATION_OBSERVATION", "YES", "-OROT_TEST_UI_GEOMETRY", "YES", "-OROT_TEST_MODAL_FIRST_LAYOUT", "encounter-probe-tools-modal"]
        }
        app.launch()
    }

    static func closeReviewTools(_ app: XCUIApplication, testCase: XCTestCase, mode: String, initial: () -> [String: Any]?, tools: (Bool) -> Void) {
        let enabled = modalLayoutEnabled(mode)
        if enabled {
            let receipt = initial()?["modalFirstLayout"] as? [String: Any]
            guard receipt?["status"] as? String == "waiting-hidden" else { XCTFail("Initial native modal receipt missing: \(String(describing: receipt))"); return }
        }
        tools(false)
        if enabled {
            verifyModalLayout(app, testCase: testCase, open: { tools(true) }, close: { tools(false) })
        }
    }

    static func finishReviewReadback(_ closeTools: Bool, close: () -> Void) {
        if closeTools {
            close()
        }
    }

    /// Read the native sampler's retained receipt, not the first settled AX response.
    static func modalLayoutReceipt(_ app: XCUIApplication, status: String) -> [String: Any]? {
        let marker = UITestConditions.element(app, "navigation-test-observation")
        var result: [String: Any]?
        let ready = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            guard marker.exists, let data = UITestConditions.text(marker).data(using: .utf8),
                  let snapshot = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let receipt = snapshot["modalFirstLayout"] as? [String: Any], let actual = receipt["status"] as? String, actual == status || !["waiting-initial-visible", "waiting-hidden", "armed", "first"].contains(actual) else { return false }
            result = receipt; return true
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [ready], on: [marker]), .completed)
        XCTAssertEqual(result?["status"] as? String, status); return result?["status"] as? String == status ? result : nil
    }

    static func modalRect(_ value: Any?) -> CGRect? {
        guard let frame = value as? [String: Double], let x = frame["x"], let y = frame["y"], let width = frame["width"], let height = frame["height"], width > 0, height > 0 else { return nil }
        return CGRect(x: x, y: y, width: width, height: height)
    }

    static func verifyModalControls(_ sample: [String: Any], ids: [String]) {
        guard let root = modalRect(sample["root"]), let safe = modalRect(sample["safe"]),
              let controls = sample["controls"] as? [String: [String: Any]] else { XCTFail("Missing native local geometry"); return }
        for id in ids {
            guard controls[id]?["count"] as? Int == 1, let frame = modalRect(controls[id]?["frame"]), let visible = modalRect(controls[id]?["visibleFrame"]) else { XCTFail("Missing first-layout control: \(id)"); continue }
            XCTAssertTrue(root.insetBy(dx: -0.5, dy: -0.5).contains(frame) && safe.insetBy(dx: -0.5, dy: -0.5).contains(frame))
            XCTAssertTrue(visible.insetBy(dx: -0.5, dy: -0.5).contains(frame))
        }
    }

    /// Explicit diagnostic within the admitted speech journey. AX checks only
    /// settle the gesture; native display callbacks retain the earliest geometry.
    static func verifyModalLayout(_ app: XCUIApplication, testCase: XCTestCase, open: () -> Void, close: () -> Void) {
        guard modalLayoutReceipt(app, status: "armed") != nil else { return }
        defer { XCUIDevice.shared.orientation = .portrait }
        defer { _ = NavigationUITestConditions.observationSnapshot(app, testCase: testCase, attachmentName: "modal-first-native-model-layout") }
        open()
        let view = UITestConditions.element(app, "encounter-probe-tools-modal")
        let before = view.frame
        XCUIDevice.shared.orientation = before.width >= before.height ? .portrait : .landscapeLeft
        let changed = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in view.exists && !view.frame.isEmpty && view.frame.size != before.size }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [changed], on: [view]), .completed)
        close()
        guard let receipt = modalLayoutReceipt(app, status: "complete") else { return }
        let frames = ["first", "rotated"].compactMap { receipt[$0] as? [String: Any] }
        XCTAssertEqual(frames.count, 2)
        XCTAssertNotEqual(frames.first?["orientation"] as? Int, frames.last?["orientation"] as? Int)
        XCTAssertLessThan(frames.first?["targetTimestamp"] as? Double ?? .infinity, frames.last?["targetTimestamp"] as? Double ?? -.infinity)
        for frame in frames {
            verifyModalControls(frame, ids: ["encounter-probe-readback", "encounter-probe-close"])
        }
    }
}
