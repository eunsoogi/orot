import XCTest

final class HealthScrollIndicatorUITests: OrotFailFastTestCase {
    /// Save native frames while dragging; pixel placement remains a separate visual judgment.
    @MainActor
    func testExpandedDarkHealthDataMovingIndicator() throws {
        let device = XCUIDevice.shared
        let originalOrientation = device.orientation
        device.orientation = .portrait
        let app = XCUIApplication()
        let session = UUID().uuidString
        var originalAppearance: AppearanceUITestConditions.Snapshot?
        app.launchArguments = [
            "-OROT_TEST_SCENARIO", "settings-scroll-indicator",
            "-OROT_TEST_UI_GEOMETRY", "YES",
            "-OROT_TEST_ROTATION_GEOMETRY_SESSION", session,
        ] + AppearanceUITestConditions.observationArguments
        defer {
            if let originalAppearance {
                if app.state == .runningForeground {
                    do {
                        try AppearanceUITestConditions.restore(originalAppearance, returningTo: app, testCase: self)
                    } catch {
                        device.appearance = originalAppearance.appearance
                        XCTFail("Could not restore the original appearance: \(error)")
                    }
                } else {
                    device.appearance = originalAppearance.appearance
                }
            }
            app.terminate()
            device.orientation = originalOrientation.isPortrait || originalOrientation.isLandscape ? originalOrientation : .portrait
        }
        app.launch()
        guard app.staticTexts["settings-title"].waitForExistence(timeout: 15) else { throw unavailable("Settings root") }
        let health = app.buttons["settings-open-permissions-and-sync"]
        guard health.exists, health.isHittable else { throw unavailable("Health Data action") }
        health.tap()
        guard app.staticTexts["settings-permissions-and-sync-title"].waitForExistence(timeout: 10) else { throw unavailable("Health Data child") }
        let page = UITestConditions.element(app, "settings-permissions-and-sync-scroll")
        guard page.exists, page.descendants(matching: .scrollView).count == 1 else { throw unavailable("Health Data scroll owner") }
        try expandScene(app, page: page, session: session)
        // Confirm appearance after reflow so the receipt describes the window used by the drag.
        _ = try AppearanceUITestConditions.select(true, returningTo: app, testCase: self) {
            originalAppearance = $0
        }
        let appearanceMarker = app.staticTexts["application-appearance-refresh"]
        guard device.appearance == .dark,
              let appearance = AppearanceUITestConditions.decodeObservation(appearanceMarker.label),
              appearance.command == "dark", appearance.applicationScheme == "dark", appearance.windowStyle == 2
        else { throw unavailable("dark appearance in the Health Data window and React") }
        let startCapture = app.buttons["health-scroll-capture-start"]
        guard startCapture.exists, startCapture.isHittable else { throw unavailable("capture start") }
        startCapture.tap()
        let result = app.staticTexts["health-scroll-capture-result"]
        let recording = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label == %@", "recording"), object: result)
        guard XCTWaiter.wait(for: [recording], timeout: 5) == .completed else { throw unavailable("capture recording") }
        let start = page.coordinate(withNormalizedOffset: CGVector(dx: 0.45, dy: 0.8))
        let end = page.coordinate(withNormalizedOffset: CGVector(dx: 0.45, dy: 0.25))
        start.press(forDuration: 0.1, thenDragTo: end, withVelocity: .slow, thenHoldForDuration: 0.2)
        let stopCapture = app.buttons["health-scroll-capture-stop"]
        guard stopCapture.exists, stopCapture.isHittable else { throw unavailable("capture stop") }
        stopCapture.tap()
        let finished = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label BEGINSWITH %@", "frames="), object: result)
        guard XCTWaiter.wait(for: [finished], timeout: 10) == .completed else { throw unavailable("capture result") }
        let attachment = XCTAttachment(string: result.label)
        attachment.name = "health-scroll-capture-location"
        attachment.lifetime = .keepAlways
        add(attachment)
        let values = Dictionary(uniqueKeysWithValues: result.label.split(separator: ";").compactMap { part -> (String, String)? in
            let pair = part.split(separator: "=", maxSplits: 1)
            return pair.count == 2 ? (String(pair[0]), String(pair[1])) : nil
        })
        XCTAssertEqual(values["appearance"], "dark")
        XCTAssertGreaterThan(Int(values["frames"] ?? "0") ?? 0, 1)
        XCTAssertGreaterThan(Double(values["delta"] ?? "0") ?? 0, 1)
        XCTAssertGreaterThan(Double(values["overflow"] ?? "0") ?? 0, 0)
    }

