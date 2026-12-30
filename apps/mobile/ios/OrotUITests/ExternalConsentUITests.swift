import XCTest

/// The production consent for each kind of information, on one page at the ordinary text size.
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

    /// The settings show both stored consents, withdraw each one and keep that after a relaunch.
    func testStoredConsentRowsAreReadAndWithdrawnOnAnOrdinaryIPhone() throws {
        typealias Page = SettingsConsentUITestConditions
        continueAfterFailure = false
        XCUIDevice.shared.orientation = .portrait
        let app = XCUIApplication()
        defer { UITestConditions.terminateStandaloneApp(app) }
        Page.launchWithStoredConsents(app)
        try RoutesAppearanceUITestConditions.prepare(app)
        NavigationUITestConditions.route(app, markers: ["rag-conversation-screen"])
        func openPolicy() throws {
            try NavigationUITestConditions.openTab(app, "settings", markers: ["settings-title"])
            Page.openPolicy(app)
        }
        try openPolicy()
        Page.capture(app, "iphone", testCase: self)
        Page.readBothNotices(app, testCase: self)
        // The overseas row first here and the external AI row first on the Duo, so each is withdrawn alone.
        Page.withdraw(app, Page.overseas, thenTransfer: true, overseas: false)
        Page.relaunch(app)
        try openPolicy()
        Page.assertRows(app, transfer: true, overseas: false)
        Page.capture(app, "iphone-overseas-withdrawn", testCase: self)
        Page.withdraw(app, Page.transfer, thenTransfer: false, overseas: false)
        Page.relaunch(app)
        try openPolicy()
        Page.assertRows(app, transfer: false, overseas: false)
        Page.capture(app, "iphone-withdrawn", testCase: self)
    }

    private func assertEveryConsentFitsOnePage(_ inspect: (CGRect) -> Void = { _ in }) {
        continueAfterFailure = false
        XCUIDevice.shared.orientation = .portrait
        let app = XCUIApplication()
        defer { UITestConditions.terminateStandaloneApp(app) }
        assertOnePage(app, "all-groups", item: "외부 AI 전송 동의", inspect)
        assertOnePage(app, "all-groups-with-vendor", item: "외부 AI 전송 동의", vendor: true, inspect)
        assertOnePage(app, "voice-tools", item: "외부 AI 전송 동의", inspect)
        assertOnePage(app, "literature", item: "외부 검색 전송 동의", inspect)
        assertLargestTextStaysReachable(app)
    }

    private func launch(_ app: XCUIApplication, _ consent: String, size: String) {
        app.terminate()
        app.launchArguments = [
            "-OROT_TEST_SCENARIO", "external-consent", "-OROT_EXTERNAL_CONSENT", consent,
            "-UIPreferredContentSizeCategoryName", size,
            "-AppleLanguages", "(ko)", "-AppleLocale", "ko_KR",
        ]
        app.launch()
        XCTAssertTrue(UITestConditions.element(app, Consent.overseas).waitForAppearance(), app.debugDescription)
    }

    private func capture(_ app: XCUIApplication, _ name: String) {
        NavigationGeometryUITestConditions.captureScreen(app, name: "external-consent-\(name)", testCase: self)
    }

    private func assertOnePage(_ app: XCUIApplication, _ consent: String, item: String, vendor: Bool = false,
                               _ inspect: (CGRect) -> Void)
    {
        launch(app, consent, size: "UICTContentSizeCategoryL")
        let window = app.windows.firstMatch.frame
        let parts = ["title", "recipient"] + (vendor ? ["vendor-line"] : []) +
            ["all-checkbox", "transfer-checkbox", "overseas-transfer-checkbox", "caption", "allow", "cancel"]
        recordFrames(app, consent, parts, window: window)
        capture(app, consent)
        inspect(window)
        // An unknown text size draws every text at one small size, which would make any page fit.
        XCTAssertGreaterThanOrEqual(UITestConditions.element(app, "inference-disclosure-title").frame.height, 41)
        var previous: CGRect?
        for id in parts {
            let part = UITestConditions.element(app, "inference-disclosure-" + id)
            XCTAssertTrue(part.exists, "Missing \(id) in \(consent)")
            XCTAssertTrue(window.contains(part.frame), "\(id) at \(part.frame) leaves \(window)")
            if let previous {
                XCTAssertLessThanOrEqual(previous.maxY, part.frame.minY + 1, "\(id) is out of order")
            }
            previous = part.frame
        }
        let transfer = UITestConditions.element(app, Consent.transfer)
        let overseas = UITestConditions.element(app, Consent.overseas)
        XCTAssertEqual(transfer.label, "필수, " + item)
        XCTAssertEqual(overseas.label, "필수, 개인정보 국외 이전 동의")
        let allow = UITestConditions.element(app, Consent.allow)
        XCTAssertFalse(allow.isEnabled, "Every item starts unticked")

        // The full text opens over the page and changes no tick.
        for (title, id) in [(item, "inference-disclosure"), ("개인정보 국외 이전 동의", "overseas")] {
            app.buttons["\(title) 전체 보기"].tap()
            readToTheEnd(app, id, name: consent + "-full-text-" + id)
            XCTAssertTrue(Consent.waitUntilPressable(UITestConditions.element(app, Consent.all)), app.debugDescription)
            XCTAssertFalse(allow.isEnabled)
        }

        Consent.tickItems(app)
        for button in [allow, UITestConditions.element(app, Consent.cancel)] {
            XCTAssertTrue(Consent.waitUntilPressable(button), app.debugDescription)
            XCTAssertGreaterThanOrEqual(button.frame.height, 44)
        }
        capture(app, consent + "-ticked")
    }

    /// One close control stays in one place while the document scrolls below or beside it.
    private func readToTheEnd(_ app: XCUIApplication, _ id: String, name: String) {
        let close = UITestConditions.element(app, "privacy-notice-modal-close-" + id)
        XCTAssertTrue(Consent.waitUntilPressable(close), app.debugDescription)
        let place = close.frame
        let document = UITestConditions.element(app, "privacy-notice-modal-scroll-" + id)
        let window = app.windows.firstMatch.frame
        // The scroll indicator follows this edge, outside the side area of a Duo.
        XCTAssertEqual(document.frame.maxX, window.maxX, accuracy: 1)
        let title = UITestConditions.element(app, "privacy-notice-modal-title-" + id)
        XCTAssertTrue(title.isHittable)
        let titleTop = title.frame.minY
        XCTAssertGreaterThanOrEqual(title.frame.height, 41)
        // The frame of the title holds the room it leaves for a close control on its line.
        if title.frame.intersects(place) {
            // Its first line, 41 points high, stands beside the control; a long title goes on below.
            XCTAssertEqual(title.frame.minY + 20.5, place.midY, accuracy: 2)
        }
        for position in ["top", "middle", "end"] {
            XCTAssertTrue(close.isHittable, position)
            XCTAssertEqual(close.frame, place, position)
            let closes = app.buttons.matching(NSPredicate(format: "label IN %@", ["현재 화면 닫기", "닫기"]))
            XCTAssertEqual(closes.allElementsBoundByIndex.filter(\.isHittable).count, 1, position)
            capture(app, name + "-" + position)
            for _ in 0 ..< (position == "top" ? 1 : 8) where position != "end" {
                document.swipeUp(velocity: .fast)
            }
        }
        // The last line rests above the home indicator, with no further empty space below its card.
        // A text that fits the window does not scroll, so its title stays and the rest of the page is free.
        if let last = document.staticTexts.allElementsBoundByIndex.last {
            XCTAssertTrue(last.isHittable)
            XCTAssertLessThanOrEqual(last.frame.maxY, window.maxY)
            if abs(title.frame.minY - titleTop) > 1 {
                XCTAssertLessThanOrEqual(window.maxY - last.frame.maxY, 68)
            }
        }
        close.tap()
    }

    /// The largest text scrolls as one page; every control is still a whole target.
    private func assertLargestTextStaysReachable(_ app: XCUIApplication) {
        launch(app, "all-groups-with-vendor", size: "UICTContentSizeCategoryAccessibilityXXXL")
        capture(app, "largest-text")
        for id in [Consent.all, Consent.transfer, Consent.overseas, Consent.cancel] {
            let control = UITestConditions.element(app, id)
            FormUITestConditions.reveal(control, in: app, scrollID: Consent.scroll)
            XCTAssertTrue(control.isHittable, id)
            XCTAssertGreaterThanOrEqual(control.frame.height, 44)
        }
        capture(app, "largest-text-end")
    }

    /// Keeps the measured frames with the result.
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

