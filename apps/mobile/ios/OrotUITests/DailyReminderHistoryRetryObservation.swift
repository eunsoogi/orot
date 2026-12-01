import XCTest

/// Read bounded fixture counters independently of visible Conversation and Visit Questions cards.
@MainActor
enum DailyReminderHistoryRetryObservation {
    enum Mode: String { case ready, retry }

    private struct Counts: Decodable {
        let historyReads: Int
        let historyFailures: Int
        let sends: Int
        let matchingSends: Int
        let visitLoads: Int
        let visitSettled: Int
    }

    static func mode(_ environment: [String: String]) throws -> Mode? {
        let ready = environment["OROT_DAILY_REMINDER_HISTORY_READY"] == "YES"
        let retry = environment["OROT_DAILY_REMINDER_HISTORY_RETRY"] == "YES"
        if ready && retry {
            throw NSError(domain: "DailyReminderHistoryFixtureMode", code: 1)
        }
        return retry ? .retry : ready ? .ready : nil
    }

    static func launchArguments(fixture: Mode?, cold: Bool) -> [String] {
        var args = ["-OROT_TEST_PROFILE", "core", "-AppleLanguages", "(ko)", "-AppleLocale", "ko_KR"]
        if let fixture {
            args += ["-OROT_TEST_SCENARIO", "daily-reminder-history-\(fixture.rawValue)"]
            if cold {
                args += ["-OROT_TEST_DAILY_REMINDER_HISTORY_COLD", "YES"]
            }
        }
        return args
    }

    private static func counts(_ marker: XCUIElement) -> Counts? {
        guard marker.exists else { return nil }
        return try? JSONDecoder().decode(Counts.self, from: Data(marker.label.utf8))
    }

    static func assertBeforeDelivery(_ app: XCUIApplication, fixture: Mode, testCase: XCTestCase) throws {
        let marker = UITestConditions.element(app, "daily-reminder-history-observation")
        XCTAssertTrue(UITestConditions.exists(marker), app.debugDescription)
        let before = try XCTUnwrap(counts(marker))
        XCTAssertEqual(before.sends, 0, marker.label)
        if fixture == .ready {
            XCTAssertGreaterThan(before.historyReads, 0, marker.label)
            XCTAssertEqual(before.historyFailures, 0, marker.label)
        }
        capture(app, "daily-reminder-history-before-delivery", testCase: testCase)
    }

    static func assertDispatch(_ app: XCUIApplication, fixture: Mode, testCase: XCTestCase) throws {
        let marker = UITestConditions.element(app, "daily-reminder-history-observation")
        let retry = app.buttons["conversation-history-retry"]
        let progress = UITestConditions.element(app, "conversation-history-restoring")
        if fixture == .retry {
            try assertRetryTouch(app, testCase: testCase)
            let release = app.buttons["daily-reminder-history-release"]
            XCTAssertTrue(UITestConditions.exists(release), app.debugDescription)
            XCTAssertTrue(release.isEnabled && release.isHittable, app.debugDescription)
            let held = try XCTUnwrap(counts(marker))
            XCTAssertGreaterThan(held.historyFailures, 0, marker.label)
            XCTAssertEqual(held.historyReads, 0, marker.label)
            XCTAssertEqual(held.sends, 0, marker.label)
            release.tap()
        }
        let sent = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            guard let observed = counts(marker) else { return false }
            return observed.sends > 0 && observed.visitSettled > 0 &&
                !retry.exists && !progress.exists
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [sent]), .completed, app.debugDescription)
        let observed = try XCTUnwrap(counts(marker))
        XCTAssertGreaterThan(observed.historyReads, 0, marker.label)
        XCTAssertGreaterThan(observed.visitLoads, 0, marker.label)
        XCTAssertEqual(observed.sends, 1, marker.label)
        XCTAssertEqual(observed.matchingSends, 1, marker.label)
        if fixture == .ready {
            XCTAssertEqual(observed.historyFailures, 0, marker.label)
        }
        XCTAssertFalse(retry.exists, app.debugDescription)
        XCTAssertFalse(progress.exists, app.debugDescription)
        capture(app, "daily-reminder-history-sender-and-visit-loader", testCase: testCase)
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