    /// Capture the stock Health Records viewport and exercise the borrowed rail with a real overlap tap.
    @MainActor
    func testHealthLibraryMovingIndicatorAndOverlappingRailBack() throws {
        let device = XCUIDevice.shared
        let originalOrientation = device.orientation
        device.orientation = .portrait
        let app = XCUIApplication()
        let session = UUID().uuidString
        app.launchArguments = [
            "-OROT_TEST_SCENARIO", "paged-records", "-OROT_TEST_HEALTH_LIBRARY_SCROLL", "YES",
            "-OROT_TEST_UI_GEOMETRY", "YES", "-OROT_TEST_NAVIGATION_OBSERVATION", "YES",
            "-OROT_TEST_ROTATION_GEOMETRY_SESSION", session, "-OROT_TEST_ASSISTANT_APPEARANCE", "synthetic",
            "-AppleLanguages", "(en)", "-AppleLocale", "en_US",
        ]
        defer {
            app.terminate()
            device.orientation = originalOrientation.isPortrait || originalOrientation.isLandscape ? originalOrientation : .portrait
        }
        app.launch()
        try NavigationUITestConditions.openTab(app, "records", markers: ["records-title"])
        let page = try openHealthLibrary(app, category: "health-record-filter-heart_rate")
        try captureHealthLibraryDrag(app, page: page, layout: "compact")
        try expandScene(app, page: page, session: session)
        XCTAssertTrue(app.buttons["health-record-filter-heart_rate"].isSelected, "The same native Heart Rate chip must remain selected after reflow without reopening or retapping.")
        // Reopen at the top of the expanded list before sampling its indicator and positioning the menu.
        try NavigationUITestConditions.tapNavigation(app, "navigation-back")
        NavigationUITestConditions.route(app, markers: ["records-title"])
        let expanded = try openHealthLibrary(app)
        try captureHealthLibraryDrag(app, page: expanded, layout: "expanded")
        try NavigationUITestConditions.tapNavigation(app, "navigation-back")
        NavigationUITestConditions.route(app, markers: ["records-title"])
        try tapBackThroughLibraryMenu(app, page: openHealthLibrary(app))
        NavigationUITestConditions.route(app, markers: ["records-title"])
        XCTAssertFalse(expanded.isHittable, "The overlapping coordinate must leave the library.")
    }

    @MainActor
    private func openHealthLibrary(_ app: XCUIApplication, category: String = "health-record-filter-all") throws -> XCUIElement {
        try HealthRecordsBoundaryUITestConditions.tap(app, identifier: "records-open-health-library", owners: [.init(identifier: "navigation-route-scroll")], testCase: self)
        NavigationUITestConditions.route(app, markers: ["health-records-title"])
        try HealthRecordsBoundaryUITestConditions.tap(app, identifier: category, owners: [
            .init(identifier: "health-records-scroll"), .init(identifier: "health-record-category-filter", horizontal: true),
        ], testCase: self)
        XCTAssertTrue(app.buttons[category].isSelected, "An unobstructed category touch must still be delivered to the menu.")
        return UITestConditions.element(app, "health-records-scroll")
    }