/// The controls of the one consent layout. Its page is always one scroll view.
@MainActor
enum ExternalConsentUITestConditions {
    static let allow = "inference-disclosure-allow"
    static let cancel = "inference-disclosure-cancel"
    static let all = "inference-disclosure-all-checkbox"
    static let transfer = "inference-disclosure-transfer-checkbox"
    static let overseas = "inference-disclosure-overseas-transfer-checkbox"
    static let scroll = "inference-disclosure-content"

    static func waitUntilPressable(_ element: XCUIElement) -> Bool {
        let ready = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            MainActor.assumeIsolated { element.exists && element.isHittable && element.isEnabled }
        }, object: nil)
        return UITestConditions.wait(for: [ready], on: [element]) == .completed
    }

    /// Ticks every required item. The overseas item is there until the person selected it once.
    static func tickItems(_ app: XCUIApplication) {
        let button = UITestConditions.element(app, allow)
        let every = UITestConditions.element(app, all)
        XCTAssertTrue(every.waitForAppearance(), app.debugDescription)
        guard !button.isEnabled else { return }
        FormUITestConditions.reveal(every, in: app, scrollID: scroll)
        every.tap()
        let ticked = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            MainActor.assumeIsolated { button.isEnabled }
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [ticked], on: [button]), .completed, app.debugDescription)
    }

    /// Ticks the items, then presses the consent button.
    @discardableResult
    static func approve(_ app: XCUIApplication) -> Bool {
        tickItems(app)
        let button = UITestConditions.element(app, allow)
        FormUITestConditions.reveal(button, in: app, scrollID: scroll)
        let pressable = waitUntilPressable(button)
        XCTAssertTrue(pressable, app.debugDescription)
        guard pressable else { return false }
        button.tap()
        return true
    }
}
