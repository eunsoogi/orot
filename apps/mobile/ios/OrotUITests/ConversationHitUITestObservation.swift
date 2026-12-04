import CoreFoundation
import XCTest

/// Correlates native dock geometry and accessibility evidence in the Conversation fixture.
@MainActor
enum ConversationHitUITestObservation {
    private static var dockGenerations: [String: String] = [:]
    struct Initial {
        let startedAtMs: Double
        let endedAtMs: Double
        let enabled: Bool
        let hittable: Bool
    }

    /// Reject stale, invalid, or incomplete receipts before a real failed assertion can use them.
    static func validatedSession() -> String {
        let session = UUID().uuidString
        let initial = Initial(startedAtMs: 1, endedAtMs: 2, enabled: true, hittable: false)
        let sample: [String: Any] = ["status": "available", "ancestorComplete": true, "windowID": "window", "sendWindowID": "window", "startedAtMs": 5.0, "endedAtMs": 6.0]
        let valid: [String: Any] = ["session": session, "sampleCount": 1, "receivedAtMs": 4.0, "sample": sample]
        XCTAssertTrue(correlated(valid, markerAt: 7, initial: initial, requestAt: 3, session: session))
        XCTAssertFalse(correlated(valid, markerAt: .infinity, initial: initial, requestAt: 3, session: session))
        XCTAssertFalse(correlated(valid, markerAt: 5, initial: initial, requestAt: 3, session: session))
        XCTAssertFalse(correlated(valid, markerAt: 7, initial: initial, requestAt: 3, session: UUID().uuidString))
        for changed: [String: Any] in [["status": "truncated"], ["ancestorComplete": false], ["windowID": "unavailable", "sendWindowID": "unavailable"]] {
            let modified = sample.merging(changed, uniquingKeysWith: { _, new in new })
            XCTAssertFalse(correlated(valid.merging(["sample": modified], uniquingKeysWith: { _, new in new }), markerAt: 7, initial: initial, requestAt: 3, session: session))
        }
        return session
    }

    static func sample(_ send: XCUIElement) -> Initial {
        let start = Date().timeIntervalSince1970 * 1000
        let enabled = send.isEnabled
        let hittable = send.isHittable
        return Initial(startedAtMs: start, endedAtMs: Date().timeIntervalSince1970 * 1000, enabled: enabled, hittable: hittable)
    }

    static func assertSendReady(_ app: XCUIApplication, send: XCUIElement, session: String, testCase: XCTestCase) {
        let initial = sample(send)
        if !initial.enabled || !initial.hittable {
            capture(app, send: send, initial: initial, session: session, testCase: testCase)
        }
        XCTAssertTrue(initial.enabled)
        XCTAssertTrue(initial.hittable)
    }

