import XCTest

/// The test-only read remains held until termination, making progress observable
/// without a sleep or an assertion about the duration of a fast real read.
@MainActor
enum DailyReminderHistoryRetryObservation {
    static func launchArguments(forRetry: Bool, cold: Bool) -> [String] {
        var args = ["-OROT_TEST_PROFILE", "core", "-AppleLanguages", "(ko)", "-AppleLocale", "ko_KR"]
        if forRetry {
            args += ["-OROT_TEST_SCENARIO", "daily-reminder-history-retry"]
            if cold {
                args += ["-OROT_TEST_DAILY_REMINDER_HISTORY_COLD", "YES"]
            }
        }
        return args
    }

    static func assertRetryTouch(_ app: XCUIApplication, testCase: XCTestCase) throws {
        let retry = app.buttons["conversation-history-retry"]
        let progress = UITestConditions.element(app, "conversation-history-restoring")
        XCTAssertTrue(UITestConditions.exists(retry), app.debugDescription)
        let conversation = try NavigationUITestConditions.navigationAction(app, "navigation-tab-conversation")
        XCTAssertTrue(conversation.control.isSelected && conversation.control.isHittable, app.debugDescription)
        XCTAssertFalse(app.buttons["navigation-back"].exists, app.debugDescription)
        XCTAssertFalse(progress.exists, app.debugDescription)
        XCTAssertNotNil(FormUITestConditions.reveal(retry, in: app, scrollID: "navigation-route-scroll"))
        XCTAssertTrue(retry.exists && retry.isEnabled && retry.isHittable, app.debugDescription)
        capture(app, "daily-reminder-history-retry-before-touch", testCase: testCase)
        retry.tap()
        XCTAssertTrue(UITestConditions.exists(progress), app.debugDescription)
        XCTAssertFalse(retry.exists, app.debugDescription)
        capture(app, "daily-reminder-history-retry-progress", testCase: testCase)
    }

    static func capture(_ app: XCUIApplication, _ name: String, testCase: XCTestCase) {
        ReminderJourneyObservation.capture(app, name, testCase: testCase)
        let hierarchy = XCTAttachment(string: app.debugDescription)
        hierarchy.name = "\(name)-accessibility"
        hierarchy.lifetime = .keepAlways
        testCase.add(hierarchy)
    }
}
