import XCTest

/// Keep root and nested-section observations separate while using the same native geometry oracle.
@MainActor
extension NavigationGeometryUITestConditions {
    /// Verifies the actual four roots and returns Overview's measured UIWindow frame for contextual comparison.
    static func verifyRootBoundaries(_ app: XCUIApplication, testCase: XCTestCase) throws -> CGRect {
        _ = NavigationUITestConditions.observationSnapshot(app, testCase: testCase, attachmentName: "right-rail-native-geometry")
        let roots = [("overview", ["overview-title", "rag-conversation-screen"]),
                     ("diet", ["diet-title"]), ("records", ["records-title"]),
                     ("settings", ["settings-title"])]
        var homeFrame: CGRect?
        for (tab, markers) in roots {
            try NavigationUITestConditions.openTab(app, tab, markers: markers)
            if tab == "settings" {
                let item = try NavigationUITestConditions.navigationAction(app, "navigation-tab-settings")
                if settingsTopOwners.contains(item.toolbar.identifier) {
                    try verifySettingsTopShortcut(app, item: item, testCase: testCase)
                    continue
                }
            }
            try verifyRootSelection(app, tab: tab, testCase: testCase)
            let measuredFrame = try captureBoundary(app, navigationID: "navigation-tab-\(tab)", name: "duo-root-\(tab)-boundary", testCase: testCase)
            if tab == "overview" {
                homeFrame = measuredFrame
            }
        }
        try verifyScheduleSectionBoundary(app, rootFrame: XCTUnwrap(homeFrame), testCase: testCase)
        try NavigationUITestConditions.openTab(app, "overview", markers: ["overview-title"])
        return try XCTUnwrap(homeFrame)
    }

    static func verifyRecordingBackPresentation(_ app: XCUIApplication, testCase: XCTestCase) throws {
        XCTAssertFalse(app.buttons["navigation-home"].exists)
        if let edge = NavigationUITestConditions.compactBackGestureRegion(app) {
            XCTAssertFalse(UITestConditions.element(app, "navigation-tab-settings").exists)
            XCTAssertTrue(edge.frame.intersects(app.frame), app.debugDescription)
            XCTAssertFalse(UITestConditions.element(app, "navigation-back").exists)
        } else {
            try NavigationGeometryUITestConditions.captureRecordingBoundary(app, testCase: testCase)
            XCTAssertTrue(try NavigationUITestConditions.navigationAction(app, "navigation-back").control.isHittable)
        }
    }

    /// Settings can share the top actions host or own its independent floating row.
    private static var settingsTopOwners: [String] {
        ["navigation-top-chrome", "navigation-floating-settings"]
    }

    private static func verifySettingsTopShortcut(_ app: XCUIApplication, item: NavigationUITestConditions.NavigationAction, testCase: XCTestCase) throws {
        XCTAssertTrue(settingsTopOwners.contains(item.toolbar.identifier))
        XCTAssertTrue(item.control.isHittable && item.control.isSelected)
        XCTAssertEqual(app.buttons.matching(identifier: "navigation-tab-settings").count, 1)
        XCTAssertGreaterThan(item.control.frame.midX, app.frame.midX)
        XCTAssertGreaterThanOrEqual(item.control.frame.width, 44)
        XCTAssertGreaterThanOrEqual(item.control.frame.height, 44)
        XCTAssertTrue(FormScrollGeometry.containsNavigationControl(item.control.frame, in: item.toolbar.frame))
        for tab in ["overview", "diet", "records"] {
            XCTAssertFalse(try NavigationUITestConditions.navigationAction(app, "navigation-tab-\(tab)").control.isSelected)
        }
        let railIDs = ["navigation-toolbar", "navigation-root-tabs-glass-backdrop"]
        let rails = app.descendants(matching: .any).matching(NSPredicate(format: "identifier IN %@", railIDs)).allElementsBoundByIndex
        for rail in rails where rail.exists && rail.isHittable {
            XCTAssertFalse(FormScrollGeometry.containsNavigationControl(item.control.frame, in: rail.frame))
        }
        try NavigationUITestConditions.panelSnapshot(app, frames: [
            "settings": item.control.frame, "topChrome": item.toolbar.frame,
        ], testCase: testCase)
    }

