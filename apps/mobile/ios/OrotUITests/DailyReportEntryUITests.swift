import XCTest

/// Opt in only on a disposable production installation with no configured provider or personal data.
@MainActor
final class DailyReportEntryUITests: XCTestCase {
    func testDailyEntryAndConversationDateSurviveRestart() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["OROT_DAILY_REPORT_PRODUCTION_UI"] == "YES",
                          "Requires an explicitly allocated, empty production Simulator installation")
        continueAfterFailure = false
        let app = XCUIApplication(bundleIdentifier: "com.orot.mobile")
        app.launch()
        defer { app.terminate() }

        try NavigationUITestConditions.openTab(app, "overview", markers: ["overview-title"])
        // Overview no longer exposes a daily report shortcut: the explicit Conversation entry remains.
        let overview = UITestConditions.element(app, "overview-screen")
        XCTAssertTrue(overview.waitForAppearance(), app.debugDescription)
        XCTAssertFalse(UITestConditions.element(app, "overview-open-daily-report").exists, overview.debugDescription)

        try NavigationUITestConditions.openOverviewConversation(app)
        let conversationEntry = UITestConditions.element(app, "daily-report-request")
        XCTAssertTrue(conversationEntry.waitForAppearance(), app.debugDescription)
        DailyReportEvidenceUITestConditions.attach(app, name: "daily-report-conversation-entry", testCase: self)
        XCTAssertTrue(conversationEntry.isHittable, conversationEntry.debugDescription)
        conversationEntry.tap()
        let date = UITestConditions.element(app, "daily-report-date")
        XCTAssertTrue(date.waitForAppearance(), app.debugDescription)
        let originalDate = UITestConditions.text(date)
        XCTAssertFalse(originalDate.isEmpty, date.debugDescription)
        DailyReportEvidenceUITestConditions.attach(app, name: "daily-report-before-restart", testCase: self)

        // Relaunch the same installation without a fixture reset so Keychain must retain the entry.
        app.terminate()
        app.launch()
        let restoredDate = UITestConditions.element(app, "daily-report-date")
        XCTAssertTrue(restoredDate.waitForAppearance(), app.debugDescription)
        XCTAssertEqual(UITestConditions.text(restoredDate), originalDate, app.debugDescription)
        DailyReportEvidenceUITestConditions.attach(app, name: "daily-report-after-restart", testCase: self)
    }

    /// Exercise the Duo viewport independently when the Simulator cannot rotate its window.
    func testSavedReportAndFollowUpFitPortraitDuoAtLargeTextInBothAppearances() throws {
        let app = XCUIApplication()
        XCUIDevice.shared.orientation = .portrait
        app.launchArguments = DailyReportEvidenceUITestConditions.largeTextVisualArguments
        app.launch()
        defer { UITestConditions.terminateStandaloneApp(app) }
        let scroll = UITestConditions.element(app, "daily-report-screen")
        XCTAssertTrue(UITestConditions.exists(scroll), app.debugDescription)
        let owned = try DailyReportEvidenceUITestConditions.ownedViewport(app, page: scroll)
        let receipt = try DailyReportEvidenceUITestConditions.navigationReceipt(app, testCase: self, attachmentName: "daily-report-portrait-admission")
        try DailyReportEvidenceUITestConditions.assertPortrait(receipt.current, owner: owned.window, bounds: receipt.bounds)
        // Appearance changes retain this process and saved revision. A lost disclosure must fail, not be reopened.
        try DailyReportEvidenceUITestConditions.expand(app, in: scroll)
        try DailyReportEvidenceUITestConditions.assertBothAppearancesAndFollowUp(app, scroll: scroll, requirePortrait: true, attachmentPrefix: "daily-report-portrait", testCase: self) {
            try self.assertSavedReport(app, scroll: scroll)
        }
    }

    /// Actual spoken output and next-element navigation are distinct from the AX label checks above.
    func testVoiceOverReadsSavedReportAndOpensFollowUp() throws {
        guard #available(iOS 27.0, *) else { XCTFail("This probe requires the iOS VoiceOver test service"); return }
        let session = VoiceOverTestSession()
        session.registerRestoration(in: self)
        try session.prepareForStandardInteraction()
        let app = XCUIApplication()
        app.launchArguments = DailyReportEvidenceUITestConditions.visualArguments
        app.launch()
        defer { UITestConditions.terminateStandaloneApp(app) }
        let scroll = UITestConditions.element(app, "daily-report-screen")
        XCTAssertTrue(UITestConditions.exists(scroll), app.debugDescription)
        // Fabric reports the same heading in nested accessibility elements.
        let heading = scroll.staticTexts.matching(identifier: "일일 요약").firstMatch
        try session.assertSpeech(from: heading, expected: "일일 요약", forbiddenTerms: [], phase: "daily-report-heading", testCase: self)
        let next = try XCUIDevice.shared.voiceOverService.moveForward()
        assertVoiceOverSpeechOutput(next, expected: "2035-01-01", phase: "daily-report-date", testCase: self)
        try session.prepareForStandardInteraction()
        let chat = app.buttons["이 보고서에 관해 대화하기"]
        UITestConditions.scrollTo(chat, in: scroll)
        try session.assertSpeech(from: chat, expected: "이 보고서에 관해 대화하기", forbiddenTerms: [], phase: "daily-report-chat", testCase: self)
        chat.doubleTap()
        XCTAssertTrue(UITestConditions.exists(UITestConditions.element(app, "rag-conversation-screen")), app.debugDescription)
        DailyReportEvidenceUITestConditions.attach(app, name: "daily-report-voiceover-follow-up", testCase: self)
    }

    /// Seed once through SQLCipher, then reopen without writes in a different app process.
    func testEncryptedSavedReportSurvivesRestartAcrossEntryPaths() throws {
        let app = XCUIApplication()
        defer { UITestConditions.terminateStandaloneApp(app) }
        app.launchArguments = DailyReportEvidenceUITestConditions.visualArguments + ["-OROT_DAILY_REPORT_PERSISTENCE", "seed"]
        app.launch()
        let snapshot = UITestConditions.element(app, "daily-report-persistence-snapshot")
        let process = UITestConditions.element(app, "daily-report-persistence-process")
        XCTAssertTrue(UITestConditions.exists(snapshot) && UITestConditions.exists(process), app.debugDescription)
        let original = UITestConditions.text(snapshot)
        let originalProcess = UITestConditions.text(process)
        XCTAssertFalse(originalProcess.isEmpty)
        let saved = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(original.utf8)) as? [String: Any])
        XCTAssertEqual(saved["runId"] as? String, "synthetic-report")
        XCTAssertEqual(saved["revision"] as? Int, 1)
        let report = try XCTUnwrap(saved["report"] as? [String: Any])
        let observations = try XCTUnwrap(report["observations"] as? [[String: Any]])
        XCTAssertEqual(observations.first?["text"] as? String, "합성 심박수 기록은 72회예요.")
        let reportScreen = UITestConditions.element(app, "daily-report-screen")
        XCTAssertTrue(UITestConditions.exists(reportScreen), app.debugDescription)
        try DailyReportEvidenceUITestConditions.expand(app, in: reportScreen)
        let record = DailyReportEvidenceUITestConditions.observation(in: reportScreen)
        UITestConditions.scrollTo(record, in: reportScreen)
        XCTAssertTrue(record.exists && record.isHittable, record.debugDescription)
        let chat = app.buttons["이 보고서에 관해 대화하기"]
        UITestConditions.scrollTo(chat, in: reportScreen)
        chat.tap()
        XCTAssertTrue(UITestConditions.exists(UITestConditions.element(app, "rag-conversation-screen")), app.debugDescription)
        XCTAssertFalse(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "선택한 보고서: 2035-01-01 Asia/Seoul")).firstMatch.exists)
        DailyReportEvidenceUITestConditions.attach(app, name: "daily-report-persistence-seed", testCase: self)

        app.terminate()
        app.launchArguments = DailyReportEvidenceUITestConditions.visualArguments + ["-OROT_DAILY_REPORT_PERSISTENCE", "read"]
        app.launch()
        XCTAssertTrue(UITestConditions.exists(snapshot) && UITestConditions.exists(process), app.debugDescription)
        XCTAssertNotEqual(UITestConditions.text(process), originalProcess)
        UITestConditions.value(snapshot, equals: original)
        XCTAssertTrue(UITestConditions.exists(UITestConditions.element(app, "rag-conversation-screen")), app.debugDescription)
        let open = UITestConditions.element(app, "daily-report-request")
        XCTAssertTrue(open.exists && open.isHittable, open.debugDescription)
        open.tap()
        XCTAssertTrue(UITestConditions.exists(reportScreen), app.debugDescription)
        try DailyReportEvidenceUITestConditions.expand(app, in: reportScreen)
        UITestConditions.scrollTo(record, in: reportScreen)
        XCTAssertTrue(record.exists && record.isHittable, record.debugDescription)
        DailyReportEvidenceUITestConditions.attach(app, name: "daily-report-persistence-readback", testCase: self)
    }

    /// Check the report's real viewport and admitted navigation, preserving evidence for clipping review.
    private func assertSavedReport(_ app: XCUIApplication, scroll: XCUIElement) throws {
        let date = UITestConditions.element(app, "daily-report-date")
        let observation = DailyReportEvidenceUITestConditions.observation(in: scroll)
        DailyReportEvidenceUITestConditions.assertExpanded(in: scroll)
        XCTAssertTrue(UITestConditions.exists(date), app.debugDescription)
        XCTAssertTrue(UITestConditions.text(date).contains("2035-01-01"))
        // Hittability alone can leave the lower part of large text outside the viewport.
        let frame = try XCTUnwrap(DailyReportEvidenceUITestConditions.reveal(observation, in: app, page: scroll))
        XCTAssertTrue(observation.exists && observation.isHittable, observation.debugDescription)
        try DailyReportEvidenceUITestConditions.assertNavigationClearance(app, target: observation, scroll: scroll, testCase: self, requirePortrait: true, revealedFrame: frame)
        let coverageStatus = UITestConditions.element(app, "daily-report-coverage-health_observation")
        XCTAssertTrue(UITestConditions.exists(coverageStatus), app.debugDescription)
        XCTAssertFalse(app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", "일부만 포함")).firstMatch.exists)
    }
}

