import XCTest

/// Run this focused case on a fresh, disposable Simulator. The probe refuses
/// to replace an existing database or its Keychain items.
final class SelectedEncounterNativeUITests: OrotFailFastTestCase {
    @MainActor
    func testStockPanelDispatchesOnceAndRejectsStoppedOrRevokedPages() throws {
        // A broad XCTest selection must not launch the app on an ordinary install.
        try XCTSkipUnless(
            ProcessInfo.processInfo.environment["OROT_SELECTED_ENCOUNTER_NATIVE_DIAGNOSTIC"] == "YES",
            "This diagnostic requires an explicitly selected disposable Simulator.",
        )
        let app = XCUIApplication()
        app.launchArguments = [
            "-OROT_TEST_PROFILE", "speech", "-OROT_TRANSCRIPTION_PROBE_MODE", "selected-encounter-native",
            "-OROT_REVIEW_FIXTURE", UUID().uuidString,
        ]
        app.launch()
        defer { UITestConditions.terminateStandaloneApp(app) }
        UITestConditions.value(UITestConditions.element(app, "selected-encounter-native-setup"), equals: "ready")
        try tap(app, "encounter-start")
        try report(app, prepared: 1, arms: 1, cancellations: 0, held: false, revoked: false, starts: 1)

        try control(app, "reset-panel", receipt: "reset-panel")
        try control(app, "hold", receipt: "hold")
        try tap(app, "encounter-start")
        try report(app, prepared: 2, arms: 1, cancellations: 0, held: true, revoked: false, starts: 1)
        try tap(app, "encounter-cancel")
        try control(app, "release", receipt: "release")
        try report(app, prepared: 2, arms: 1, cancellations: 1, held: false, revoked: false, starts: 1)

        try control(app, "reset-panel", receipt: "reset-panel")
        try control(app, "revoke", receipt: "revoke-on-arm")
        try tap(app, "encounter-start")
        try report(app, prepared: 3, arms: 2, cancellations: 2, held: false, revoked: true, starts: 1)
    }

    @MainActor
    private func tap(_ app: XCUIApplication, _ id: String) throws {
        let element = UITestConditions.element(app, id)
        let actionable = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            element.exists && element.isHittable
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [actionable]), .completed)
        element.tap()
    }

    @MainActor
    private func control(_ app: XCUIApplication, _ action: String, receipt: String) throws {
        try tap(app, "selected-encounter-native-\(action)")
        UITestConditions.value(UITestConditions.element(app, "selected-encounter-native-control"), equals: receipt)
    }

    @MainActor
    private func report(_ app: XCUIApplication, prepared: Int, arms: Int, cancellations: Int, held: Bool, revoked: Bool, starts: Int) throws {
        let target = UITestConditions.element(app, "selected-encounter-native-report")
        var observed = ""
        let expectation = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            guard let snapshot = try? target.snapshot() else { return false }
            observed = snapshot.label
            guard let value = try? JSONSerialization.jsonObject(with: Data(observed.utf8)) as? [String: Any] else { return false }
            return value["prepared"] as? Int == prepared && value["armCalls"] as? Int == arms
                && value["retired"] as? Int == cancellations && value["held"] as? Bool == held
                && value["revoked"] as? Bool == revoked && value["starts"] as? Int == starts
                && value["armed"] as? Int == starts && value["completed"] as? Int == 1
                && value["unexpected"] as? Int == 0
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [expectation]), .completed, observed)
        let attachment = XCTAttachment(string: observed)
        attachment.name = "selected-encounter-native-\(prepared)-\(arms)-\(cancellations)"
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
