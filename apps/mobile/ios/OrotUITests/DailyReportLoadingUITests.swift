import XCTest

/// Drives the real report view while only the synthetic preview read is held.
final class DailyReportLoadingUITests: OrotFailFastTestCase {
    @MainActor
    func testSavedReportRemainsUsableWhilePreviewFailsAndRetries() throws {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = DailyReportEvidenceUITestConditions.largeTextVisualArguments + ["-OROT_DAILY_REPORT_PREVIEW", "controlled"]
        app.launch()
        defer { UITestConditions.terminateStandaloneApp(app) }

        let scroll = UITestConditions.element(app, "daily-report-screen")
        let date = UITestConditions.element(app, "daily-report-date")
        let loading = scroll.staticTexts.matching(identifier: "기록과 저장된 보고서를 확인하고 있어요.").firstMatch
        let saved = DailyReportEvidenceUITestConditions.observation(in: scroll)
        let failure = scroll.staticTexts.matching(identifier: "저장된 보고서를 확인하지 못했어요. 다시 시도해 주세요.").firstMatch
        let ready = scroll.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "까지 확인한 기록 1건")).firstMatch
        let reject = app.buttons["daily-report-fixture-reject-preview"]
        let release = app.buttons["daily-report-fixture-release-preview"]
        let retry = app.buttons["다시 확인"]

        XCTAssertTrue(loading.waitForAppearance(), app.debugDescription)
        XCTAssertTrue(date.exists && date.isHittable, date.debugDescription)
        XCTAssertTrue(UITestConditions.text(date).contains("2035-01-01"))
        XCTAssertFalse(ready.exists || failure.exists)
        // Expand once before the preview settles. Subsequent checks must not mask a disclosure reset.
        try DailyReportEvidenceUITestConditions.expand(app, in: scroll)
        scroll.swipeUp()
        try assertSavedFits(saved, in: scroll, app: app)
        XCTAssertTrue(loading.exists, "Scrolling the report must leave the preview pending.")
        DailyReportEvidenceUITestConditions.attach(app, name: "daily-report-preview-pending", testCase: self)

        try DailyReportEvidenceUITestConditions.revealAndTap(reject, in: app, page: scroll, towardTop: true)
        XCTAssertTrue(failure.waitForAppearance(), app.debugDescription)
        XCTAssertFalse(loading.exists || ready.exists)
        try assertSavedFits(saved, in: scroll, app: app)
        DailyReportEvidenceUITestConditions.attach(app, name: "daily-report-preview-rejected", testCase: self)

        try DailyReportEvidenceUITestConditions.revealAndTap(retry, in: app, page: scroll, towardTop: true)
        XCTAssertTrue(loading.waitForAppearance(), app.debugDescription)
        XCTAssertFalse(failure.exists || ready.exists)
        try assertSavedFits(saved, in: scroll, app: app)
        try DailyReportEvidenceUITestConditions.revealAndTap(release, in: app, page: scroll, towardTop: true)
        XCTAssertTrue(ready.waitForAppearance(), app.debugDescription)
        XCTAssertFalse(loading.exists || failure.exists)
        try assertSavedFits(saved, in: scroll, app: app)
        DailyReportEvidenceUITestConditions.attach(app, name: "daily-report-preview-released", testCase: self)
        try DailyReportEvidenceUITestConditions.assertBothAppearancesAndFollowUp(app, scroll: scroll, requirePortrait: false, attachmentPrefix: "daily-report-preview-released", testCase: self) {
            try self.assertSavedFits(saved, in: scroll, app: app)
            XCTAssertTrue(ready.exists && !loading.exists && !failure.exists)
        }
    }

    @MainActor
    private func assertSavedFits(_ saved: XCUIElement, in scroll: XCUIElement, app: XCUIApplication) throws {
        DailyReportEvidenceUITestConditions.assertExpanded(in: scroll)
        XCTAssertTrue(saved.waitForAppearance(), app.debugDescription)
        // Reveal uses real drag gestures when needed; a partially visible label is insufficient.
        let frame = try XCTUnwrap(DailyReportEvidenceUITestConditions.reveal(saved, in: app, page: scroll))
        XCTAssertTrue(saved.exists && saved.isHittable, saved.debugDescription)
        try DailyReportEvidenceUITestConditions.assertNavigationClearance(app, target: saved, scroll: scroll, testCase: self, requirePortrait: false, revealedFrame: frame)
    }
}