@MainActor
extension DailyReportEvidenceUITestConditions {
    /// Retain the same saved revision through each actual device/application appearance acknowledgement.
    static func assertBothAppearancesAndFollowUp(_ app: XCUIApplication, scroll: XCUIElement, requirePortrait: Bool, attachmentPrefix: String, testCase: XCTestCase, check: () throws -> Void) throws {
        var original: AppearanceUITestConditions.Snapshot?
        defer {
            if let original {
                do { try AppearanceUITestConditions.restore(original, returningTo: app, testCase: testCase) }
                catch { XCTFail("Could not restore device appearance: \(error)") }
            }
        }
        for dark in [false, true] {
            _ = try AppearanceUITestConditions.select(dark, returningTo: app, testCase: testCase, captureOriginal: {
                if original == nil {
                    original = $0
                }
            })
            try check()
            attach(app, name: "\(attachmentPrefix)-\(dark ? "dark" : "light")", testCase: testCase)
        }
        try collapse(app, in: scroll)
        try assertFollowUp(app, scroll: scroll, requirePortrait: requirePortrait, testCase: testCase)
    }

    /// Follow the saved report into the synthetic conversation and exercise its input.
    private static func assertFollowUp(_ app: XCUIApplication, scroll: XCUIElement, requirePortrait: Bool, testCase: XCTestCase) throws {
        let chat = scroll.buttons["이 보고서에 관해 대화하기"]
        // Hittability alone may leave part of this large-text action behind the navigation surface.
        let frame = try XCTUnwrap(reveal(chat, in: app, page: scroll))
        XCTAssertTrue(chat.exists && chat.isHittable, chat.debugDescription)
        XCTAssertGreaterThanOrEqual(chat.frame.height, 44)
        try assertNavigationClearance(app, target: chat, scroll: scroll, testCase: testCase, requirePortrait: requirePortrait, revealedFrame: frame)
        chat.tap()
        XCTAssertTrue(UITestConditions.exists(UITestConditions.element(app, "rag-conversation-screen")), app.debugDescription)
        NavigationUITestConditions.assertRetiredConversationTabAbsent(app)
        XCTAssertFalse(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "선택한 보고서: 2035-01-01 Asia/Seoul")).firstMatch.exists)
        let input = UITestConditions.element(app, "rag-conversation-input")
        XCTAssertTrue(input.exists && input.isHittable, input.debugDescription)
        input.tap()
        input.typeText("Synthetic question")
        let send = app.buttons["rag-conversation-send"]
        XCTAssertTrue(send.exists && send.isHittable, send.debugDescription)
        send.tap()
        XCTAssertTrue(UITestConditions.exists(app.staticTexts["합성 보고서 대화 연결을 확인했어요."]), app.debugDescription)
        DailyReportEvidenceUITestConditions.attach(app, name: "daily-report-follow-up", testCase: testCase)
    }

    static func navigationReceipt(_ app: XCUIApplication, testCase: XCTestCase, attachmentName: String) throws -> (report: [String: Any], current: [String: Any], native: [String: Any], bounds: [String: Double]) {
        let report = try XCTUnwrap(NavigationUITestConditions.observationSnapshot(app, testCase: testCase, attachmentName: attachmentName))
        let current = try XCTUnwrap(report["windowGeometry"] as? [String: Any])
        let events = try XCTUnwrap(report["lifecycle"] as? [[String: Any]])
        let event = try XCTUnwrap(events.last(where: { $0["event"] as? String == "window-geometry" }))
        let raw = try XCTUnwrap(event["nativePayload"] as? String)
        let native = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(raw.utf8)) as? [String: Any])
        let bounds = try XCTUnwrap(current["windowBounds"] as? [String: Double])
        typealias Geometry = NavigationGeometryReservedRegionMatcher.GeometryPayload
        let observed = try JSONDecoder().decode(Geometry.self, from: JSONSerialization.data(withJSONObject: current))
        XCTAssertTrue(try observed.matches(JSONDecoder().decode(Geometry.self, from: Data(raw.utf8))), "Current UIKit and the committed native event must share the same measured geometry")
        XCTAssertEqual(try XCTUnwrap(native["windowBounds"] as? [String: Double]), bounds)
        XCTAssertGreaterThanOrEqual(try XCTUnwrap(current["sampleEndedAtMs"] as? Double), try XCTUnwrap(event["receivedAtMs"] as? Double))
        return (report, current, native, bounds)
    }

    /// Before iOS 27.1, the real top status band and committed bottom geometry replace the unavailable vertical-indicator API.
    static func verifyOrdinaryTopNavigation(_ app: XCUIApplication, report: [String: Any], native: [String: Any], owner: XCUIElement, bar: CGRect, testCase: XCTestCase) throws {
        let events = try XCTUnwrap(report["lifecycle"] as? [[String: Any]])
        let index = try XCTUnwrap(events.lastIndex(where: { $0["event"] as? String == "window-geometry" }))
        let later = events.dropFirst(index + 1)
        let context = try XCTUnwrap(later.last(where: { $0["event"] as? String == "window-geometry-context" }))
        XCTAssertEqual(try XCTUnwrap(context["normalizedSnapshot"] as? String), try XCTUnwrap(events[index]["normalizedSnapshot"] as? String))
        let event = try XCTUnwrap(later.last(where: { $0["event"] as? String == "navigation-content-frame" }))
        let shared = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(XCTUnwrap(event["frame"] as? String).utf8)) as? [String: Any])
        func rect(_ value: Any?) throws -> CGRect {
            let fields = try XCTUnwrap(value as? [String: Double])
            let frame = try CGRect(x: XCTUnwrap(fields["x"]), y: XCTUnwrap(fields["y"]), width: XCTUnwrap(fields["width"]), height: XCTUnwrap(fields["height"]))
            XCTAssertTrue(FormScrollGeometry.valid(frame))
            return frame
        }
        let window = try rect(native["windowBounds"]), top = try rect(native["systemTopBarFrame"])
        let available = try rect(shared["availableContentFrame"]), viewport = try rect(shared["viewportFrame"])
        XCTAssertTrue(try FormScrollGeometry.stableStageFrame(window, rect(shared["windowFrame"])))
        XCTAssertEqual(shared["systemIndicatorAtTop"] as? Bool, true)
        XCTAssertEqual(shared["side"] as? String, "bottom")
        XCTAssertTrue(window.insetBy(dx: -1, dy: -1).contains(top) && top.width > top.height && top.minX <= window.midX && top.maxX >= window.midX)
        XCTAssertEqual(top.minY, window.minY, accuracy: 1)
        let insets = try XCTUnwrap(native["safeAreaInsets"] as? [String: Double])
        let safeRight = try window.maxX - CGFloat(XCTUnwrap(insets["right"]))
        XCTAssertGreaterThanOrEqual(available.minY, top.maxY - 1)
        XCTAssertEqual(available.maxX, min(viewport.maxX, safeRight), accuracy: 1)
        let content = owner.descendants(matching: .any).matching(identifier: "navigation-content-region").element.frame
        let offset = CGVector(dx: owner.frame.minX - window.minX, dy: owner.frame.minY - window.minY)
        XCTAssertTrue(FormScrollGeometry.stableStageFrame(content, available.offsetBy(dx: offset.dx, dy: offset.dy)))
        XCTAssertTrue(try FormScrollGeometry.stableStageFrame(bar, rect(native["navigationFrame"]).offsetBy(dx: offset.dx, dy: offset.dy)))
        XCTAssertGreaterThanOrEqual(content.minY, top.maxY + offset.dy - 1)
        XCTAssertTrue(owner.frame.insetBy(dx: -1, dy: -1).contains(bar) && bar.width > bar.height && bar.midY > owner.frame.midY)
        XCTAssertTrue(try NavigationUITestConditions.navigationAction(app, "navigation-tab-overview").control.isHittable)
        try NavigationGeometryUITestConditions.captureBoundary(app, navigationID: "navigation-tab-overview", name: "daily-report-ordinary-top-boundary", testCase: testCase, requireCurrentNavigation: true)
    }
}