    /// Preserve every remaining rail indicator assertion, including while Schedule owns the content.
    private static func verifyRootSelection(_ app: XCUIApplication, tab: String, testCase: XCTestCase) throws {
        let selected = try NavigationUITestConditions.navigationAction(app, "navigation-tab-\(tab)").control
        XCTAssertTrue(selected.isSelected)
        let indicator = UITestConditions.element(app, "navigation-root-selection-indicator").frame
        XCTAssertEqual(indicator.width, indicator.height, accuracy: 0.5)
        XCTAssertEqual(indicator.midX, selected.frame.midX, accuracy: 0.5)
        XCTAssertEqual(indicator.midY, selected.frame.midY, accuracy: 0.5)
        try NavigationUITestConditions.panelSnapshot(app, frames: ["selection": indicator, "selectedControl": selected.frame], testCase: testCase)
    }

    /// Schedule participates in the same measured rail as other Records stack destinations.
    private static func verifyScheduleSectionBoundary(_ app: XCUIApplication, rootFrame: CGRect, testCase: XCTestCase) throws {
        try NavigationUITestConditions.openTab(app, "records", markers: ["records-title"])
        let schedule = UITestConditions.element(app, "records-open-schedule")
        _ = try XCTUnwrap(FormUITestConditions.reveal(schedule, in: app, scrollID: "navigation-route-scroll"))
        XCTAssertTrue(schedule.isEnabled && schedule.isHittable)
        let menuBefore = schedule.frame
        schedule.tap()
        NavigationUITestConditions.route(app, markers: ["calendar-title", "schedule-retry"])
        XCTAssertFalse(UITestConditions.element(app, "records-section-tabs").exists)
        XCTAssertFalse(UITestConditions.element(app, "navigation-tab-records").exists)
        XCTAssertTrue(UITestConditions.element(app, "schedule-open-appointments").exists)
        XCTAssertTrue(UITestConditions.element(app, "open-medical-appointments").exists)
        let scheduleFrame = try captureBoundary(app, navigationID: "navigation-back", name: "duo-schedule-section-boundary", testCase: testCase)
        assertSameRailCenter(rootFrame, contextualFrames: [scheduleFrame])
        try NavigationUITestConditions.tapNavigation(app, "navigation-back")
        NavigationUITestConditions.route(app, markers: ["records-open-schedule", "records-title"])
        XCTAssertEqual(schedule.frame.minY, menuBefore.minY, accuracy: 1)
        try verifyRootSelection(app, tab: "records", testCase: testCase)
    }
}

@MainActor
extension NavigationUITestConditions {
    private static func activeNavigationAction(_ app: XCUIApplication, identifier: String, query: XCUIElementQuery) -> NavigationAction? {
        if identifier == "navigation-tab-settings" {
            // A Settings-only floating host may render with no other top chrome.
            // Other rail assertions must still use the physical glass host.
            let containers = ["navigation-top-chrome", "navigation-floating-settings"]
            for top in containers.map({ UITestConditions.element(app, $0) }) where top.exists {
                let barFrame = top.frame
                for control in query.allElementsBoundByIndex where control.isHittable {
                    if FormScrollGeometry.containsNavigationControl(control.frame, in: barFrame) {
                        return NavigationAction(control: control, toolbar: top)
                    }
                }
            }
        }
        // The root glass container and contextual stack expose the same native buttons without an XCUI Toolbar role.
        // Select only observed navigation containers, retaining containment, active geometry and 44-point requirements.
        let bars = app.descendants(matching: .any).matching(NSPredicate(format: "identifier IN %@", ["navigation-toolbar", "navigation-root-tabs-glass-backdrop"])).allElementsBoundByIndex
        for bar in bars where bar.exists && bar.isHittable {
            let barFrame = bar.frame
            for control in query.allElementsBoundByIndex where control.exists {
                if FormScrollGeometry.containsNavigationControl(control.frame, in: barFrame) {
                    return NavigationAction(control: control, toolbar: bar)
                }
            }
        }
        return nil
    }

