import CoreFoundation
import XCTest

/// The provider is synthetic; the mounted route, protected store and OS grant remain real.
@MainActor
final class ConversationBackgroundRoutingUITests: OrotFailFastTestCase {
    func testOrdinaryProposalCommitsUnderContinuedBackgroundGrant() {
        let token = UUID().uuidString
        let center = CFNotificationCenterGetDarwinNotifyCenter()
        let success = "com.orot.tests.conversation-background.\(token)" as CFString
        let failure = "com.orot.tests.conversation-background-failure.\(token)" as CFString
        let signal = BackgroundCommitSignal()
        let observer = Unmanaged.passRetained(signal).toOpaque()
        CFNotificationCenterAddObserver(center, observer, { _, pointer, _, _, _ in
            guard let pointer else { return }
            Unmanaged<BackgroundCommitSignal>.fromOpaque(pointer).takeUnretainedValue().receive(true)
        }, success, nil, .deliverImmediately)
        CFNotificationCenterAddObserver(center, observer, { _, pointer, _, _, _ in
            guard let pointer else { return }
            Unmanaged<BackgroundCommitSignal>.fromOpaque(pointer).takeUnretainedValue().receive(false)
        }, failure, nil, .deliverImmediately)
        defer {
            CFNotificationCenterRemoveObserver(center, observer, CFNotificationName(success), nil)
            CFNotificationCenterRemoveObserver(center, observer, CFNotificationName(failure), nil)
            Unmanaged<BackgroundCommitSignal>.fromOpaque(observer).release()
        }
        let app = XCUIApplication()
        app.launchArguments = ["-OROT_TEST_SCENARIO", "conversation-background-retention", "-OROT_TEST_BACKGROUND_TOKEN", token,
                               "-OROT_TEST_CONTINUED_GRANT", "1", "-OROT_TEST_BACKGROUND_ROUTING", "1", "-OROT_CONVERSATION_EXECUTION_DIAGNOSTICS"]
        app.launch()
        defer { UITestConditions.terminateStandaloneApp(app) }
        let input = UITestConditions.element(app, "rag-conversation-input")
        guard UITestConditions.exists(input), input.isHittable else { XCTFail("Composer unavailable"); return }
        captureComposer(app, input: input, phase: "before-tap")
        input.tap()
        captureComposer(app, input: input, phase: "after-tap")
        input.typeText("Synthetic ordinary question")
        XCTAssertEqual(input.value as? String, "Synthetic ordinary question")
        ConversationComposerDockUITestConditions.waitForVisibleKeyboard(in: app)
        app.buttons["rag-conversation-send"].tap()
        let status = app.staticTexts["routing-probe-status"]
        let ready = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            status.label.contains("proposal-ready") || signal.received || app.state == .notRunning
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [ready], on: [status, app]), .completed)
        guard status.label.contains("proposal-ready"), !signal.received, app.state != .notRunning else {
            XCTFail("The owned proposal did not reach its foreground hold")
            return
        }
        XCUIDevice.shared.press(.home)
        let terminal = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            signal.received || app.state == .notRunning
        }, object: nil)
        let outcome = XCTWaiter.wait(for: [terminal], timeout: 100)
        guard app.state != .notRunning else { XCTFail("Application terminated before completion"); return }
        app.activate()
        XCTAssertEqual(outcome, .completed)
        XCTAssertTrue(signal.succeeded, "The continued grant or protected commit was unavailable")
        // A missing terminal signal cannot become a successful persisted result on return.
        guard outcome == .completed, signal.succeeded else { return }
        app.buttons["routing-probe-refresh"].tap()
        let persisted = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label CONTAINS %@", "proposals:1 dispatches:1 requests:1 completions:1"), object: status)
        XCTAssertEqual(UITestConditions.wait(for: [persisted], on: [status]), .completed)
        XCTAssertTrue(UITestConditions.exists(app.staticTexts["Synthetic routed response"]))
    }

    /// Preserve the observed AX geometry and focus without changing the tap or input path.
    private func captureComposer(_ app: XCUIApplication, input: XCUIElement, phase: String) {
        let history = UITestConditions.element(app, "rag-conversation-history")
        let keyboard = app.keyboards.firstMatch
        let keyboardExists = keyboard.exists
        let windowCount = app.windows.count
        let detail = """
        phase=\(phase) app=\(app.frame) windows=\(windowCount)
        input exists=\(input.exists) enabled=\(input.isEnabled) hittable=\(input.isHittable) frame=\(input.frame) keyboardFocus=\(String(describing: input.value(forKey: "hasKeyboardFocus")))
        history exists=\(history.exists) frame=\(history.exists ? String(describing: history.frame) : "unavailable")
        keyboard exists=\(keyboardExists) hittable=\(keyboardExists && keyboard.isHittable) frame=\(keyboardExists ? String(describing: keyboard.frame) : "unavailable")
        """
        XCTContext.runActivity(named: "Composer observation \(phase)") { activity in
            let observation = XCTAttachment(string: detail + "\n" + app.debugDescription)
            observation.name = "composer-\(phase)-accessibility"
            observation.lifetime = .keepAlways
            activity.add(observation)
            let screenshot = XCTAttachment(screenshot: app.screenshot())
            screenshot.name = "composer-\(phase)-screen"
            screenshot.lifetime = .keepAlways
            activity.add(screenshot)
        }
    }
}