    /// The result refers to moving PNGs in the app container; before/after images travel in the XCResult.
    @MainActor
    private func captureHealthLibraryDrag(_ app: XCUIApplication, page: XCUIElement, layout: String) throws {
        let capture = app.buttons["health-library-scroll-capture"]
        let result = app.staticTexts["health-library-scroll-capture-result"]
        let scroll = page.elementType == .scrollView ? page : page.scrollViews.firstMatch
        guard scroll.exists else { throw unavailable("native library scroll view") }
        let back = try NavigationUITestConditions.navigationAction(app, "navigation-back")
        let content = UITestConditions.element(app, "navigation-content-region").frame
        try NavigationUITestConditions.panelSnapshot(app, frames: ["page": scroll.frame, "content": content, "rail": back.toolbar.frame], testCase: self)
        if layout == "expanded" {
            XCTAssertGreaterThan(back.toolbar.frame.height, back.toolbar.frame.width)
            let window = try XCTUnwrap(FormWindowOwnership.resolve(app, scroll: page, target: back.control))
            XCTAssertGreaterThan(scroll.frame.maxX, content.maxX)
            XCTAssertEqual(scroll.frame.maxX, window.frame.maxX, accuracy: 1)
        }
        guard capture.exists, capture.isHittable else { throw unavailable("library capture control") }
        NavigationGeometryUITestConditions.captureScreen(app, name: "health-library-\(layout)-before", testCase: self)
        capture.tap()
        let armed = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label == %@", "recording"), object: result)
        guard XCTWaiter.wait(for: [armed], timeout: 5) == .completed else { throw unavailable("library capture recording") }
        let from = scroll.coordinate(withNormalizedOffset: CGVector(dx: 0.55, dy: 0.78))
        let to = scroll.coordinate(withNormalizedOffset: CGVector(dx: 0.55, dy: 0.42))
        from.press(forDuration: 0.1, thenDragTo: to, withVelocity: .slow, thenHoldForDuration: 0.2)
        capture.tap()
        let stopped = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label BEGINSWITH %@", "frames="), object: result)
        guard XCTWaiter.wait(for: [stopped], timeout: 10) == .completed else { throw unavailable("library capture result") }
        let attachment = XCTAttachment(string: result.label)
        attachment.name = "health-library-\(layout)-capture-location"
        attachment.lifetime = .keepAlways
        add(attachment)
        let values = result.label.split(separator: ";").map { $0.split(separator: "=", maxSplits: 1) }
        let fields = Dictionary(uniqueKeysWithValues: values.compactMap { $0.count == 2 ? (String($0[0]), String($0[1])) : nil })
        XCTAssertGreaterThan(Int(fields["frames"] ?? "") ?? 0, 1)
        XCTAssertGreaterThan(Double(fields["delta"] ?? "") ?? 0, 1)
        XCTAssertGreaterThan(Double(fields["overflow"] ?? "") ?? 0, 0, "Bounce alone cannot witness the indicator.")
        XCTAssertNotNil(fields["directory"], "Preserve the moving PNGs before deleting the Simulator.")
        NavigationGeometryUITestConditions.captureScreen(app, name: "health-library-\(layout)-after", testCase: self)
    }

    @MainActor
    private func tapBackThroughLibraryMenu(_ app: XCUIApplication, page: XCUIElement) throws {
        let menu = UITestConditions.element(app, "health-record-category-filter")
        let back = try NavigationUITestConditions.navigationAction(app, "navigation-back")
        let scroll = page.elementType == .scrollView ? page : page.scrollViews.firstMatch
        guard scroll.exists else { throw unavailable("native library scroll view") }
        let window = try XCTUnwrap(FormWindowOwnership.resolve(app, scroll: page, target: back.control))
        let origin = window.coordinate(withNormalizedOffset: .zero)
        let bounds = window.frame
        let button = back.control.frame
        let content = UITestConditions.element(app, "navigation-content-region").frame
        // Correct only the vertical offset. The test never substitutes a nearby AX activation point.
        for _ in 0 ..< 4 {
            let filter = menu.frame
            let hit = filter.intersection(button).intersection(scroll.frame).intersection(bounds)
            if hit.width > 2, hit.height > 2, hit.midX > content.maxX {
                let point = CGRect(x: hit.midX, y: hit.midY, width: 1, height: 1)
                try NavigationUITestConditions.panelSnapshot(app, frames: ["window": bounds, "menu": filter, "back": button, "tap": point], testCase: self)
                NavigationGeometryUITestConditions.captureScreen(app, name: "health-library-rail-overlap", testCase: self)
                origin.withOffset(CGVector(dx: point.minX - bounds.minX, dy: point.minY - bounds.minY)).tap()
                return
            }
            let viewport = scroll.frame.intersection(content).intersection(bounds)
            let delta = min(max(button.midY - filter.midY, -viewport.height / 3), viewport.height / 3)
            guard viewport.height > 0, filter.width > 0, abs(delta) > 1, filter.maxX > button.minX else { break }
            let start = origin.withOffset(CGVector(dx: viewport.midX - bounds.minX, dy: viewport.minY + viewport.height * 0.6 - bounds.minY))
            let end = start.withOffset(CGVector(dx: 0, dy: delta))
            start.press(forDuration: 0.05, thenDragTo: end, withVelocity: .slow, thenHoldForDuration: 0)
        }
        try NavigationUITestConditions.panelSnapshot(app, frames: ["menu": menu.frame, "back": button, "page": scroll.frame], testCase: self)
        throw unavailable("a physical overlap between the borrowed menu strip and the Back control")
    }

