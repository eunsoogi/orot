import XCTest

/// Preserve real keyboard readiness and text input checks for the source journey.
extension EvidenceSourceDuoUITests {
    /// Keep the same readiness oracle; a diagnostic deadline reports failure, never success.
    @MainActor
    func diagnoseFirstSourceReadiness(input: XCUIElement, send: XCUIElement, keyboard: XCUIElement, app: XCUIApplication) throws {
        let started = ProcessInfo.processInfo.systemUptime
        let deadline = started + 45
        var last: [String: Any] = [:]
        var attempts = 0
        let probe = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            attempts += 1
            let current = (input.value as? String)?.lowercased()
            last = [
                "attempt": attempts,
                "inputValueClass": current.map { value in
                    value == "source" ? "exact-source" : (value.isEmpty ? "empty" : "different")
                } ?? "not-string",
                "inputValueLength": current?.count ?? 0,
            ]
            guard current == "source" else { return false }
            let sendEnabled = send.isEnabled
            last["sendEnabled"] = sendEnabled
            guard sendEnabled else { return false }
            let keyboardExists = keyboard.exists
            last["keyboardExists"] = keyboardExists
            guard keyboardExists else { return false }
            let keyboardHittable = keyboard.isHittable
            last["keyboardHittable"] = keyboardHittable
            guard keyboardHittable else { return false }
            let appFrame = app.frame
            let keyboardFrame = keyboard.frame
            last["appFrame"] = String(describing: appFrame)
            last["keyboardFrame"] = String(describing: keyboardFrame)
            guard keyboardFrame.intersects(appFrame) else { return false }
            for (name, control) in [("input", input), ("send", send)] {
                let exists = control.exists
                last[name + "Exists"] = exists
                guard exists else { return false }
                let hittable = control.isHittable
                last[name + "Hittable"] = hittable
                guard hittable else { return false }
                let frame = control.frame
                last[name + "Frame"] = String(describing: frame)
                guard appFrame.contains(frame), frame.maxY <= keyboardFrame.minY + 1 else { return false }
            }
            return true
        }, object: nil)
        guard UITestConditions.wait(for: [probe], on: [input, send, keyboard], cancelled: {
            ProcessInfo.processInfo.systemUptime >= deadline
        }) == .completed else {
            last["elapsedSeconds"] = ProcessInfo.processInfo.systemUptime - started
            if let data = try? JSONSerialization.data(withJSONObject: last, options: [.sortedKeys]) {
                let attachment = XCTAttachment(data: data, uniformTypeIdentifier: "public.json")
                attachment.name = "source-journey-post-type-source-readiness"
                attachment.lifetime = .keepAlways
                add(attachment)
            }
            let frame = XCTAttachment(screenshot: app.screenshot())
            frame.name = "source-journey-post-type-source-readiness-foreground"
            frame.lifetime = .keepAlways
            add(frame)
            XCTFail("First real keyboard after typing synthetic source did not expose matching input and enabled Send")
            throw SettledRouteError.unsatisfied
        }
    }

    enum SettledRouteError: Error { case unsatisfied }

    @MainActor
    func waitForSettledRoute(_ description: String, on elements: @autoclosure () -> [XCUIElement], _ condition: @escaping () -> Bool) throws {
        let probe = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in condition() }, object: nil)
        guard UITestConditions.wait(for: [probe], on: elements()) == .completed else {
            XCTFail(description)
            throw SettledRouteError.unsatisfied
        }
    }

    @MainActor
    func controlsAboveSettledKeyboard(_ controls: [XCUIElement], keyboard: XCUIElement, app: XCUIApplication) -> Bool {
        guard keyboard.exists, keyboard.isHittable, keyboard.frame.intersects(app.frame) else { return false }
        let keyboardTop = keyboard.frame.minY
        return controls.allSatisfy { control in
            control.exists && control.isHittable && app.frame.contains(control.frame) && control.frame.maxY <= keyboardTop + 1
        }
    }

    @MainActor
    func submitSourceQuestion(_ app: XCUIApplication) throws {
        let input = node(app, "rag-conversation-input")
        input.tap()
        input.typeText("source")
        let send = node(app, "rag-conversation-send")
        try require("Synthetic source question is ready to send") { send.exists && send.isHittable && send.isEnabled }
        send.tap()
        let stop = node(app, "rag-conversation-cancel")
        // The glass action swaps between Send and Stop. The caller checks the separate History control.
        try require("Synthetic request leaves the composer before opening History") {
            (input.value as? String)?.lowercased() != "source" && !stop.exists
        }
    }

    /// Keep stock route checks bounded independently of the rapid keyboard transition observer.
    @MainActor
    func require(_ description: @autoclosure () -> String, _ condition: @escaping () -> Bool) throws {
        let ready = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in condition() }, object: nil)
        guard XCTWaiter.wait(for: [ready], timeout: 12) == .completed else {
            XCTFail(description())
            throw RouteError.conditionUnsatisfied
        }
    }

    enum RouteError: Error { case appearanceSeedFailed, historyBackUnavailable, conditionUnsatisfied }

    @MainActor
    func node(_ app: XCUIApplication, _ id: String) -> XCUIElement {
        UITestConditions.element(app, id)
    }
}
