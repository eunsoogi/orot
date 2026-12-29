import XCTest

/// The production consent with every kind of information it can name, on one page without scrolling.
/// The probe uses synthetic names only. Nothing is sent and no consent is stored.
@MainActor
final class ExternalConsentUITests: OrotFailFastTestCase {
    private typealias Consent = ExternalConsentUITestConditions

    func testTallestConsentFitsOnePageOnAnOrdinaryIPhone() {
        assertEveryConsentFitsOnePage()
    }

    /// A Duo Simulator starts closed, and its outer display is the smallest window that must fit.
    func testTallestConsentFitsOnePageOnAClosedDuo() {
        assertEveryConsentFitsOnePage { window in
            // The outer display is 466 points wide and the inner one 669, so the window proves the display.
            XCTAssertLessThan(window.width, 500, "Close this Duo first. window=\(window)")
        }
    }

    private func assertEveryConsentFitsOnePage(_ inspect: (CGRect) -> Void = { _ in }) {
        continueAfterFailure = false
        XCUIDevice.shared.orientation = .portrait
        let app = XCUIApplication()
        defer { UITestConditions.terminateStandaloneApp(app) }
        let all = ["conversation", "meals", "photos", "files", "search", "calendar"].map { "group-" + $0 }
        assertOnePage(app, "all-groups", rows: all + ["notice-line"], inspect)
        assertOnePage(app, "all-groups-with-vendor", rows: all + ["vendor-line", "notice-line"], inspect)
        assertOnePage(app, "voice-tools", rows: ["group-conversation", "notice-line"], inspect)
    }

    private func assertOnePage(_ app: XCUIApplication, _ consent: String, rows: [String], _ inspect: (CGRect) -> Void) {
        app.terminate()
        app.launchArguments = [
            "-OROT_TEST_SCENARIO", "external-consent", "-OROT_EXTERNAL_CONSENT", consent,
            "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryL",
            "-AppleLanguages", "(ko)", "-AppleLocale", "ko_KR",
        ]
        app.launch()
        let allow = UITestConditions.element(app, Consent.allow)
        let cancel = UITestConditions.element(app, Consent.cancel)
        XCTAssertTrue(allow.waitForAppearance(), app.debugDescription)
        XCTAssertTrue(Consent.waitUntilPressable(allow) && Consent.waitUntilPressable(cancel), app.debugDescription)
        NavigationGeometryUITestConditions.captureScreen(app, name: "external-consent-\(consent)", testCase: self)

        let window = app.windows.firstMatch.frame
        recordFrames(app, consent, ["body", "footer", "recipient"] + rows, window: window)
        inspect(window)
        // An unknown text size draws every text at one small size, which would make any page fit.
        let title = app.staticTexts["외부 전송 동의"].firstMatch
        XCTAssertTrue(title.exists && window.contains(title.frame), app.debugDescription)
        XCTAssertGreaterThanOrEqual(title.frame.height, 33, "The title must have its ordinary size")
        XCTAssertGreaterThanOrEqual(UITestConditions.element(app, "inference-disclosure-recipient").frame.height, 23)
        XCTAssertFalse(UITestConditions.element(app, Consent.scroll).exists, "The consent must not scroll in \(window)")
        for id in ["recipient"] + rows {
            let row = UITestConditions.element(app, "inference-disclosure-" + id)
            XCTAssertTrue(row.exists, "Missing \(id) in \(consent)")
            XCTAssertTrue(window.contains(row.frame), "\(id) at \(row.frame) leaves \(window)")
            XCTAssertLessThanOrEqual(row.frame.maxY, allow.frame.minY, "\(id) must end above the buttons")
        }
        // Another model handles the calendar here, so its row names who receives it without being opened.
        if rows.contains("group-calendar") {
            let calendar = UITestConditions.element(app, "inference-disclosure-group-calendar")
            XCTAssertTrue(calendar.label.contains("OpenAI API(GPT-6-Luna)에 보내요"), calendar.label)
        }
        // The call audio and the records go to two recipients, so the closed row names both.
        if consent == "voice-tools" {
            let call = UITestConditions.element(app, "inference-disclosure-group-conversation")
            XCTAssertTrue(call.label.contains("통화 음성과 대화는 OpenAI Live API(gpt-live-1.1)에 보내요. 통화 중"), call.label)
            XCTAssertTrue(call.label.hasSuffix("등은 GPT-6-Luna에 보내요"), call.label)
            // A title of 22 points and at most four lines of 18 points.
            XCTAssertLessThanOrEqual(call.frame.height, 94.5)
        }
        // Cancel leads and the consent trails, on one line.
        XCTAssertEqual(cancel.frame.midY, allow.frame.midY, accuracy: 1)
        XCTAssertLessThan(cancel.frame.maxX, allow.frame.minX)
        for button in [cancel, allow] {
            XCTAssertGreaterThanOrEqual(button.frame.height, 44)
            XCTAssertTrue(window.contains(button.frame))
        }
    }

