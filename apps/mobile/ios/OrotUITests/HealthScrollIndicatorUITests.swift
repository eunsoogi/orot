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
        let health = app.buttons["settings-open-health-data"]
        guard health.exists && health.isHittable else { throw unavailable("Health Data action") }
        health.tap()
        guard app.staticTexts["health-data-title"].waitForExistence(timeout: 10) else { throw unavailable("Health Data child") }
        let page = UITestConditions.element(app, "health-data-scroll")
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
        guard startCapture.exists && startCapture.isHittable else { throw unavailable("capture start") }
        startCapture.tap()
        let result = app.staticTexts["health-scroll-capture-result"]
        let recording = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label == %@", "recording"), object: result)
        guard XCTWaiter.wait(for: [recording], timeout: 5) == .completed else { throw unavailable("capture recording") }
        let start = page.coordinate(withNormalizedOffset: CGVector(dx: 0.45, dy: 0.8))
        let end = page.coordinate(withNormalizedOffset: CGVector(dx: 0.45, dy: 0.25))
        start.press(forDuration: 0.1, thenDragTo: end, withVelocity: .slow, thenHoldForDuration: 0.2)
        let stopCapture = app.buttons["health-scroll-capture-stop"]
        guard stopCapture.exists && stopCapture.isHittable else { throw unavailable("capture stop") }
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

    /// Require a correlated UIKit geometry event and matching AX window after the real landscape request.
    @MainActor
    private func expandScene(_ app: XCUIApplication, page: XCUIElement, session: String) throws {
        let control = UITestConditions.element(app, "rotation-transition-request")
        guard control.exists && control.isHittable,
              let window = FormWindowOwnership.resolve(app, scroll: page, target: control, reportFailure: false) else { throw unavailable("rotation control and owner") }
        let initial = window.frame
        func command(_ mode: String) throws -> [String: Any] {
            guard control.exists && control.isHittable else { throw unavailable("rotation control: \(mode)") }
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
