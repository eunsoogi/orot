import XCTest

/// Keeps dismissal geometry and live share-sheet resize checks inside the existing Export case.
enum ExportDismissalGeometryRegression {
    private static let observer = "00000000-0000-4000-8000-000000000001"
    private static let window = CGRect(x: 0, y: 0, width: 375, height: 667)
    private static let safe = CGRect(x: 0, y: 20, width: 375, height: 647)

    /// Wait for the UIKit observation and report its last rejection if presentation cannot be established.
    @MainActor
    static func observe<T>(_ marker: XCUIElement, diagnosticName: String? = nil, _ read: @escaping (String, Double) throws -> T?) throws -> T {
        var observed: T?
        var lastError: Error?
        var lastSnapshot = ""
        let condition = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            // The snapshot timestamp must precede the comparison clock.
            let snapshot = UITestConditions.text(marker)
            lastSnapshot = snapshot
            do {
                observed = try read(snapshot, Date().timeIntervalSince1970 * 1000)
                return observed != nil
            } catch {
                lastError = error
                return false
            }
        }, object: nil)
        guard XCTWaiter.wait(for: [condition], timeout: 8) == .completed, let observed else {
            let failure = lastError ?? ExportDismissalGeometry.Failure.unready
            if let diagnosticName {
                // Report before teardown can replace the process or remove the live share surface.
                print("OROT_TEST_EXPORT_OBSERVATION_FAILED stage=\(diagnosticName) reason=\(failure)")
                XCTContext.runActivity(named: diagnosticName) { activity in
                    let attachment = XCTAttachment(string: lastSnapshot)
                    attachment.name = diagnosticName
                    attachment.lifetime = .keepAlways
                    activity.add(attachment)
                }
            }
            throw failure
        }
        return observed
    }

    @MainActor
    static func waitForDismissal(_ marker: XCUIElement, session: ExportDismissalGeometry.Session, touchStartedAtMs: Double, diagnosticName: String? = nil) throws {
        let _: Bool = try observe(marker, diagnosticName: diagnosticName) { snapshot, now in
            try ExportDismissalGeometry.isDismissed(snapshot: snapshot, session: session, touchStartedAtMs: touchStartedAtMs, nowMs: now) ? true : nil
        }
    }

    @MainActor
    static func verifyModalRemainsOpenAcrossOrientationChanges(
        app: XCUIApplication,
        marker: XCUIElement,
        session: ExportDismissalGeometry.Session,
        controller: String,
    ) throws -> XCTAttachment {
        let portraitViewport = app.frame
        XCUIDevice.shared.orientation = .landscapeLeft
        let _: String = try observe(marker) { snapshot, now in
            let frame = app.frame
            guard frame.width > frame.height, frame.width != portraitViewport.width else { return nil }
            let active = try ExportDismissalGeometry.controller(snapshot: snapshot, session: session, applicationFrame: frame, nowMs: now)
            return active == controller ? active : nil
        }
        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = "audio-share-sheet-landscape"
        screenshot.lifetime = .keepAlways

        // A replacement activity controller cannot satisfy the original sheet's reflow assertion.
        XCUIDevice.shared.orientation = .portrait
        let _: String = try observe(marker) { snapshot, now in
            let frame = app.frame
            guard frame.height > frame.width else { return nil }
            let active = try ExportDismissalGeometry.controller(snapshot: snapshot, session: session, applicationFrame: frame, nowMs: now)
            return active == controller ? active : nil
        }
        return screenshot
    }

    static func verify() throws {
        // Expanded geometry is the hosted failure's public frame; the smaller detent represents the local path.
        let expanded = CGRect(x: 0, y: 98, width: 375, height: 560)
        let small = CGRect(x: 9, y: 304, width: 357, height: 354.5)
        let oldPoint = CGPoint(x: 187.5, y: 133.4)
        XCTAssertTrue(expanded.contains(oldPoint))
        XCTAssertFalse(small.contains(oldPoint))
        let baseline = try snapshot(sheet: small)
        let session = try ExportDismissalGeometry.session(snapshot: baseline, nowMs: 10000)
        XCTAssertEqual(try ExportDismissalGeometry.controller(snapshot: baseline, session: session, applicationFrame: window, nowMs: 10000), "activity-1")
        XCTAssertFalse(try ExportDismissalGeometry.isDismissed(snapshot: baseline, session: session, touchStartedAtMs: 9799, nowMs: 10000))
        let dismissed = try snapshot(sheet: small, count: 0)
        XCTAssertFalse(try ExportDismissalGeometry.isDismissed(snapshot: dismissed, session: session, touchStartedAtMs: 9800, nowMs: 10000))
        let afterTouch = try snapshot(sheet: small, atMs: 9900, count: 0)
        XCTAssertTrue(try ExportDismissalGeometry.isDismissed(snapshot: afterTouch, session: session, touchStartedAtMs: 9800, nowMs: 10000))
        XCTAssertThrowsError(try ExportDismissalGeometry.controller(snapshot: dismissed, session: session, applicationFrame: window, nowMs: 10000))
        for sheet in [small, expanded] {
            let text = try snapshot(sheet: sheet)
            let point = try ExportDismissalGeometry.point(snapshot: text, session: session, applicationFrame: window, nowMs: 10000)
            let hit = CGRect(x: point.dx - 22, y: point.dy - 22, width: 44, height: 44)
            XCTAssertTrue(safe.contains(hit))
            XCTAssertFalse(sheet.intersects(hit))
            XCTAssertEqual(point.dx, 187.5, accuracy: 0.01)
            XCTAssertEqual(point.dy, sheet == expanded ? 59 : 162, accuracy: 0.01)
        }
        let row = CGRect(x: 30, y: 180, width: 280, height: 60)
        let rowPoint = try ExportDismissalGeometry.point(snapshot: baseline, session: session,
                                                         applicationFrame: window, nowMs: 10000, preferredFrame: row)
        XCTAssertTrue(row.contains(CGRect(x: rowPoint.dx - 22, y: rowPoint.dy - 22, width: 44, height: 44)))
        XCTAssertFalse(small.contains(CGPoint(x: rowPoint.dx, y: rowPoint.dy)))
        for unsafe in [small, CGRect(x: 0, y: 180, width: 43, height: 60)] {
            XCTAssertThrowsError(try ExportDismissalGeometry.point(snapshot: baseline, session: session,
                                                                   applicationFrame: window, nowMs: 10000, preferredFrame: unsafe))
        }
        // No fixed coordinate is substituted when the safe backdrop is missing or narrower than a touch target.
        for sheet in [window, CGRect(x: 0, y: 50, width: 375, height: 617)] {
            try rejects(snapshot(sheet: sheet), session: session, expected: .noBackdrop)
        }
        try rejects(baseline, session: session, nowMs: 10801, expected: .stale)
        try rejects(baseline, session: session, nowMs: 9799, expected: .stale)
        try rejects(snapshot(sheet: small, observerID: "00000000-0000-4000-8000-000000000002"), session: session, expected: .session)
        try rejects(snapshot(sheet: small, atMs: 9799), session: session, expected: .session)
        try rejects(snapshot(sheet: small, beingPresented: true), session: session, expected: .unready)
        try rejects(snapshot(sheet: small, count: 2), session: session, expected: .unready)
        try rejects(snapshot(sheet: small, safeArea: CGRect(x: 0, y: -10, width: 375, height: 677)), session: session, expected: .geometry)
        try rejects("{}", session: session, expected: .malformed)
        XCTAssertThrowsError(try ExportDismissalGeometry.point(snapshot: baseline, session: session,
                                                               applicationFrame: window.offsetBy(dx: 1, dy: 0), nowMs: 10000))
        { error in
            XCTAssertEqual(error as? ExportDismissalGeometry.Failure, .geometry)
        }
    }

    private static func rejects(_ text: String, session: ExportDismissalGeometry.Session, nowMs: Double = 10000,
                                expected: ExportDismissalGeometry.Failure) throws
    {
        XCTAssertThrowsError(try ExportDismissalGeometry.point(snapshot: text, session: session,
                                                               applicationFrame: window, nowMs: nowMs))
        { error in
            XCTAssertEqual(error as? ExportDismissalGeometry.Failure, expected)
        }
    }

    private static func snapshot(sheet: CGRect, atMs: Double = 9800, observerID: String = observer,
                                 safeArea: CGRect = safe, beingPresented: Bool = false, count: Int = 1) throws -> String
    {
        let presentation: [String: Any] = [
            "controllerID": "activity-1", "hasPresenter": true, "beingPresented": beingPresented, "beingDismissed": false,
            "windowBounds": rect(window), "windowSafeArea": rect(safeArea),
            "presentedViewInWindow": rect(sheet), "containerInWindow": rect(window),
        ]
        let data = try JSONSerialization.data(withJSONObject: [
            "observerID": observerID, "atMs": atMs, "presentations": Array(repeating: presentation, count: count),
        ])
        return String(decoding: data, as: UTF8.self)
    }

    private static func rect(_ frame: CGRect) -> [String: CGFloat] {
        ["x": frame.minX, "y": frame.minY, "width": frame.width, "height": frame.height]
    }
}

extension RecordingFixtureUITestConditions {
    /// UIKit activity geometry identifies the real share surface and a safe backdrop on both fixture routes.
    static func dismissNativeTranscriptShare(_ app: XCUIApplication, open: () -> Void) throws {
        let marker = UITestConditions.element(app, "navigation-test-observation")
        let session = try ExportDismissalGeometry.session(snapshot: UITestConditions.text(marker), nowMs: Date().timeIntervalSince1970 * 1000)
        open()
        let point = try ExportDismissalGeometryRegression.observe(marker, diagnosticName: "transcript-share-backdrop") { snapshot, now in
            try ExportDismissalGeometry.point(snapshot: snapshot, session: session, applicationFrame: app.frame, nowMs: now)
        }
        let touchStartedAtMs = Date().timeIntervalSince1970 * 1000
        app.coordinate(withNormalizedOffset: .zero).withOffset(point).tap()
        try ExportDismissalGeometryRegression.waitForDismissal(marker, session: session, touchStartedAtMs: touchStartedAtMs, diagnosticName: "transcript-share-dismissal")
    }
}