    /// Keeps the measured frames with the result. The heights of the body and the footer are the height of the content.
    private func recordFrames(_ app: XCUIApplication, _ consent: String, _ parts: [String], window: CGRect) {
        let frames = parts.map { part -> String in
            let element = UITestConditions.element(app, "inference-disclosure-" + part)
            return "\(part)=\(element.exists ? String(describing: element.frame) : "missing")"
        }
        let record = XCTAttachment(string: (["consent=\(consent)", "window=\(window)"] + frames).joined(separator: "\n"))
        record.name = "external-consent-frames-\(consent)"
        record.lifetime = .keepAlways
        add(record)
    }
}

/// The consent has a scroll element only while it does not fit on one page.
@MainActor
enum ExternalConsentUITestConditions {
    static let allow = "inference-disclosure-allow"
    static let cancel = "inference-disclosure-cancel"
    static let scroll = "inference-disclosure-content"

    static func scrolls(_ app: XCUIApplication) -> Bool {
        UITestConditions.element(app, scroll).exists
    }

    static func waitUntilPressable(_ element: XCUIElement) -> Bool {
        let ready = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            MainActor.assumeIsolated { element.exists && element.isHittable && element.isEnabled }
        }, object: nil)
        return UITestConditions.wait(for: [ready], on: [element]) == .completed
    }

    /// Ticks the overseas transfer row, which the sheet shows until the person selected it once.
    static func selectOverseasTransfer(_ app: XCUIApplication) {
        let button = UITestConditions.element(app, allow)
        XCTAssertTrue(button.waitForAppearance(), app.debugDescription)
        let row = UITestConditions.element(app, "inference-disclosure-overseas-transfer-checkbox")
        let known = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            MainActor.assumeIsolated { button.isEnabled || row.exists }
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [known], on: [button, row]), .completed, app.debugDescription)
        guard row.exists, !button.isEnabled else { return }
        if scrolls(app) {
            FormUITestConditions.reveal(row, in: app, scrollID: scroll)
        }
        row.tap()
        // A second call must read the new state instead of clearing the row again.
        let ticked = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            MainActor.assumeIsolated { button.isEnabled }
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [ticked], on: [button]), .completed, app.debugDescription)
    }

    /// Presses the consent button, after scrolling to it only when the page scrolls.
    @discardableResult
    static func approve(_ app: XCUIApplication) -> Bool {
        let button = UITestConditions.element(app, allow)
        XCTAssertTrue(button.waitForAppearance(), app.debugDescription)
        selectOverseasTransfer(app)
        if scrolls(app) {
            FormUITestConditions.reveal(button, in: app, scrollID: scroll)
        }
        let pressable = waitUntilPressable(button)
        XCTAssertTrue(pressable, app.debugDescription)
        guard pressable else { return false }
        button.tap()
        return true
    }
}
