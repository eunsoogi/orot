import XCTest

/// Real modal geometry and controls with synthetic audio/provider dependencies, not microphone or AEC evidence.
@MainActor
final class VoiceConversationCallUITests: OrotFailFastTestCase {
    func testLiveConnectingIndicatorInExpandedWindow() throws {
        try verifyLiveConnectingIndicator(expanded: true)
    }

    func testLiveConnectingIndicatorInCompactWindow() throws {
        try verifyLiveConnectingIndicator(expanded: false)
    }

    /// The selected device must supply the requested viewport. No test override chooses the modal's layout.
    private func verifyLiveConnectingIndicator(expanded: Bool) throws {
        let mode = expanded ? "expanded" : "compact"
        try XCTSkipUnless(ProcessInfo.processInfo.environment["OROT_LIVE_VOICE_GEOMETRY"] == mode,
                          "Select the \(mode) native viewport with OROT_LIVE_VOICE_GEOMETRY=\(mode)")
        let app = XCUIApplication()
        app.launchArguments = [
            "-OROT_E2E_PROBE", "live-voice-geometry",
            "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryL",
        ]
        let previousOrientation = XCUIDevice.shared.orientation
        XCUIDevice.shared.orientation = .landscapeRight
        defer {
            UITestConditions.terminateStandaloneApp(app)
            XCUIDevice.shared.orientation = previousOrientation
        }
        app.launch()

        // Fabric can expose both a text host and its child with the same label.
        let names = app.staticTexts.matching(NSPredicate(format: "identifier == %@", "voice-call-assistant-name"))
        let statuses = app.staticTexts.matching(NSPredicate(format: "identifier == %@", "voice-call-status"))
        let name = names.element
        let marker = UITestConditions.element(app, "live-voice-geometry-receipt")
        let mute = app.buttons["voice-call-mute"]
        let end = app.buttons["voice-call-end"]
        let preparingLabel = NSPredicate(format: "label == %@", "음성 대화를 준비하고 있어요.")
        let preparing = statuses.matching(preparingLabel).element
        guard UITestConditions.exists(preparing), statuses.count == 1, names.count == 1, name.exists else {
            XCTFail("The real Live modal never showed its preparing status and identity")
            return
        }
        XCTAssertEqual(name.label, "Synthetic Live assistant")
        let (connecting, viewport) = try liveGeometry("authorizing", name: name, marker: marker)
        attachLiveScreenshot(app, name: "live-\(mode)-connecting")
        let shortSide = min(viewport.width, viewport.height)
        XCTAssertGreaterThan(viewport.width, viewport.height)
        if expanded {
            XCTAssertGreaterThanOrEqual(shortSide, 650, "A folded or narrow viewport cannot prove expanded Duo geometry")
        } else {
            XCTAssertLessThan(shortSide, 650, "The compact control requires a genuinely smaller viewport")
        }
        let capsule = try connecting.indicator(connecting: true)
        let controls = try assertLiveAxis(connecting, indicator: capsule, status: preparing, name: name, mute: mute, end: end)

        // This touch reaches only the synthetic port. The modal itself renders the ensuing listening state.
        let openReady = UITestConditions.element(app, "live-voice-open-readiness")
        let opened = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            openReady.exists && UITestConditions.text(openReady) == "ready"
        }, object: nil)
        guard UITestConditions.wait(for: [opened], on: [openReady]) == .completed else {
            XCTFail("The synthetic connection did not finish opening")
            return
        }
        XCTAssertTrue(name.isHittable)
        name.tap()
        let listening = statuses.matching(NSPredicate(format: "label == %@", "듣고 있어요. 잠시 멈추면 답변을 준비해요.")).element
        guard UITestConditions.exists(listening), statuses.count == 1 else {
            XCTFail("The synthetic listening event did not reach the Live modal")
            return
        }
        XCTAssertEqual(app.staticTexts.matching(preparingLabel).count, 0)
        let (connected, connectedViewport) = try liveGeometry("listening", name: name, marker: marker)
        attachLiveScreenshot(app, name: "live-\(mode)-listening")
        XCTAssertEqual(viewport, connectedViewport)
        let waveform = try connected.indicator(connecting: false)
        let connectedControls = try assertLiveAxis(connected, indicator: waveform, status: listening, name: name, mute: mute, end: end)
        XCTAssertEqual(controls, connectedControls, "The visible mute and end controls should stay in place on connection")
        end.tap()
        let dismissed = XCTNSPredicateExpectation(
            predicate: NSPredicate(format: "exists == false"),
            object: UITestConditions.element(app, "voice-call-screen"),
        )
        XCTAssertEqual(UITestConditions.wait(for: [dismissed], on: [UITestConditions.element(app, "voice-call-screen")]), .completed)
    }

    /// Correlate the fresh, phase-specific UIKit receipt with the real accessible name, status, and controls.
    private func liveGeometry(_ phase: String, name: XCUIElement, marker: XCUIElement) throws -> (LiveVoiceGeometry, CGRect) {
        XCTAssertTrue(name.isHittable)
        name.tap()
        let ready = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            marker.exists && UITestConditions.text(marker).contains("\"phase\":\"\(phase)\"")
        }, object: nil)
        guard UITestConditions.wait(for: [ready], on: [marker]) == .completed else {
            throw LiveVoiceGeometryError.missingReceipt(phase)
        }
        let payload = Data(UITestConditions.text(marker).utf8)
        let attachment = XCTAttachment(data: payload, uniformTypeIdentifier: "public.json")
        attachment.name = "live-voice-native-\(phase)"
        attachment.lifetime = .keepAlways
        add(attachment)
        let receipt = try JSONDecoder().decode(LiveVoiceGeometry.Receipt.self, from: payload)
        let geometry = try XCTUnwrap(receipt.geometry, "No native geometry for \(phase)")
        XCTAssertEqual(receipt.phase, phase)
        guard geometry.status == "available" else {
            throw LiveVoiceGeometryError.unavailable(phase: phase, status: geometry.status, matchCount: geometry.matchCount)
        }
        return try (geometry, XCTUnwrap(geometry.window).visibleFrame())
    }

    private func assertLiveAxis(_ geometry: LiveVoiceGeometry, indicator: CGRect, status: XCUIElement, name: XCUIElement,
                                mute: XCUIElement, end: XCUIElement) throws -> [CGRect]
    {
        let surface = try XCTUnwrap(geometry.surface).visibleFrame()
        let avatar = try XCTUnwrap(geometry.avatar).visibleFrame()
        // At the launch's standard text size, the measured safe-area content height drives the Live layout.
        // An unfolded window can still have a short safe area and use the smaller avatar.
        let expectedAvatarSize: CGFloat = surface.height < 680 ? 64 : 112
        XCTAssertEqual(avatar.width, expectedAvatarSize, accuracy: 1, "Unexpected avatar width for Live safe height \(surface.height)")
        XCTAssertTrue(status.exists && name.exists)
        let nameFrame = name.frame
        let statusFrame = status.frame
        for frame in [avatar, nameFrame, indicator, statusFrame] {
            XCTAssertFalse(frame.isEmpty)
            XCTAssertTrue(surface.insetBy(dx: -1, dy: -1).contains(frame), "\(frame) lies outside Live surface \(surface)")
            XCTAssertEqual(frame.midX, avatar.midX, accuracy: 2)
        }
        XCTAssertLessThanOrEqual(avatar.maxY, nameFrame.minY + 1)
        XCTAssertLessThanOrEqual(nameFrame.maxY, indicator.minY + 1)
        XCTAssertLessThanOrEqual(indicator.maxY, statusFrame.minY + 1)
        XCTAssertTrue(mute.exists && mute.isHittable && mute.isEnabled)
        XCTAssertTrue(end.exists && end.isHittable && end.isEnabled)
        let controls = [mute.frame, end.frame]
        XCTAssertEqual(controls[0].union(controls[1]).midX, avatar.midX, accuracy: 2)
        for control in controls {
            XCTAssertGreaterThanOrEqual(control.width, 44)
            XCTAssertGreaterThanOrEqual(control.height, 44)
            XCTAssertGreaterThan(control.minY, statusFrame.maxY)
        }
        return controls
    }

    private func attachLiveScreenshot(_ app: XCUIApplication, name: String) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    func testSyntheticFullScreenCallMuteResumeAndEndWithLargeText() {
        let app = XCUIApplication()
        app.launchArguments = [
            "-OROT_E2E_PROBE", "voice-call",
            "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL",
            "-AppleLanguages", "(en)", "-AppleLocale", "en_US",
        ]
        app.launch()
        defer { UITestConditions.terminateStandaloneApp(app) }
        let identity = UITestConditions.element(app, "voice-call-identity")
        guard UITestConditions.exists(identity) else { XCTFail("Synthetic fixture readiness cancelled"); return }
        // Readiness is established independently; a wrong exact-ID query now fails immediately.
        let surface = UITestConditions.element(app, "voice-call-screen")
        guard surface.exists else { XCTFail("Missing voice-call-screen after fixture readiness"); return }
        // This diagnostic uses fixture text, not the saved-avatar provider; persistence is covered separately.
        XCTAssertEqual(identity.frame.midX, surface.frame.midX, accuracy: 2)
        XCTAssertGreaterThanOrEqual(identity.frame.minY, surface.frame.minY)
        XCTAssertLessThanOrEqual(identity.frame.maxX, surface.frame.maxX)
        let initial = XCTAttachment(screenshot: app.screenshot())
        initial.name = "synthetic-voice-large-text"
        initial.lifetime = .keepAlways
        add(initial)
        guard ready("Synthetic listening", in: app) else { return }
        guard tap("음소거", in: app, scroll: surface) else { return }
        guard ready("음소거 중이에요. 내 목소리는 전달되지 않아요.", in: app) else { return }
        guard tap("음소거 해제", in: app, scroll: surface) else { return }
        guard ready("Synthetic listening", in: app) else { return }
        guard tap("말하기 완료", in: app, scroll: surface) else { return }
        guard ready("Synthetic speaking", in: app) else { return }
        XCTAssertFalse(UITestConditions.element(app, "voice-call-interrupt").exists)
        let transcript = UITestConditions.element(app, "voice-transcript-scroll")
        XCTAssertTrue(transcript.exists)
        // The probe renders a synthetic identity view; it does not load saved appearance.
        let caption = transcript.descendants(matching: .any)
            .matching(identifier: "voice-transcript-line")
            .matching(NSPredicate(format: "label == %@", "비서: Synthetic fixture output"))
            .firstMatch
        XCTAssertTrue(caption.exists)
        // Inject speechStarted through the fake native port; never invoke a removed manual control.
        guard tap("Simulate speech start", in: app, scroll: surface) else { return }
        guard ready("Synthetic listening", in: app) else { return }
        guard tap("음성 대화 종료", in: app, scroll: surface) else { return }
        let closed = UITestConditions.element(app, "voice-fixture-state")
        let ended = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label == %@", "closed"), object: closed)
        XCTAssertEqual(UITestConditions.wait(for: [ended], on: [closed]), .completed, app.debugDescription)
        XCTAssertFalse(surface.exists, "The call modal must leave the native hierarchy after End")
    }

    private func ready(_ status: String, in app: XCUIApplication) -> Bool {
        let ready = UITestConditions.exists(app.staticTexts[status])
        XCTAssertTrue(ready, "Voice phase observation cancelled: \(status)")
        return ready
    }

    /// Scroll only the known call-owned surface; never infer an owner from the application's modal windows.
    private func tap(_ label: String, in app: XCUIApplication, scroll: XCUIElement) -> Bool {
        let button = app.buttons[label]
        guard button.exists else { XCTFail("Missing call control: \(label)"); return false }
        // XXXL content may span several viewports. Keep navigation bounded and owned.
        for _ in 0 ..< 8 {
            if button.isHittable {
                break
            }
            if button.frame.maxY < scroll.frame.minY {
                scroll.swipeDown()
            } else {
                scroll.swipeUp()
            }
        }
        guard button.isHittable, button.isEnabled else { XCTFail("Unreachable call control: \(label)"); return false }
        XCTAssertGreaterThanOrEqual(button.frame.width, 44)
        XCTAssertGreaterThanOrEqual(button.frame.height, 44)
        button.tap()
        return true
    }
}