/// The shared saved-report presenter mounts retained evidence only when this actual disclosure is open.
@MainActor
enum DailyReportEvidenceUITestConditions {
    static let visualArguments = ["-OROT_TEST_SCENARIO", "daily-report-visual", "-OROT_TEST_UI_GEOMETRY", "YES", "-OROT_TEST_NAVIGATION_OBSERVATION", "YES", "-AppleLanguages", "(ko)", "-AppleLocale", "ko_KR"]
    static let largeTextVisualArguments = visualArguments + ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"] + AppearanceUITestConditions.observationArguments

    static func attach(_ app: XCUIApplication, name: String, testCase: XCTestCase) {
        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = name
        screenshot.lifetime = .keepAlways
        testCase.add(screenshot)
        let hierarchy = XCTAttachment(string: app.debugDescription)
        hierarchy.name = "\(name)-accessibility"
        hierarchy.lifetime = .keepAlways
        testCase.add(hierarchy)
    }

    static func observation(in scroll: XCUIElement) -> XCUIElement {
        // Fabric exposes the same rendered text as nested accessibility elements.
        scroll.staticTexts.matching(identifier: "합성 심박수 기록은 72회예요.").firstMatch
    }

    /// The tagged report wrapper identifies its AX owner; the native child supplies the actual scroll viewport.
    static func ownedViewport(_ app: XCUIApplication, page: XCUIElement) throws -> (window: XCUIElement, scroll: XCUIElement) {
        let owner = try FormWindowOwnership.resolveStage(app, observed: nil, required: ["daily-report-screen", "navigation-visible-viewport", "navigation-content-region"])
        let ownedPage = owner.descendants(matching: .any).matching(identifier: "daily-report-screen").firstMatch
        let scroll = page.elementType == .scrollView ? page : page.scrollViews.firstMatch
        let ownedScroll = ownedPage.elementType == .scrollView ? ownedPage : ownedPage.scrollViews.firstMatch
        guard page.exists, ownedPage.exists, FormScrollGeometry.stableStageFrame(page.frame, ownedPage.frame),
              ownedPage.elementType == .scrollView || ownedPage.scrollViews.count == 1,
              scroll.exists, ownedScroll.exists, ownedScroll.scrollViews.count == 0,
              FormScrollGeometry.stableStageFrame(scroll.frame, ownedScroll.frame)
        else {
            throw ViewportError.unownedScroll
        }
        return (owner, ownedScroll)
    }

    static func assertPortrait(_ current: [String: Any], owner: XCUIElement, bounds: [String: Double]) throws {
        let width = try CGFloat(XCTUnwrap(bounds["width"]))
        let height = try CGFloat(XCTUnwrap(bounds["height"]))
        let orientation = try XCTUnwrap(current["sceneOrientation"] as? Int)
        guard owner.frame.width < owner.frame.height, width < height, [1, 2].contains(orientation),
              abs(owner.frame.width - width) <= 0.5, abs(owner.frame.height - height) <= 0.5
        else {
            XCTFail("The real report window and current UIKit scene must both be portrait: AX=\(owner.frame), native=\(width)×\(height), orientation=\(orientation)")
            throw ViewportError.notPortrait
        }
    }

    private enum ViewportError: Error {
        case unownedScroll, notPortrait
    }

