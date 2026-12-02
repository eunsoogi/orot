import XCTest

final class AppleProtectedTranscriptUITests: OrotFailFastTestCase {
    /// The fixture refuses existing database files or Keychain items before opening storage.
    @MainActor
    func testFreshInstallReadsRevisedTranscriptThroughProtectedOwner() throws {
        try XCTSkipUnless(
            ProcessInfo.processInfo.environment["OROT_SELECTED_ENCOUNTER_NATIVE_DIAGNOSTIC"] == "YES",
            "This diagnostic requires an explicitly selected disposable Simulator.",
        )
        let app = XCUIApplication()
        app.launchArguments = [
            "-OROT_TEST_PROFILE", "speech", "-OROT_TRANSCRIPTION_PROBE_MODE", "selected-encounter-native",
            "-OROT_REVIEW_FIXTURE", UUID().uuidString, "-OROT_SELECTED_ENCOUNTER_APPLE_READ", "YES",
        ]
        app.launch()
        defer { UITestConditions.terminateStandaloneApp(app) }
        let status = UITestConditions.element(app, "selected-encounter-native-setup")
        var terminal: String?
        let outcome = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            guard let snapshot = try? status.snapshot() else { return false }
            terminal = [snapshot.label, snapshot.value as? String].compactMap(\.self).first {
                $0 == "apple-protected-read-ready" || $0 == "invalid-fixture" ||
                    ($0.hasPrefix("fixture-") && $0.hasSuffix("-failed"))
            }
            return terminal != nil
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [outcome]), .completed)
        XCTAssertEqual(terminal, "apple-protected-read-ready")
        let receipt = XCTAttachment(string: terminal ?? "missing-protected-read-receipt")
        receipt.name = "apple-protected-transcript-fresh-install"
        receipt.lifetime = .keepAlways
        add(receipt)
    }
}
