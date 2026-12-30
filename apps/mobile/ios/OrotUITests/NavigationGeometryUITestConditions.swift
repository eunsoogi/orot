import XCTest

/// Uses current UIKit and committed shared geometry instead of XCTest's rotated application envelope.
@MainActor
enum NavigationGeometryUITestConditions {
    struct Snapshot {
        let window: CGRect
        let available: CGRect
        let fontScale: Double
        let regions: [[String: Any]]
    }

    static func snapshot(_ app: XCUIApplication, after requestedAt: Double? = nil,
                         width: CGFloat? = nil, differs: Bool = false) throws -> Snapshot
    {
        var observed: Snapshot?
        var attempts = 0
        let ready = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            attempts += 1
            let log: (String) -> Void = { stage in
                NavigationWindowGeometryUITestConditions.logSettingsProbe(stage, attempt: attempts, app: app, requestedAt: requestedAt)
            }
            guard let value = read(app, after: requestedAt, log: log) else { log("not-ready"); return false }
            if let width {
                let changed = abs(value.window.width - width) > 0.5
                guard changed == differs else { log("width-mismatch"); return false }
            }
            log("ready")
            observed = value
            return true
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [ready], on: [UITestConditions.element(app, "navigation-test-observation")]), .completed)
        return try XCTUnwrap(observed)
    }

    private static func read(_ app: XCUIApplication, after requestedAt: Double?, log: (String) -> Void) -> Snapshot? {
        guard let text = NavigationWindowGeometryUITestConditions.settingsMarkerValue(app, log: log),
              let report = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any],
              let reference = report["windowGeometry"] as? [String: Any],
              let window = rect(reference["windowBounds"]),
              let lifecycle = report["lifecycle"] as? [[String: Any]],
              let native = lifecycle.last(where: { $0["event"] as? String == "window-geometry-context" }),
              let shared = lifecycle.last(where: { $0["event"] as? String == "navigation-content-frame" }),
              let nativeAt = native["atMs"] as? Double, let sharedAt = shared["atMs"] as? Double,
              let nativeJSON = native["normalizedSnapshot"] as? String,
              let sharedJSON = shared["frame"] as? String,
              let committed = try? JSONSerialization.jsonObject(with: Data(nativeJSON.utf8)) as? [String: Any],
              let frame = try? JSONSerialization.jsonObject(with: Data(sharedJSON.utf8)) as? [String: Any],
              let nativeWindow = rect(committed["windowBounds"]), let sharedWindow = rect(frame["windowFrame"]),
              let available = rect(frame["availableContentFrame"]),
              let active = lifecycle.last(where: { $0["event"] as? String == "adaptive-columns-layout" && $0["active"] as? Bool == true }),
              let scaleText = active["fontScale"] as? String, let scale = Double(scaleText),
              let regions = reference["reservedRegions"] as? [[String: Any]]
        else { return nil }
        // Both events must be newer than this request: an old matching receipt cannot prove rotation or return.
        if let requestedAt, min(nativeAt, sharedAt) <= requestedAt {
            return nil
        }
        guard sameWindow(window, nativeWindow), sameWindow(window, sharedWindow) else { return nil }
        return Snapshot(window: window, available: available, fontScale: scale, regions: regions)
    }

    private static func sameWindow(_ first: CGRect, _ second: CGRect) -> Bool {
        abs(first.minX - second.minX) < 0.5 && abs(first.minY - second.minY) < 0.5 &&
            abs(first.width - second.width) < 0.5 && abs(first.height - second.height) < 0.5
    }

    private static func rect(_ value: Any?) -> CGRect? {
        guard let value = value as? [String: Double], let x = value["x"], let y = value["y"],
              let width = value["width"], let height = value["height"] else { return nil }
        return CGRect(x: x, y: y, width: width, height: height)
    }

    /// Measure and activate Back after reflow. Settled frames do not establish overlay callback order.
    static func verifyUpperRightBack(_ app: XCUIApplication, testCase: XCTestCase) throws {
        let action = try NavigationUITestConditions.navigationAction(app, "navigation-back")
        let back = action.control.frame
        let report = try XCTUnwrap(NavigationUITestConditions.observationSnapshot(app, testCase: testCase, attachmentName: "health-data-back-window"))
        let native = try XCTUnwrap(report["windowGeometry"] as? [String: Any])
        let window = try XCTUnwrap(rect(native["windowBounds"]))
        let insets = try XCTUnwrap(native["safeAreaInsets"] as? [String: Double])
        // Keep the inset in CGRect's scalar type for the occlusion maximum.
        let safeTop = try window.minY + CGFloat(XCTUnwrap(insets["top"]))
        let regions = try XCTUnwrap(native["reservedRegions"] as? [[String: Any]])
        XCTAssertEqual(native["reservedRegionsSupported"] as? Bool, true, "Use the Duo window's real reserved geometry")
        let blockedTop = regions.filter { $0["isActive"] as? Bool == true && $0["kind"] as? String == "occlusion" }
            .compactMap { rect($0["frame"]) }
            .filter { $0.minX < back.maxX && $0.maxX > back.minX && $0.minY <= safeTop + 1 }
            .map(\.maxY).max() ?? safeTop
        XCTAssertTrue(window.contains(back) && back.minX > window.midX)
        XCTAssertTrue(action.control.isEnabled && action.toolbar.isHittable)
        XCTAssertEqual(back.minY, max(safeTop, blockedTop) + 4, accuracy: 1, "Back must use the upper safe slot with the shared four-point gutter")
        try NavigationUITestConditions.tapNavigation(app, "navigation-back")
    }

    static func expectsStacked(_ app: XCUIApplication, host: CGRect) throws -> Bool {
        let value = try snapshot(app)
        let readable = host.intersection(value.available)
        XCTAssertFalse(readable.isNull || readable.isEmpty)
        for region in value.regions where region["isActive"] as? Bool == true {
            guard let frame = rect(region["frame"]) else { continue }
            // UIViewReservedRegion.frame already includes the margins; the oracle must not reserve them twice.
            XCTAssertFalse(readable.intersects(frame), "A split/occluded panel needs an explicit region-aware oracle")
        }
        // This uninterrupted Settings layout requires two 320pt columns, scaled for text, and a 24pt gap.
        return readable.width < 640 * max(1, value.fontScale) + 24
    }

    /// Retains native containment, mutually exclusive axes and measured rail clearance.
    static func verifyPanels(_ app: XCUIApplication, prefix: String, navigationID: String, testCase: XCTestCase) throws -> Bool {
        let panels = ["primary", "secondary", "host"].map { UITestConditions.element(app, "\(prefix)-\($0)") }
        XCTAssertTrue(panels.allSatisfy { $0.waitForAppearance() })
        let primaryFrame = panels[0].frame, secondaryFrame = panels[1].frame
        let hostFrame = panels[2].frame.insetBy(dx: -1, dy: -1)
        XCTAssertTrue(hostFrame.contains(primaryFrame) && hostFrame.contains(secondaryFrame))
        let columns = abs(primaryFrame.minY - secondaryFrame.minY) <= 1 && primaryFrame.maxX <= secondaryFrame.minX + 1
        let stacked = abs(primaryFrame.minX - secondaryFrame.minX) <= 1 && primaryFrame.maxY <= secondaryFrame.minY + 1
        XCTAssertNotEqual(columns, stacked, "Panels must classify as exactly columns or stacked")
        let toolbar = try NavigationUITestConditions.navigationAction(app, navigationID).toolbar
        try NavigationUITestConditions.panelSnapshot(app, frames: ["window": app.frame, "host": panels[2].frame, "primary": primaryFrame, "secondary": secondaryFrame, "navigation": toolbar.frame], testCase: testCase)
        guard toolbar.frame.height > toolbar.frame.width else { return stacked }
        XCTAssertLessThanOrEqual(max(primaryFrame.maxX, secondaryFrame.maxX), toolbar.frame.minX + 1)
        return stacked
    }

    /// Returns the measured navigation rail frame, or the content frame of an edge-swipe route, after native and shared geometry agree.
    @discardableResult
    static func captureBoundary(_ app: XCUIApplication, navigationID: String, name: String, testCase: XCTestCase, requireCurrentNavigation: Bool = false) throws -> CGRect {
        if navigationID == "navigation-back", case let .edgeSwipe(region) = try NavigationUITestConditions.backPresentation(app) {
            return try captureEdgeSwipeBoundary(app, region: region, name: name, testCase: testCase)
        }
        let content = UITestConditions.element(app, "navigation-content-region")
        XCTAssertTrue(content.exists && !content.frame.isEmpty)
        let action = try NavigationUITestConditions.navigationAction(app, navigationID)
        let marker = UITestConditions.element(app, "navigation-test-observation")
        // Preserve independent numeric pairs even when a later completion predicate never matches.
        let initialContentFrame = content.frame, initialNavigationFrame = action.toolbar.frame
        try NavigationUITestConditions.panelSnapshot(app, frames: ["content": initialContentFrame, "navigation": initialNavigationFrame], testCase: testCase)
        let initial = NavigationUITestConditions.observationSnapshot(app, testCase: testCase, attachmentName: "boundary-before-comparison")
        if requireCurrentNavigation {
            assertCurrentNavigation(initial, content: initialContentFrame, navigation: initialNavigationFrame, root: navigationID.hasPrefix("navigation-tab-"))
        }
        if let lifecycle = initial?["lifecycle"] as? [[String: Any]],
           let event = lifecycle.last(where: { $0["event"] as? String == "navigation-content-frame" }),
           let json = event["frame"] as? String,
           let shared = try? JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any],
           let available = rect(shared["availableContentFrame"]), let navigation = rect(shared["navigationFrame"])
        {
            let diagnostic = ["contentMatches": sameWindow(initialContentFrame, available), "navigationMatches": sameWindow(initialNavigationFrame, navigation)]
            let attachment = try XCTAttachment(data: JSONSerialization.data(withJSONObject: diagnostic), uniformTypeIdentifier: "public.json")
            attachment.name = "boundary-comparison-results"
            attachment.lifetime = .keepAlways
            testCase.add(attachment)
        }
        var last: [String: Any]?
        let ready = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            guard marker.exists,
                  let report = try? JSONSerialization.jsonObject(with: Data(UITestConditions.text(marker).utf8)) as? [String: Any],
                  let lifecycle = report["lifecycle"] as? [[String: Any]],
                  let event = lifecycle.last(where: { $0["event"] as? String == "navigation-content-frame" }),
                  let json = event["frame"] as? String,
                  let shared = try? JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any],
                  let available = rect(shared["availableContentFrame"]),
                  let navigation = rect(shared["navigationFrame"])
            else { return false }
            last = shared
            return sameWindow(content.frame, available) && sameWindow(action.toolbar.frame, navigation)
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [ready], on: [marker, content, action.toolbar]), .completed, "Native content and navigation must match their reported window frames")
        let measuredContent = content.frame, measuredBar = action.toolbar.frame
        if measuredBar.height > measuredBar.width {
            let shared = try XCTUnwrap(last)
            let window = try XCTUnwrap(rect(shared["windowFrame"]))
            let available = try XCTUnwrap(rect(shared["availableContentFrame"]))
            let isRight = shared["side"] as? String == "right"
            let laneCenter = isRight ? (available.maxX + window.maxX) / 2 : (window.minX + available.minX) / 2
            let fullWidth = rect(shared["viewportFrame"]).map { abs($0.minX - window.minX) <= 0.5 && abs($0.maxX - window.maxX) <= 0.5 } ?? false
            let observed = isRight && fullWidth && NavigationMeasuredReservation.matches(shared, window: window, available: available)
            let centerX = laneCenter + (!isRight && NavigationMeasuredReservation.leftSplit(shared, window: window) ? 35.0 / 6.0 : (observed ? -35.0 / 6.0 : 0))
            XCTAssertEqual(measuredBar.width, 48, accuracy: 0.5)
            XCTAssertEqual(measuredBar.midX, centerX, accuracy: 0.5, "The rail must match its measured side-lane placement")
            if observed {
                XCTAssertEqual(window.maxX - measuredBar.maxX - 18, 18 - (measuredBar.minX - available.maxX), accuracy: 0.5,
                               "Moving the rail must redistribute, not expand, the reserved lane")
            }
            XCTAssertEqual(action.control.frame.midX, centerX, accuracy: 0.5,
                           "Native control \(navigationID) must share the measured rail center")
            XCTAssertFalse(measuredContent.intersects(measuredBar))
        }
        try NavigationUITestConditions.panelSnapshot(app, frames: ["content": measuredContent, "navigation": measuredBar, "control": action.control.frame], testCase: testCase)
        captureScreen(app, name: name, testCase: testCase)
        return measuredBar
    }

    /// After the keyboard and actual controls settle, compare numbers instead of waiting for a missing event.
    private static func assertCurrentNavigation(_ report: [String: Any]?, content: CGRect, navigation: CGRect, root: Bool) {
        guard let reference = report?["windowGeometry"] as? [String: Any],
              let controls = reference["navigationControls"] as? [String: Any],
              controls["truncated"] as? Bool == false,
              let frames = controls["frames"] as? [[String: Any]],
              let lifecycle = report?["lifecycle"] as? [[String: Any]],
              let event = lifecycle.last(where: { $0["event"] as? String == "navigation-content-frame" }),
              let json = event["frame"] as? String,
              let shared = try? JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any],
              let available = rect(shared["availableContentFrame"]), let reported = rect(shared["navigationFrame"])
        else { return XCTFail("Current native and shared frame observations must be available") }
        let identifier = root ? "navigation-root-tabs-glass-backdrop" : "navigation-toolbar"
        let candidates = frames.filter { $0["identifier"] as? String == identifier }
        XCTAssertEqual(candidates.count, 1, "The active contextual toolbar must be unambiguous")
        guard let native = candidates.first.flatMap({ rect($0["frame"]) }) else { return }
        XCTAssertTrue(sameWindow(native, navigation), "UIKit \(native) and XCUI \(navigation) must identify the same settled controls")
        XCTAssertTrue(sameWindow(content, available), "Current content \(content) must match shared available \(available)")
        XCTAssertTrue(sameWindow(navigation, reported), "Current toolbar \(navigation) must match shared navigation \(reported)")
    }

    /// Returns the recording route's measured UIWindow frame after checking its content and actions.
    @discardableResult
    static func captureRecordingBoundary(_ app: XCUIApplication, testCase: XCTestCase) throws -> CGRect {
        // Recording capture is fullscreen; the removed scroll container is not a route-ready signal.
        NavigationUITestConditions.route(app, markers: ["recording-controls-fullscreen"])
        return try captureBoundary(app, navigationID: "navigation-back", name: "recording-content-boundary", testCase: testCase)
    }

    /// Measure child viewports independently; scrollable content may extend vertically but never into the rail.
    static func captureChildBoundary(_ app: XCUIApplication, viewportIDs: [String], name: String, testCase: XCTestCase, navigationID: String = "navigation-back") throws {
        try captureBoundary(app, navigationID: navigationID, name: name, testCase: testCase)
        let available = UITestConditions.element(app, "navigation-content-region").frame
        var frames = ["available": available]
        for identifier in viewportIDs {
            let viewport = UITestConditions.element(app, identifier)
            XCTAssertTrue(viewport.exists && !viewport.frame.isEmpty)
            let frame = viewport.frame
            XCTAssertGreaterThanOrEqual(frame.minX, available.minX - 0.5)
            XCTAssertLessThanOrEqual(frame.maxX, available.maxX + 0.5)
            frames[identifier] = frame
        }
        // Keep real child rectangles next to the outer native/shared equality receipt, rather than inferring them from it.
        try NavigationUITestConditions.panelSnapshot(app, frames: frames, testCase: testCase)
    }

    /// Share named XCTest captures without changing their backend or the app's rendering.
    static func captureScreen(_ app: XCUIApplication, name: String, testCase: XCTestCase) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        testCase.add(attachment)
    }
}