    static func navigationAction(_ app: XCUIApplication, _ identifier: String) throws -> NavigationAction {
        let query = app.buttons.matching(identifier: identifier)
        XCTAssertTrue(UITestConditions.exists(query.firstMatch), app.debugDescription)
        if let immediate = activeNavigationAction(app, identifier: identifier, query: query) {
            return immediate
        }
        // SpringBoard foreground return or transition animations can shift AX frames between bar and control reads.
        // Wait up to 10s for an active 44-point control to settle inside its container before failing.
        var settled: NavigationAction?
        let deadline = ProcessInfo.processInfo.systemUptime + 10
        let ready = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            settled = activeNavigationAction(app, identifier: identifier, query: query)
            return settled != nil || ProcessInfo.processInfo.systemUptime >= deadline
        }, object: nil)
        _ = UITestConditions.wait(for: [ready], on: [query.firstMatch])
        if let settled {
            return settled
        }
        throw NSError(domain: "NavigationUITests", code: 1,
                      userInfo: [NSLocalizedDescriptionKey: "No active 44-point navigation control: \(identifier); \(app.debugDescription)"])
    }

    static func tapNavigation(_ app: XCUIApplication, _ identifier: String) throws {
        if identifier == "navigation-back", case let .edgeSwipe(edge) = try backPresentation(app) {
            try performCompactBackSwipe(app, inside: edge)
            return
        }
        let action = try navigationAction(app, identifier)
        // iOS can misreport the child's activation point. Send the touch through its measured active toolbar.
        // Read each frame once for this gesture; later gestures must observe the elements again.
        let controlFrame = action.control.frame
        let toolbarFrame = action.toolbar.frame
        let offset = CGVector(dx: controlFrame.midX - toolbarFrame.minX,
                              dy: controlFrame.midY - toolbarFrame.minY)
        action.toolbar.coordinate(withNormalizedOffset: .zero).withOffset(offset).tap()
    }

    /// How the active route offers Back. The app decides this, so read what it shows rather than the device name.
    enum BackPresentation {
        /// An ordinary iPhone hides the discrete button and keeps the leading-edge swipe.
        case edgeSwipe(XCUIElement)
        case button(NavigationAction)

        var action: NavigationAction? {
            if case let .button(action) = self {
                return action
            }
            return nil
        }

        /// The swipe region, or the measured toolbar that owns the button.
        var surface: XCUIElement {
            switch self {
            case let .edgeSwipe(region): region
            case let .button(action): action.toolbar
            }
        }
    }

    /// Fail when the route offers neither the active edge swipe nor a 44-point button, or offers both.
    static func backPresentation(_ app: XCUIApplication) throws -> BackPresentation {
        let button = app.buttons.matching(identifier: "navigation-back").firstMatch
        let ready = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            compactBackGestureRegion(app) != nil || button.exists
        }, object: nil)
        guard UITestConditions.wait(for: [ready], on: [button]) == .completed else {
            throw NSError(domain: "NavigationUITests", code: 8,
                          userInfo: [NSLocalizedDescriptionKey: "The route offers neither edge-swipe Back nor a Back button; \(app.debugDescription)"])
        }
        guard let region = compactBackGestureRegion(app) else { return try .button(navigationAction(app, "navigation-back")) }
        XCTAssertFalse(button.exists, app.debugDescription)
        XCTAssertTrue(region.frame.intersects(app.frame), app.debugDescription)
        return .edgeSwipe(region)
    }

    /// Records keeps its scroll offset, so large text can leave the title above the window. Its rows prove the same root.
    static let recordsMarkers = ["records-title", "records-open-schedule", "records-open-generated-reports"]

    /// The app publishes this only on the active ordinary route with guarded Back and no discrete button.
    static func compactBackGestureRegion(_ app: XCUIApplication) -> XCUIElement? {
        let edge = UITestConditions.element(app, "navigation-compact-back-gesture-region")
        return edge.exists ? edge : nil
    }

    private static func performCompactBackSwipe(_ app: XCUIApplication, inside edge: XCUIElement) throws {
        // No fabricated action: perform the original user gesture and let the route/focus guard decide.
        XCTAssertFalse(UITestConditions.element(app, "navigation-back").exists, app.debugDescription)
        let window = app.frame
        let viewport = UITestConditions.element(app, "navigation-visible-viewport")
        guard let path = CompactBackSwipe.path(window: window, stack: viewport.exists ? viewport.frame : .null, route: edge.frame) else {
            throw NSError(domain: "NavigationUITests", code: 7,
                          userInfo: [NSLocalizedDescriptionKey: "Compact Back is outside the real window edge; \(app.debugDescription)"])
        }
        let origin = app.coordinate(withNormalizedOffset: .zero)
        let start = origin.withOffset(CGVector(dx: path.start.x - window.minX, dy: path.start.y - window.minY))
        let end = origin.withOffset(CGVector(dx: path.end.x - window.minX, dy: path.end.y - window.minY))
        start.press(
            forDuration: 0.1,
            thenDragTo: end,
            withVelocity: XCUIGestureVelocity(rawValue: 500),
            thenHoldForDuration: 0,
        )
    }
}