    /// Each named slot captures one native geometry sample; unavailable or transitional data cannot pass.
    @discardableResult
    static func assertDockGeometry(_ app: XCUIApplication, phase: String, session: String, testCase: XCTestCase) -> [String: Any]? {
        let marker = UITestConditions.element(app, "navigation-test-observation")
        let registered = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            marker.exists && UITestConditions.text(marker).contains("\"observerID\"")
        }, object: nil)
        guard XCTWaiter.wait(for: [registered], timeout: 12) == .completed else {
            XCTFail("Navigation owner must register before requesting dock geometry.")
            return nil
        }
        let notification = CFNotificationName("com.orot.tests.conversation-hit.\(session).\(phase)" as CFString)
        CFNotificationCenterPostNotification(CFNotificationCenterGetDarwinNotifyCenter(), notification, nil, nil, true)
        let ready = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            guard marker.exists, let data = UITestConditions.text(marker).data(using: .utf8),
                  let payload = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
                  let hit = payload["conversationHit"] as? [String: Any],
                  let slots = hit["dockSlots"] as? [String: Any]
            else { return false }
            return slots[phase] != nil
        }, object: nil)
        XCTAssertEqual(XCTWaiter.wait(for: [ready], timeout: 12), .completed)
        let snapshot = NavigationUITestConditions.observationSnapshot(app, testCase: testCase, attachmentName: "conversation-dock-\(phase)")
        let hit = snapshot?["conversationHit"] as? [String: Any]
        let slots = hit?["dockSlots"] as? [String: Any]
        let slot = slots?[phase] as? [String: Any]
        let sample = slot?["sample"] as? [String: Any]
        XCTAssertEqual(slot?["session"] as? String, session)
        XCTAssertEqual(slot?["owner"] as? String, snapshot?["observerID"] as? String)
        XCTAssertEqual(slot?["phase"] as? String, phase)
        XCTAssertEqual(slot?["sampleCount"] as? Int, 1)
        let generation = slot?["generation"] as? String
        XCTAssertNotNil(generation.flatMap(UUID.init(uuidString:)))
        if let generation {
            if let original = dockGenerations[session] {
                XCTAssertEqual(generation, original)
            } else {
                dockGenerations[session] = generation
            }
        }
        XCTAssertEqual(sample?["status"] as? String, "available", "Dock sample: \(String(describing: sample))")
        return sample
    }

    static func require(_ description: String, _ condition: @escaping () -> Bool) throws {
        let ready = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in condition() }, object: nil)
        guard XCTWaiter.wait(for: [ready], timeout: 12) == .completed else {
            XCTFail(description)
            throw ObservationError.conditionUnsatisfied
        }
    }

    /// Seed through the normal Send path and identify the completed answer before exercising focus transitions.
    static func exerciseDuoKeyboard(_ app: XCUIApplication, session: String, testCase: XCTestCase) throws {
        let input = UITestConditions.element(app, "rag-conversation-input")
        let send = app.buttons["rag-conversation-send"].firstMatch
        let stop = app.buttons["rag-conversation-cancel"].firstMatch
        let keyboard = app.keyboards.firstMatch
        let history = UITestConditions.element(app, "rag-conversation-history")
        let answer = UITestConditions.element(app, "rag-conversation-answer-body")
        let citation = app.buttons["rag-conversation-message-2-citation-0"].firstMatch
        try require("Seed input must be reachable") { input.exists && input.isHittable }
        input.tap()
        input.typeText("a")
        try require("Synthetic question is ready to send") { send.exists && send.isEnabled && send.isHittable }
        send.tap()
        try require("Synthetic answer must commit before focus changes") { answer.exists && citation.exists }
        let dismiss = history.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        if keyboard.exists {
            dismiss.tap()
        }
        try require("Seed keyboard has dismissed") { !keyboard.exists }
        input.tap()
        input.typeText("pending")
        try require("The full draft and software keyboard are present") {
            (input.value as? String)?.lowercased() == "pending" && keyboard.exists && keyboard.isHittable
        }

        try assertVisible(answer, in: app, phase: "first-open", testCase: testCase)
        try assertVisible(citation, in: app, phase: "first-open-tail", testCase: testCase)

        // Verify an ordinary reopen before the native refocus observer is armed.
        dismiss.tap()
        try require("Keyboard fully dismisses for the settled reopen") { !keyboard.exists }
        try require("Draft remains hittable after dismissal") { input.isHittable && (input.value as? String)?.lowercased() == "pending" }
        input.tap()
        try assertVisible(answer, in: app, phase: "settled-reopen", testCase: testCase)
        try assertVisible(citation, in: app, phase: "settled-reopen-tail", testCase: testCase)
        let first = assertDockGeometry(app, phase: "send-ready", session: session, testCase: testCase)
        let baseline = try XCTUnwrap((first?["dismissal"] as? [String: Any])?["baselineHideCount"] as? Int)

        // The opt-in native trace refocuses the owned input at its first measured retreat.
        dismiss.tap()
        let reopened = assertDockGeometry(app, phase: "reopen-ready", session: session, testCase: testCase)
        let dismissal = try XCTUnwrap(reopened?["dismissal"] as? [String: Any])
        XCTAssertEqual(dismissal["baselineHideCount"] as? Int, baseline)
        let observedHides = try XCTUnwrap(dismissal["hideCount"] as? Int)
        XCTAssertGreaterThan(observedHides, baseline, "The transcript tap must start a new local dismissal.")
        XCTAssertEqual(dismissal["focusAccepted"] as? Bool, true)
        // The transition trace remains diagnostic. Both UIKit completion paths must expose the same conversation.
        XCTAssertTrue(
            ["reversed", "fully-dismissed"].contains(dismissal["status"] as? String ?? ""),
            "Expected an observed keyboard dismissal or reversal: \(dismissal)",
        )
        try assertVisible(answer, in: app, phase: "reopen", testCase: testCase)
        try assertVisible(citation, in: app, phase: "reopen-tail", testCase: testCase)
        XCTAssertEqual((input.value as? String)?.lowercased(), "pending")
        try require("Send remains reachable after reopening") { send.exists && send.isEnabled && send.isHittable }
        send.tap()
        try require("Stop is reachable during the synthetic pending turn") { stop.exists && stop.isEnabled && stop.isHittable }
        assertDockGeometry(app, phase: "cancel-ready", session: session, testCase: testCase)
        stop.tap()
        try require("Send returns after stopping") { send.exists && send.isHittable }
    }

    /// Compare the actual answer or tail with the owned scroll frame after subtracting foreground surfaces.
    static func assertVisible(_ target: XCUIElement, in app: XCUIApplication, phase: String, testCase: XCTestCase) throws {
        let history = UITestConditions.element(app, "rag-conversation-history")
        let keyboard = app.keyboards.firstMatch
        try require("Transcript target and its required keyboard must be present: \(phase)") {
            history.exists && target.exists && keyboard.exists && keyboard.isHittable
        }
        let window = try XCTUnwrap(FormWindowOwnership.resolve(app, scroll: history, target: target))
        let overlays = window.descendants(matching: .any).matching(identifier: "conversation-floating-composer-overlay")
        XCTAssertEqual(overlays.count, 1)
        let overlay = overlays.firstMatch
        let targetFrame = target.frame
        let scrollFrame = history.frame.intersection(window.frame)
        let keyboardFrame = keyboard.exists ? keyboard.frame : nil
        let overlayFrame = overlay.frame
        XCTAssertTrue(FormScrollGeometry.valid(targetFrame) && FormScrollGeometry.valid(overlayFrame))
        let occlusions = [Optional(overlayFrame), keyboardFrame].compactMap(\.self)
        let viewport = FormScrollGeometry.unobstructedScrollFrame(scrollFrame, target: targetFrame, controls: occlusions)
        let visible = targetFrame.intersection(viewport)
        let attachment = XCTAttachment(string: "target=\(targetFrame) visible=\(visible) viewport=\(viewport) scroll=\(scrollFrame) overlay=\(overlayFrame) keyboard=\(String(describing: keyboardFrame))")
        attachment.name = "conversation-transcript-\(phase)"
        attachment.lifetime = .keepAlways
        testCase.add(attachment)
        XCTAssertTrue(target.isHittable)
        XCTAssertTrue(viewport.insetBy(dx: -1, dy: -1).contains(targetFrame), "The final message or action is clipped: \(visible) of \(targetFrame)")
    }

    private enum ObservationError: Error { case conditionUnsatisfied }

    static func capture(_ app: XCUIApplication, send: XCUIElement, initial: Initial, session: String, testCase: XCTestCase) {
        let request = Date().timeIntervalSince1970 * 1000
        let notification = CFNotificationName("com.orot.tests.conversation-hit.\(session)" as CFString)
        CFNotificationCenterPostNotification(CFNotificationCenterGetDarwinNotifyCenter(), notification, nil, nil, true)
        let started = Date().timeIntervalSince1970 * 1000
        let history = UITestConditions.element(app, "rag-conversation-history")
        let keyboard = app.keyboards.firstMatch
        let roles = ["rag-conversation-sessions-toggle", "rag-conversation-new-session", "navigation-page-action-overflow", "navigation-toolbar"]
        func sample(_ element: XCUIElement) -> [String: Any] {
            let exists = element.exists
            return ["exists": exists, "frame": exists ? String(describing: element.frame) : "unavailable", "hittable": exists && element.isHittable]
        }
        let sendSample = sample(send)
        let historySample = sample(history)
        let keyboardSample = sample(keyboard)
        let controls = Dictionary(uniqueKeysWithValues: roles.map { ($0, sample(UITestConditions.element(app, $0))) })
        let ended = Date().timeIntervalSince1970 * 1000
        let payload: [String: Any] = ["initial": ["startedAtMs": initial.startedAtMs, "endedAtMs": initial.endedAtMs, "enabled": initial.enabled, "hittable": initial.hittable], "requestAtMs": request, "startedAtMs": started, "endedAtMs": ended, "send": sendSample, "history": historySample, "keyboard": keyboardSample, "controls": controls]
        let data = (try? JSONSerialization.data(withJSONObject: payload, options: [.sortedKeys])) ?? Data()
        let attachment = XCTAttachment(data: data, uniformTypeIdentifier: "public.json")
        attachment.name = "conversation-hit-ax"
        attachment.lifetime = .keepAlways
        testCase.add(attachment)
        // A missing or stale acknowledgement is evidence unavailable, never a substitute for the failed assertion.
        let snapshot = NavigationUITestConditions.observationSnapshot(app, testCase: testCase, attachmentName: "conversation-hit-native-\(session)")
        let native = snapshot?["conversationHit"] as? [String: Any]
        let matched = correlated(native, markerAt: snapshot?["atMs"] as? Double, initial: initial, requestAt: request, session: session)
        let status = XCTAttachment(string: matched ? "correlated model geometry" : "unavailable, stale, or ambiguous sample")
        status.name = "conversation-hit-correlation"
        status.lifetime = .keepAlways
        testCase.add(status)
    }

    static func correlated(_ native: [String: Any]?, markerAt: Double?, initial: Initial, requestAt: Double, session: String) -> Bool {
        guard native?["session"] as? String == session, native?["sampleCount"] as? Int == 1,
              let received = native?["receivedAtMs"] as? Double, let sample = native?["sample"] as? [String: Any],
              sample["status"] as? String == "available", sample["ancestorComplete"] as? Bool == true,
              let windowID = sample["windowID"] as? String, !windowID.isEmpty, windowID != "unavailable", sample["sendWindowID"] as? String == windowID,
              let started = sample["startedAtMs"] as? Double, let ended = sample["endedAtMs"] as? Double, let markerAt
        else { return false }
        return [initial.startedAtMs, initial.endedAtMs, requestAt, received, started, ended, markerAt].allSatisfy(\.isFinite) && initial.startedAtMs <= initial.endedAtMs && initial.endedAtMs <= requestAt && requestAt <= received && received <= started && started <= ended && ended <= markerAt
    }
}