    static func reveal(_ target: XCUIElement, in app: XCUIApplication, page: XCUIElement, towardTop: Bool = false) -> CGRect? {
        guard target.exists else { XCTFail("Saved-report reveal target is absent"); return nil }
        let role = target.elementType
        let label = target.label
        let scroll = page.elementType == .scrollView ? page : page.scrollViews.firstMatch
        let predicate = NSPredicate(format: "label == %@", label)
        func matches(_ root: XCUIElement) -> [XCUIElement] {
            root.descendants(matching: role).matching(predicate).allElementsBoundByIndex
        }
        func leaves(_ root: XCUIElement) -> [XCUIElement] {
            matches(root).filter { $0.descendants(matching: role).matching(predicate).count == 0 }
        }
        return FormUITestConditions.reveal(target, in: app, scroll: scroll, towardTop: towardTop, keyboardMayBeVisible: false, windowResolver: {
            guard let owned = try? ownedViewport(app, page: page) else {
                XCTFail("Saved-report stage has no unique AX window owner")
                return nil
            }
            // Equal offscreen/empty target projections still identify a target; measured reveal proves final visibility.
            guard target.exists, !label.isEmpty, target.label == label, leaves(app).count == 1,
                  leaves(owned.window).count == 1, leaves(owned.scroll).count == 1,
                  role == .staticText || matches(owned.scroll).count == 1,
                  matches(owned.scroll).contains(where: { $0.frame == target.frame || FormScrollGeometry.stableStageFrame($0.frame, target.frame) })
            else {
                XCTFail("Saved-report scroll or target is not uniquely owned: \(label)")
                return nil
            }
            return owned.window
        })
    }

    static func revealAndTap(_ target: XCUIElement, in app: XCUIApplication, page: XCUIElement, towardTop: Bool) throws {
        _ = try XCTUnwrap(reveal(target, in: app, page: page, towardTop: towardTop))
        XCTAssertTrue(target.isEnabled && target.isHittable, target.debugDescription)
        target.tap()
    }

    static func expand(_ app: XCUIApplication, in scroll: XCUIElement) throws {
        let expand = scroll.buttons["근거 기록 보기"]
        XCTAssertTrue(expand.waitForAppearance(), app.debugDescription)
        XCTAssertEqual(scroll.buttons.matching(identifier: "근거 기록 보기").count, 1)
        XCTAssertFalse(observation(in: scroll).exists, "Retained evidence starts collapsed for this saved revision")
        XCTAssertFalse(scroll.buttons["근거 기록 접기"].exists)
        try revealAndTap(expand, in: app, page: scroll, towardTop: false)
        XCTAssertTrue(observation(in: scroll).waitForAppearance(), app.debugDescription)
        assertExpanded(in: scroll)
    }

    static func assertExpanded(in scroll: XCUIElement) {
        XCTAssertEqual(scroll.buttons.matching(identifier: "근거 기록 접기").count, 1)
        XCTAssertFalse(scroll.buttons["근거 기록 보기"].exists)
        XCTAssertTrue(observation(in: scroll).exists, "An unchanged saved revision must retain its open evidence")
    }

    static func collapse(_ app: XCUIApplication, in scroll: XCUIElement) throws {
        assertExpanded(in: scroll)
        let collapse = scroll.buttons["근거 기록 접기"]
        try revealAndTap(collapse, in: app, page: scroll, towardTop: true)
        XCTAssertTrue(scroll.buttons["근거 기록 보기"].waitForAppearance(), app.debugDescription)
        XCTAssertFalse(observation(in: scroll).exists)
    }