    /// Require a correlated UIKit geometry event and matching AX window after the real landscape request.
    @MainActor
    private func expandScene(_ app: XCUIApplication, page: XCUIElement, session: String) throws {
        let control = UITestConditions.element(app, "rotation-transition-request")
        guard control.exists, control.isHittable,
              let window = FormWindowOwnership.resolve(app, scroll: page, target: control, reportFailure: false) else { throw unavailable("rotation control and owner") }
        let initial = window.frame
        func command(_ mode: String) throws -> [String: Any] {
            guard control.exists, control.isHittable else { throw unavailable("rotation control: \(mode)") }
            control.tap()
            var receipt: [String: Any] = [:]
            let updated = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
                guard let data = control.label.data(using: .utf8),
                      let value = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                      value["session"] as? String == session, value["mode"] as? String == mode else { return false }
                receipt = value
                return true
            }, object: nil)
            guard XCTWaiter.wait(for: [updated], timeout: 15) == .completed else { throw unavailable("rotation receipt: \(mode)") }
            return receipt
        }
        let armed = try command("start")
        guard armed["status"] as? String == "sampled" else { throw unavailable("rotation arming") }
        XCUIDevice.shared.orientation = .landscapeLeft
        let request = try command("request")
        guard request["status"] as? String == "sampled" else { throw unavailable("rotation request") }
        let receipt = try command("read")
        let data = try JSONSerialization.data(withJSONObject: receipt, options: .sortedKeys)
        let attachment = XCTAttachment(data: data, uniformTypeIdentifier: "public.json")
        attachment.name = "health-scroll-expanded-geometry"
        attachment.lifetime = .keepAlways
        add(attachment)
        guard receipt["status"] as? String == "sampled", (receipt["error"] as? [String: Any])?.isEmpty == true,
              let width = (receipt["windowBounds"] as? [String: Double])?["width"],
              let height = (receipt["windowBounds"] as? [String: Double])?["height"], width > height,
              let events = receipt["events"] as? [[String: Any]],
              events.contains(where: { ($0["width"] as? Double) == width && ($0["height"] as? Double) == height }) else { throw unavailable("expanded UIKit geometry") }
        let reflow = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            guard page.exists, control.exists,
                  let owner = FormWindowOwnership.resolve(app, scroll: page, target: control, reportFailure: false) else { return false }
            let frame = owner.frame
            return (abs(frame.width - initial.width) > 0.5 || abs(frame.height - initial.height) > 0.5)
                && abs(frame.width - width) <= 0.5 && abs(frame.height - height) <= 0.5 && frame.width > frame.height
        }, object: nil)
        guard XCTWaiter.wait(for: [reflow], timeout: 15) == .completed else { throw unavailable("expanded AX reflow") }
    }

    private func unavailable(_ stage: String) -> NSError {
        NSError(domain: "HealthScrollWitness", code: 1, userInfo: [NSLocalizedDescriptionKey: "Missing or unusable prerequisite: \(stage)"])
    }
}
