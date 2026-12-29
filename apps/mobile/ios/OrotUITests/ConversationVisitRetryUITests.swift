import CoreFoundation
import XCTest

/// Only the Visit preparation is synthetic. The short lease, SpringBoard transitions and SQLite writes are real.
@MainActor
final class ConversationVisitRetryUITests: OrotFailFastTestCase {
    func testInterruptedVisitShortcutRetriesSameAppointmentAfterForegroundReturn() {
        // XCTest holds its own background assertion on the app, so no Simulator run has seen the OS expire this lease.
        // Release the same real lease by default; request the natural expiry only where the system can really end it.
        let naturalExpiry = ProcessInfo.processInfo.environment["OROT_TEST_VISIT_RETRY_NATURAL_EXPIRY"] == "1"
        let controlledRelease = !naturalExpiry
        let token = UUID().uuidString
        let wake = "com.orot.tests.conversation-background-failure.\(token)" as CFString
        let center = CFNotificationCenterGetDarwinNotifyCenter()
        let observation = BackgroundCommitSignal()
        let observer = Unmanaged.passRetained(observation).toOpaque()
        CFNotificationCenterAddObserver(center, observer, { _, pointer, _, _, _ in
            guard let pointer else { return }
            Unmanaged<BackgroundCommitSignal>.fromOpaque(pointer).takeUnretainedValue().receive(true)
        }, wake, nil, .deliverImmediately)
        defer {
            CFNotificationCenterRemoveObserver(center, observer, CFNotificationName(wake), nil)
            Unmanaged<BackgroundCommitSignal>.fromOpaque(observer).release()
        }

        let app = XCUIApplication()
        app.launchArguments = [
            "-OROT_TEST_SCENARIO", "conversation-background-retention",
            "-OROT_TEST_VISIT_RETRY_LIFECYCLE", "YES", "-OROT_TEST_BACKGROUND_TOKEN", token,
            "-AppleLanguages", "(ko)", "-AppleLocale", "ko_KR",
        ] + (controlledRelease ? ["-OROT_TEST_VISIT_RETRY_RELEASE", "1"] : [])
        app.launch()
        defer { UITestConditions.terminateStandaloneApp(app) }
        let shortcut = UITestConditions.element(app, "conversation-open-visit-questions")
        XCTAssertTrue(UITestConditions.exists(shortcut) && shortcut.isHittable)
        shortcut.tap()
        let status = app.staticTexts["visit-retry-status"]
        UITestConditions.value(status, equals: "visit-held")

        XCUIDevice.shared.press(.home)
        let backgrounded = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            app.state == .runningBackground || app.state == .runningBackgroundSuspended || app.state == .notRunning
        }, object: nil)
        guard UITestConditions.wait(for: [backgrounded], on: [app]) == .completed, app.state != .notRunning else {
            XCTFail("The original Visit Questions app process did not reach background")
            return
        }
        // The test signal wakes the runner. SQLite later distinguishes native expiry from controlled release.
        let terminal = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            observation.received || app.state == .notRunning
        }, object: nil)
        guard XCTWaiter.wait(for: [terminal], timeout: 90) == .completed, observation.received else {
            // Retry cannot appear until the original request has lost its native lease.
            XCTFail(controlledRelease ? "The controlled Visit Questions lease release was not confirmed in background" :
                "The original Visit Questions lease did not report a terminal event in background")
            return
        }
        guard app.state == .runningBackground || app.state == .runningBackgroundSuspended else {
            XCTFail("The original Visit Questions app process did not remain in background")
            return
        }
        app.activate()

        let retry = app.buttons["다시 요청"]
        XCTAssertTrue(UITestConditions.exists(retry) && retry.isHittable)
        retry.tap()
        let confirmation = app.alerts.firstMatch.buttons["다시 요청"]
        XCTAssertTrue(UITestConditions.exists(confirmation) && confirmation.isHittable)
        confirmation.tap()
        let cards = app.descendants(matching: .any).matching(identifier: "inline-visit-review")
        XCTAssertTrue(UITestConditions.exists(cards.firstMatch))
        XCTAssertEqual(cards.count, 1)
        app.buttons["visit-retry-readback"].tap()
        let lease = controlledRelease ? "expiry:0 released:1" : "expiry:1 released:0"
        let reason = controlledRelease ? "lease-check-failed" : "expired"
        UITestConditions.value(status, equals: "starts:2 generic:0 \(lease) protectedLoss:0 original:interrupted reason:\(reason) retry:completed completions:1 retryCompletions:1 targetCards:1")
    }
}