    /// Require positive fresh UIKit admission; a hinge or an observed horizontal toolbar alone cannot choose a layout.
    static func assertNavigationClearance(_ app: XCUIApplication, target: XCUIElement, scroll: XCUIElement, testCase: XCTestCase, requirePortrait: Bool, revealedFrame: CGRect) throws {
        let (report, current, native, bounds) = try navigationReceipt(app, testCase: testCase, attachmentName: "daily-report-navigation")
        let vertical: Bool?
        if #available(iOS 27.1, *) {
            XCTAssertTrue([current, native].allSatisfy { $0["reservedRegionsSupported"] as? Bool == true })
            vertical = try XCTUnwrap(current["hasVerticalIndicator"] as? Bool)
        } else {
            // The old runtime cannot observe vertical indicators; it must prove the actual ordinary top layout below.
            XCTAssertTrue(current["hasVerticalIndicator"] is NSNull)
            XCTAssertTrue([current, native].allSatisfy { $0["reservedRegionsSupported"] as? Bool == false && ($0["reservedRegions"] as? [[String: Any]])?.count == 0 })
            vertical = nil
        }
        let bar = try NavigationUITestConditions.navigationAction(app, "navigation-tab-overview").toolbar.frame
        let controls = try XCTUnwrap(current["navigationControls"] as? [String: Any])
        XCTAssertEqual(controls["truncated"] as? Bool, false)
        let frames = try XCTUnwrap(controls["frames"] as? [[String: Any]])
            .filter { $0["identifier"] as? String == "navigation-root-tabs-glass-backdrop" }
        XCTAssertEqual(frames.count, 1, "A native root dock must have exactly one measured owner")
        let measured = try XCTUnwrap(frames.first?["frame"] as? [String: Double])
        let owned = try ownedViewport(app, page: scroll)
        let owner = owned.window
        XCTAssertEqual(owner.frame.width, try CGFloat(XCTUnwrap(bounds["width"])), accuracy: 0.5)
        XCTAssertEqual(owner.frame.height, try CGFloat(XCTUnwrap(bounds["height"])), accuracy: 0.5)
        if requirePortrait {
            try assertPortrait(current, owner: owner, bounds: bounds)
        }
        XCTAssertTrue(FormScrollGeometry.stableStageFrame(revealedFrame, target.frame), target.debugDescription)
        // UIKit publishes window-local points; compare the same native root to its XCUI screen frame.
        XCTAssertEqual(bar.minX, try owner.frame.minX + CGFloat(XCTUnwrap(measured["x"])) - CGFloat(XCTUnwrap(bounds["x"])), accuracy: 1)
        XCTAssertEqual(bar.minY, try owner.frame.minY + CGFloat(XCTUnwrap(measured["y"])) - CGFloat(XCTUnwrap(bounds["y"])), accuracy: 1)
        XCTAssertEqual(bar.width, try CGFloat(XCTUnwrap(measured["width"])), accuracy: 1)
        XCTAssertEqual(bar.height, try CGFloat(XCTUnwrap(measured["height"])), accuracy: 1)
        let viewport = owner.frame.intersection(owned.scroll.frame)
        XCTAssertTrue(viewport.intersects(target.frame))
        XCTAssertTrue(viewport.insetBy(dx: -1, dy: -1).contains(revealedFrame) && viewport.insetBy(dx: -1, dy: -1).contains(target.frame), target.debugDescription)
        if vertical == true {
            let side = try XCTUnwrap(native["navigationSide"] as? String)
            let receipt = try XCTUnwrap(native["attachedRailReceipt"] as? String)
            XCTAssertFalse(receipt.isEmpty)
            XCTAssertNil(native["systemTopBarFrame"])
            XCTAssertGreaterThan(bar.height, bar.width)
            try NavigationGeometryUITestConditions.captureBoundary(app, navigationID: "navigation-tab-overview", name: "daily-report-side-boundary", testCase: testCase, requireCurrentNavigation: true)
            switch side {
            case "right": XCTAssertLessThanOrEqual(target.frame.maxX, bar.minX + 0.5)
            case "left": XCTAssertGreaterThanOrEqual(target.frame.minX, bar.maxX - 0.5)
            default: XCTFail("A vertical indicator requires a measured attached side")
            }
        } else {
            XCTAssertEqual(native["navigationSide"] as? String, "bottom")
            XCTAssertNil(native["attachedRailReceipt"])
            if vertical == false {
                try NavigationBottomGapUITestConditions.verifyTopIndicatorBottomNavigation(app, testCase: testCase, captured: report)
            } else {
                try verifyOrdinaryTopNavigation(app, report: report, native: native, owner: owner, bar: bar, testCase: testCase)
            }
            XCTAssertLessThanOrEqual(target.frame.maxY, bar.minY + 0.5)
            // The visual fixture has a root Settings tab, not a floating page action.
            let settings = try NavigationUITestConditions.navigationAction(app, "navigation-tab-settings")
            XCTAssertEqual(settings.toolbar.identifier, "navigation-root-tabs-glass-backdrop")
            XCTAssertTrue(FormScrollGeometry.containsNavigationControl(settings.control.frame, in: bar))
            XCTAssertTrue(settings.control.isHittable && owner.frame.contains(settings.control.frame))
            XCTAssertEqual(app.buttons.matching(identifier: "navigation-tab-settings").count, 1)
            XCTAssertGreaterThan(settings.control.frame.midY, owner.frame.midY)
            XCTAssertFalse(target.frame.intersects(settings.control.frame))
        }
    }
}
