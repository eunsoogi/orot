import XCTest

/// Observe the sender and the exact Visit Questions read on either side of the system tap.
@MainActor
enum DailyReminderHistoryRetryObservation {
    enum Mode: String { case ready, retry }

    struct Stamp: Decodable {
        let order: Int
        let at: Int64
    }

    struct VisitRead: Decodable {
        let owner: String
        let start: Stamp
        let settled: Stamp?
    }

    struct HistoryOwner: Decodable, Equatable {
        let id: String
        let version: Int
    }

    struct Snapshot: Decodable {
        let launchAt: Int64
        let visitOwner: String
        let historyOwner: HistoryOwner
        let visit: VisitRead?
        let previousVisitStart: Stamp?
        let historyRead: Stamp?
        let historyFailure: Stamp?
        let retryRelease: Stamp?
        let send: Stamp?
        let sends: Int
        let matchingSends: Int
    }

    private enum VisitPhase: String {
        case absent, previouslySettled, carriedPending, carriedSettlement, postTapPending, postTapSettled
    }

    /// A Settings receipt records the UI result. The separate registration probe observes the system add.
    static func scheduleOutcome(_ status: String, successText: String) -> String {
        guard !status.contains(successText) else { return "daily-reminder-settings-scheduled" }
        return status.contains("알림 권한이 꺼져") ? "daily-reminder-settings-permission-denied" : "daily-reminder-settings-schedule-unconfirmed"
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

    private static func snapshot(_ marker: XCUIElement) -> Snapshot? {
        guard marker.exists else { return nil }
        return try? JSONDecoder().decode(Snapshot.self, from: Data(marker.label.utf8))
    }

    static func assertBeforeDelivery(_ app: XCUIApplication, fixture: Mode, testCase: XCTestCase) throws -> Snapshot {
        let marker = UITestConditions.element(app, "daily-reminder-history-observation")
        XCTAssertTrue(FixtureSetupUITestConditions.appears(marker, in: app))
        let before = try XCTUnwrap(snapshot(marker))
        XCTAssertEqual(before.sends, 0, marker.label)
        if fixture == .ready {
            XCTAssertNotNil(before.historyRead, marker.label)
            XCTAssertNil(before.historyFailure, marker.label)
        }
        capture(app, "daily-reminder-history-before-delivery", testCase: testCase)
        return before
    }

    static func tapBanner(_ notification: XCUIElement, app: XCUIApplication) -> Int64 {
        // The fixture uses the same wall clock in milliseconds. The app is
        // already backgrounded or terminated when XCTest takes this sample.
        let tappedAt = Int64(Date().timeIntervalSince1970 * 1000)
        notification.tap()
        let foreground = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in app.state == .runningForeground }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [foreground], on: [app]), .completed)
        return tappedAt
    }

    private static func visitPhase(_ value: Snapshot, tappedAt: Int64) -> VisitPhase {
        guard let read = value.visit, read.owner == value.visitOwner else { return .absent }
        if read.start.at >= tappedAt {
            return read.settled == nil ? .postTapPending : .postTapSettled
        }
        guard let settled = read.settled else { return .carriedPending }
        return settled.at < tappedAt ? .previouslySettled : .carriedSettlement
    }

    static func assertDispatch(
        _ app: XCUIApplication, fixture: Mode, before: Snapshot, tappedAt: Int64, cold: Bool, testCase: XCTestCase,
    ) throws {
        let marker = UITestConditions.element(app, "daily-reminder-history-observation")
        let retry = app.buttons["conversation-history-retry"]
        let progress = UITestConditions.element(app, "conversation-history-restoring")
        if fixture == .retry {
            try assertRetryTouch(app, testCase: testCase)
            let release = app.buttons["daily-reminder-history-release"]
            XCTAssertTrue(UITestConditions.exists(release), app.debugDescription)
            XCTAssertTrue(release.isEnabled && release.isHittable, app.debugDescription)
            let held = try XCTUnwrap(snapshot(marker))
            XCTAssertEqual(held.historyOwner, before.historyOwner, marker.label)
            XCTAssertNotNil(held.historyFailure, marker.label)
            XCTAssertNil(held.retryRelease, marker.label)
            XCTAssertNil(held.historyRead, marker.label)
            XCTAssertEqual(held.sends, 0, marker.label)
            release.tap()
        }
        let sent = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            (snapshot(marker)?.sends ?? 0) > 0 && !retry.exists && !progress.exists
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [sent], on: [marker, retry, progress]), .completed, app.debugDescription)
        let dispatch = try XCTUnwrap(snapshot(marker))
        XCTAssertEqual(dispatch.visitOwner, before.visitOwner, marker.label)
        XCTAssertEqual(dispatch.historyOwner, before.historyOwner, marker.label)
        XCTAssertEqual(dispatch.sends, 1, marker.label)
        XCTAssertEqual(dispatch.matchingSends, 1, marker.label)
        if cold {
            XCTAssertGreaterThanOrEqual(dispatch.launchAt, tappedAt, marker.label)
            XCTAssertNotEqual(dispatch.launchAt, before.launchAt, marker.label)
        } else {
            XCTAssertEqual(dispatch.launchAt, before.launchAt, marker.label)
        }
        let restored = try XCTUnwrap(dispatch.historyRead)
        let send = try XCTUnwrap(dispatch.send)
        XCTAssertGreaterThanOrEqual(send.at, tappedAt, marker.label)
        XCTAssertLessThan(restored.order, send.order, marker.label)
        if fixture == .retry {
            let released = try XCTUnwrap(dispatch.retryRelease)
            XCTAssertGreaterThanOrEqual(released.at, tappedAt, marker.label)
            XCTAssertLessThan(released.order, restored.order, marker.label)
        } else {
            XCTAssertNil(dispatch.historyFailure, marker.label)
        }
        let phase = visitPhase(dispatch, tappedAt: tappedAt)
        let phaseReceipt = XCTAttachment(string: "Banner tap epoch milliseconds: \(tappedAt)\n\(marker.label)")
        let restarted = dispatch.previousVisitStart.map { $0.at >= tappedAt } == true
        phaseReceipt.name = "daily-reminder-dispatch-visit-\(phase.rawValue)-\(restarted ? "restarted" : "no-restart-observed")"
        phaseReceipt.lifetime = .keepAlways
        testCase.add(phaseReceipt)
        let visitSettled = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            guard let value = snapshot(marker), value.visitOwner == before.visitOwner else { return false }
            // A carried read can finish after the banner. Only a matched
            // start and settlement belonging to the post-tap read qualify.
            return visitPhase(value, tappedAt: tappedAt) == .postTapSettled
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [visitSettled], on: [marker]), .completed, app.debugDescription)
        let observed = try XCTUnwrap(snapshot(marker))
        let visit = try XCTUnwrap(observed.visit)
        let settled = try XCTUnwrap(visit.settled)
        XCTAssertEqual(observed.launchAt, dispatch.launchAt, marker.label)
        XCTAssertEqual(visit.owner, before.visitOwner, marker.label)
        XCTAssertGreaterThanOrEqual(visit.start.at, tappedAt, marker.label)
        XCTAssertGreaterThanOrEqual(settled.at, visit.start.at, marker.label)
        XCTAssertLessThan(visit.start.order, settled.order, marker.label)
        XCTAssertEqual(observed.sends, 1, marker.label)
        XCTAssertEqual(observed.matchingSends, 1, marker.label)
        XCTAssertFalse(retry.exists, app.debugDescription)
        XCTAssertFalse(progress.exists, app.debugDescription)
        capture(app, "daily-reminder-history-sender-and-visit-loader", testCase: testCase)
    }

    static func assertRetryTouch(_ app: XCUIApplication, testCase: XCTestCase) throws {
        let retry = app.buttons["conversation-history-retry"]
        let progress = UITestConditions.element(app, "conversation-history-restoring")
        NavigationUITestConditions.assertRetiredConversationTabAbsent(app)
        let conversation = try NavigationUITestConditions.navigationAction(app, "navigation-tab-overview")
        XCTAssertTrue(conversation.control.isSelected && conversation.control.isHittable, app.debugDescription)
        XCTAssertFalse(app.buttons["navigation-back"].exists, app.debugDescription)
        XCTAssertFalse(retry.exists, app.debugDescription)
        // The current Overview keeps recovery in History; use the real action before retrying.
        let history = app.buttons["conversation-composer-history"]
        XCTAssertTrue(UITestConditions.exists(history) && history.isHittable, app.debugDescription)
        history.tap()
        NavigationUITestConditions.route(app, markers: ["conversation-read-only-transcript"])
        XCTAssertTrue(UITestConditions.exists(retry), app.debugDescription)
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

/// Separate opt-in setup observes the real permission sheet without registering a notification.
extension DailyReminderDeliveryUITests {
    @MainActor
    func testPrepareNotificationPermissionWithoutScheduling() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["OROT_NOTIFICATION_PERMISSION_PREPARATION"] == "YES",
                          "Requires an allocated disposable installation")
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-OROT_TEST_PROFILE", "core", "-OROT_TEST_SCENARIO", "notification-permission-preparation",
                               "-OROT_NOTIFICATION_PERMISSION_PREP", "synthetic"]
        app.launch()
        defer { UITestConditions.terminateStandaloneApp(app) }
        let status = UITestConditions.element(app, "notification-permission-status")
        XCTAssertTrue(UITestConditions.exists(status), app.debugDescription)
        // Wait for the real asynchronous authorization query, not merely the status view.
        let loaded = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            ["notDetermined", "authorized", "denied", "unavailable", "error"].contains(UITestConditions.text(status))
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [loaded], on: [status]), .completed, app.debugDescription)
        XCTAssertEqual(UITestConditions.text(status), "notDetermined")
        let request = app.buttons["notification-permission-request"]
        XCTAssertTrue(request.exists && request.isEnabled && request.isHittable, app.debugDescription)
        request.tap()
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        let alert = springboard.alerts.firstMatch
        XCTAssertTrue(UITestConditions.exists(alert), springboard.debugDescription)
        let text = alert.staticTexts.allElementsBoundByIndex.map(\.label).joined(separator: " ")
        XCTAssertTrue(text.localizedCaseInsensitiveContains("notification") || text.contains("알림"), text)
        ReminderJourneyObservation.capture(springboard, "actual-notification-permission-preparation", testCase: self)
        let allow = alert.buttons.matching(NSPredicate(format: "label IN %@", ["Allow", "허용"])).firstMatch
        XCTAssertTrue(allow.exists && allow.isHittable, springboard.debugDescription)
        allow.tap()
        let authorized = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            UITestConditions.text(status) == "authorized"
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [authorized], on: [status]), .completed, app.debugDescription)
    }
}
