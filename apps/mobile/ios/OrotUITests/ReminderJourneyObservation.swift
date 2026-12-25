import XCTest

/// Native OS receipts verify shared reminder copy and safe payloads during real delivery and tap flows.
@MainActor
enum ReminderJourneyObservation {
    /// Fresh core installs use the same visible form as the rail journey; existing saved state is never reset.
    /// Completing appearance is app-local setup, separate from the later explicit OS notification permission.
    static func prepareAppearance(_ app: XCUIApplication) throws {
        let onboarding = UITestConditions.element(app, "assistant-appearance-scroll")
        let settings = app.buttons.matching(identifier: "navigation-tab-settings").firstMatch
        let back = app.buttons.matching(identifier: "navigation-back").firstMatch
        FirstRunOnboardingUITestConditions.passWelcome(app, untilAnyOf: [onboarding, settings, back])
        let ready = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            onboarding.exists || settings.exists || back.exists
        }, object: nil)
        guard UITestConditions.wait(for: [ready], on: [onboarding, settings, back]) == .completed else {
            throw NSError(domain: "ReminderAppearancePreparation", code: 1)
        }
        // The editor marker is shared with Settings; never overwrite a restored edit route.
        guard !settings.exists, !back.exists, onboarding.exists else { return }
        // The production radio has a Korean label rather than a stable accessibility identifier.
        let star = app.descendants(matching: .any).matching(identifier: "별").firstMatch
        let save = app.buttons["assistant-appearance-save"]
        guard star.exists, star.isHittable else { throw NSError(domain: "ReminderAppearancePreparation", code: 2) }
        star.tap()
        guard FormUITestConditions.reveal(save, in: app, scrollID: "assistant-appearance-scroll") != nil,
              save.isEnabled, save.isHittable else { throw NSError(domain: "ReminderAppearancePreparation", code: 3) }
        save.tap()
        FirstRunOnboardingUITestConditions.skipRecordSync(app, before: UITestConditions.element(app, "rag-conversation-screen"))
        NavigationUITestConditions.route(app, markers: ["rag-conversation-screen"])
        XCTAssertFalse(onboarding.exists)
    }

    /// Pure formatter assertions run before the real picker; they do not substitute for its available options.
    static func verifyDailyWheelOptions() throws {
        XCTAssertEqual(try DailyReminderWheelText.optionValue(for: "4 minutes", number: 4), "04")
        XCTAssertEqual(try DailyReminderWheelText.optionValue(for: "04분", number: 0), "00")
        XCTAssertEqual(try DailyReminderWheelText.optionValue(for: "59분", number: 59), "59")
        XCTAssertEqual(try DailyReminderWheelText.optionValue(for: "4시", number: 4), "4")
        XCTAssertEqual(try DailyReminderWheelText.optionValue(for: "12 o’clock", number: 12), "12")
        for value in ["4", "4시 5분", "4시 minutes"] {
            XCTAssertThrowsError(try DailyReminderWheelText.optionValue(for: value, number: 4))
        }
        XCTAssertThrowsError(try DailyReminderWheelText.optionValue(for: "4분", number: 60))
        XCTAssertThrowsError(try DailyReminderWheelText.optionValue(for: "4시", number: 0))
    }

    /// Only the named owned daily journey forwards its explicitly admitted diagnostic UUID.
    static func configureDailyDiagnostic(_ app: XCUIApplication) throws {
        let env = ProcessInfo.processInfo.environment
        let flag = env["OROT_DAILY_REMINDER_DIAGNOSTICS"]
        let runID = env["OROT_DAILY_REMINDER_DIAGNOSTIC_RUN_ID"]
        guard flag != nil || runID != nil else { return }
        guard flag == "YES", let runID, UUID(uuidString: runID) != nil else {
            throw NSError(domain: "DailyReminderDiagnosticAdmission", code: 1)
        }
        app.launchEnvironment["OROT_TEST_DAILY_REMINDER_DIAGNOSTICS"] = "YES"
        app.launchEnvironment["OROT_TEST_REMINDER_DIAGNOSTICS"] = "YES"
        app.launchEnvironment["OROT_TEST_REMINDER_DIAGNOSTIC_RUN_ID"] = runID
    }

    struct Request: Decodable {
        let identifier: String
        let appointmentId: String
        let timeKey: String
        let userInfoKeys: [String]
        let title: String
        let body: String
        let nextTriggerAtMs: Double?
    }

    struct Receipt: Decodable {
        let atMs: Double
        let processID: Int
        let authorization: Int
        let pending: [Request]
        let fontScale: Double
        let contentSizeCategory: String
        let contrast: Int
        let systemDarkerColors: Bool
        let reduceTransparency: Bool
        let contrastStrategy: String
    }

    struct DeliveredBanner {
        let container: XCUIElement
        let title: XCUIElement
        let body: XCUIElement
        let appIcon: XCUIElement
    }

    /// Scope the content title and body to one SpringBoard banner, apart from the installed app icon label.
    static func deliveredBanner(in springboard: XCUIApplication, bodyText: String) -> DeliveredBanner {
        let container = springboard.descendants(matching: .any)
            .matching(identifier: "NotificationShortLookView")
            .matching(NSPredicate(format: "label CONTAINS %@", bodyText))
            .firstMatch
        return DeliveredBanner(
            container: container,
            title: container.staticTexts.matching(identifier: "NotificationTitle").firstMatch,
            body: container.staticTexts.matching(identifier: "TextContent.Primary").firstMatch,
            appIcon: springboard.icons["오롯"],
        )
    }

    static func fresh(_ app: XCUIApplication, after: Date = Date(), stage: String, testCase: XCTestCase,
                      matching: @escaping (Receipt) -> Bool = { _ in true }) throws -> Receipt
    {
        let marker = UITestConditions.element(app, "reminder-os-observation")
        XCTAssertTrue(UITestConditions.exists(marker))
        /// One look: nil keeps waiting. An actual AX error or a failed observation is final and is thrown to the caller.
        func look() throws -> (receipt: Receipt, data: Data)? {
            let data = try Data(marker.snapshot().label.utf8)
            let status = try JSONSerialization.jsonObject(with: data) as? [String: Any]
            if status?["status"] as? String == "failed" {
                throw NSError(domain: "ReminderObservation", code: 1, userInfo: [NSLocalizedDescriptionKey: "Actual OS observation failed"])
            }
            guard status?["status"] as? String == "observed" else { return nil }
            let receipt = try JSONDecoder().decode(Receipt.self, from: data)
            return receipt.atMs > after.timeIntervalSince1970 * 1000 && matching(receipt) ? (receipt, data) : nil
        }
        var outcome: Result<(receipt: Receipt, data: Data)?, Error> = .success(nil)
        let observed = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            outcome = Result { try look() }
            if case .success(nil) = outcome {
                return false
            }
            return true
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [observed], on: [marker]), .completed)
        let found = try XCTUnwrap(outcome.get(), "No new OS observation in \(stage)")
        let attachment = XCTAttachment(data: found.data, uniformTypeIdentifier: "public.json")
        attachment.name = stage + "-actual-os-requests"
        attachment.lifetime = .keepAlways
        testCase.add(attachment)
        return found.receipt
    }

    static func assertPending(_ app: XCUIApplication, id: String, start: Date, stage: String, testCase: XCTestCase) throws {
        let receipt = try fresh(app, stage: stage, testCase: testCase)
        XCTAssertEqual(receipt.authorization, 2)
        XCTAssertEqual(receipt.pending.count, 1)
        let request = try XCTUnwrap(receipt.pending.first)
        XCTAssertEqual(request.appointmentId, id)
        XCTAssertEqual(request.timeKey, "instant:\(Int64(start.timeIntervalSince1970 * 1000))")
        XCTAssertEqual(try XCTUnwrap(request.nextTriggerAtMs), start.addingTimeInterval(-3600).timeIntervalSince1970 * 1000, accuracy: 1)
        XCTAssertEqual(request.userInfoKeys, ["appointmentId", "timeKey"])
        XCTAssertEqual(request.title, "오롯")
        XCTAssertEqual(request.body, "준비할 내용을 확인해 보세요.")
    }

    static func allowFirstNotification(_ app: XCUIApplication, testCase: XCTestCase, diagnosticAction: Int? = nil) throws {
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        let alert = springboard.alerts.firstMatch
        XCTAssertTrue(UITestConditions.exists(alert))
        let text = alert.staticTexts.allElementsBoundByIndex.map(\.label).joined(separator: " ")
        XCTAssertTrue(text.localizedCaseInsensitiveContains("notification") || text.contains("알림"), text)
        capture(springboard, "actual-notification-permission", testCase: testCase)
        let allow = alert.buttons.matching(NSPredicate(format: "label IN %@", ["Allow", "허용"])).firstMatch
        XCTAssertTrue(allow.exists && allow.isHittable)
        allow.tap()
        if let diagnosticAction {
            try ReminderJourneyDiagnostic.awaitAction(app, after: diagnosticAction, testCase: testCase)
        }
        let scheduled = app.staticTexts["알림이 설정되었어요."]
        XCTAssertTrue(UITestConditions.exists(scheduled))
    }

    static func tapActualNotification(_ app: XCUIApplication, cold: Bool, testCase: XCTestCase) throws {
        if cold {
            app.terminate()
        } else {
            XCUIDevice.shared.press(.home)
        }
        let expected: XCUIApplication.State = cold ? .notRunning : .runningBackground
        let ready = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in app.state == expected }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [ready], on: [app]), .completed)
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        let banner = deliveredBanner(in: springboard, bodyText: "준비할 내용을 확인해 보세요.")
        let body = banner.body
        let title = banner.title
        // Await the actual OS banner, not a sleep or an injected notification response.
        XCTAssertTrue(UITestConditions.exists(banner.container))
        XCTAssertTrue(UITestConditions.exists(body))
        // SpringBoard exposes the notification's content title separately from the app icon label.
        let bannerReady = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            banner.container.exists && title.exists && title.label == "오롯" && title.isHittable &&
                body.exists && body.label == "준비할 내용을 확인해 보세요." && body.isHittable
        }, object: nil)
        let readiness = XCTWaiter.wait(for: [bannerReady], timeout: 5.0)
        XCTAssertEqual(readiness, .completed)
        guard readiness == .completed else { return }
        XCTAssertTrue(banner.appIcon.exists && banner.appIcon.label == "오롯", springboard.debugDescription)
        XCTAssertTrue(body.isHittable)
        capture(springboard, cold ? "cold-os-notification" : "running-os-notification", testCase: testCase)
        body.tap()
        let foreground = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in app.state == .runningForeground }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [foreground], on: [app]), .completed)
        XCTAssertTrue(UITestConditions.exists(UITestConditions.element(app, "appointments-title")))
    }

    static func selectHighContrast(_ app: XCUIApplication, testCase: XCTestCase) throws {
        // Use the public Settings UI, not a forced trait or a fabricated React Native palette.
        let settings = XCUIApplication(bundleIdentifier: "com.apple.Preferences")
        settings.launch()
        for labels in [["Accessibility", "손쉬운 사용"], ["Display & Text Size", "디스플레이 및 텍스트 크기"]] {
            let row = settings.staticTexts.matching(NSPredicate(format: "label IN %@", labels)).firstMatch
            UITestConditions.scrollTo(row, in: settings)
            XCTAssertTrue(row.exists && row.isHittable)
            row.tap()
        }
        let toggle = settings.switches.matching(NSPredicate(format: "label IN %@", ["Increase Contrast", "대비 증가"])).firstMatch
        UITestConditions.scrollTo(toggle, in: settings)
        XCTAssertTrue(toggle.exists && toggle.isHittable)
        recordSwitchValue(toggle, stage: "high-contrast-before-conditional-tap", testCase: testCase)
        if toggle.value as? String != "1" {
            toggle.tap()
        }
        let changed = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in toggle.value as? String == "1" }, object: nil)
        // This ten-second diagnostic cap preserves a non-completing predicate; it is not a Settings timing guarantee.
        let readiness = XCTWaiter.wait(for: [changed], timeout: 10.0)
        recordSwitchValue(toggle, stage: "high-contrast-observation-end", result: readiness, testCase: testCase)
        capture(settings, "actual-system-increase-contrast", testCase: testCase)
        app.activate()
        // Collect the actual fresh receipt before assertions so an off state or predicate timeout remains observable.
        let receipt = try fresh(app, stage: "high-contrast-system", testCase: testCase)
        XCTAssertEqual(receipt.contrast, 2)
        XCTAssertTrue(receipt.systemDarkerColors)
        XCTAssertEqual(receipt.contrastStrategy, "system-accessibility-setting")
        capture(app, "actual-high-contrast-application", testCase: testCase)
        XCTAssertEqual(readiness, .completed)
    }

    /// Preserve raw values and types rather than interpreting a failed String comparison as an off switch.
    private static func recordSwitchValue(_ toggle: XCUIElement, stage: String, result: XCTWaiter.Result? = nil, testCase: XCTestCase) {
        let value = toggle.value
        let valueType = value.map { String(reflecting: type(of: $0)) } ?? "nil"
        let waitDetails = result.map { "\nwaitCompleted=\($0 == .completed)\nwaitTimedOut=\($0 == .timedOut)\nwaitResult=\($0.rawValue)" } ?? ""
        let attachment = XCTAttachment(string: "value=\(String(reflecting: value))\ntype=\(valueType)" + waitDetails)
        attachment.name = stage + "-switch-value"
        attachment.lifetime = .keepAlways
        testCase.add(attachment)
    }

    static func capture(_ app: XCUIApplication, _ name: String, testCase: XCTestCase) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        testCase.add(attachment)
    }
}
