import XCTest

/// Records and asserts the operating system's spoken result instead of treating an accessibility label as speech evidence.
@available(iOS 27.0, *)
@MainActor
func assertVoiceOverSpeechOutput(
    _ output: XCUIVoiceOverService.Output,
    expected: String,
    phase: String,
    evidence: [String: Any] = [:],
    testCase: XCTestCase,
    file: StaticString = #filePath,
    line: UInt = #line,
) {
    var payload: [String: Any] = ["utterance": output.utterance, "expected": expected]
    for (key, value) in evidence {
        payload[key] = value
    }
    let data = (try? JSONSerialization.data(withJSONObject: payload, options: [.sortedKeys])) ?? Data()
    let attachment = XCTAttachment(data: data, uniformTypeIdentifier: "public.json")
    attachment.name = "voiceover-\(phase)"
    attachment.lifetime = .keepAlways
    testCase.add(attachment)
    XCTAssertTrue(output.utterance.contains(expected), "Unexpected actual VoiceOver utterance: \(output.utterance)", file: file, line: line)
}

/// Owns VoiceOver's Simulator-wide setting and restores it after speech-focused test journeys.
@available(iOS 27.0, *)
@MainActor
struct VoiceOverTestSession {
    private let originallyEnabled = XCUIDevice.shared.voiceOverService.isEnabled

    func registerRestoration(in testCase: XCTestCase) {
        let previousSetting = originallyEnabled
        testCase.addTeardownBlock { @MainActor in
            let service = XCUIDevice.shared.voiceOverService
            if service.isEnabled != previousSetting {
                if previousSetting {
                    try service.enable()
                } else {
                    try service.disable()
                }
            }
            XCTAssertEqual(service.isEnabled, previousSetting)
        }
    }

    /// Keeps layout and reflow assertions in ordinary interaction mode before testing spoken output.
    func prepareForStandardInteraction() throws {
        let service = XCUIDevice.shared.voiceOverService
        if service.isEnabled {
            try service.disable()
        }
    }

    /// Requires native speech from the tapped element and rejects implementation names in that utterance.
    func assertSpeech(
        from element: XCUIElement,
        expected: String,
        forbiddenTerms: [String],
        phase: String,
        testCase: XCTestCase,
    ) throws {
        let service = XCUIDevice.shared.voiceOverService
        if !service.isEnabled {
            try service.enable()
        }
        XCTAssertTrue(service.isEnabled)
        XCTAssertTrue(element.exists && element.isHittable, element.debugDescription)
        element.tap()
        let output = try service.currentSpeech()
        assertVoiceOverSpeechOutput(output, expected: expected, phase: phase, testCase: testCase)
        for term in forbiddenTerms {
            XCTAssertFalse(
                output.utterance.localizedCaseInsensitiveContains(term),
                "VoiceOver exposed \(term) terminology: \(output.utterance)",
            )
        }
    }
}

extension RootNavigationUITests {
    /// Uses real VoiceOver speech and touch activation; AX labels alone cannot prove focus or activation.
    @MainActor
    func testVoiceOverReadsAndActivatesRightRailNavigation() throws {
        guard #available(iOS 27.0, *) else {
            XCTFail("The registered Duo VoiceOver journey requires the public iOS 27 service")
            return
        }
        let app = XCUIApplication()
        let service = XCUIDevice.shared.voiceOverService
        let originallyEnabled = service.isEnabled
        // Register cleanup before launch or enablement so errors cannot leave this owned Simulator changed.
        addTeardownBlock { @MainActor in
            defer { UITestConditions.terminateStandaloneApp(app) }
            do {
                if service.isEnabled != originallyEnabled {
                    if originallyEnabled {
                        try service.enable()
                    } else {
                        try service.disable()
                    }
                }
                self.voiceOverAttachment("restoration", ["originallyEnabled": originallyEnabled, "enabled": service.isEnabled])
                XCTAssertEqual(service.isEnabled, originallyEnabled)
            } catch {
                self.voiceOverError(error, phase: "restoration")
                throw error
            }
        }
        app.launchArguments = [
            "-OROT_TEST_PROFILE", "core", "-OROT_TEST_UI_GEOMETRY", "YES",
            "-OROT_TEST_NAVIGATION_OBSERVATION", "YES", "-OROT_TEST_NAVIGATION_FOCUS_OBSERVATION", "YES", "-AppleLanguages", "(ko)", "-AppleLocale", "ko_KR",
        ]
        do {
            try service.enable()
            XCTAssertTrue(service.isEnabled)
            app.launch()
            NavigationUITestConditions.route(app, markers: ["rag-conversation-screen"])
            NavigationUITestConditions.assertRetiredConversationTabAbsent(app)
            let overview = try NavigationUITestConditions.navigationAction(app, "navigation-tab-overview").control
            try focusWithVoiceOver(overview, expected: "한눈에 탭", service: service, observationApp: app)
            // The four existing root actions form a single ordered navigation group in both Duo states.
            for label in ["식단 탭", "기록 탭", "설정 탭"] {
                try assertVoiceOverSpeech("root-forward-\(label)", expected: label) { try service.moveForward() }
            }
            let settings = try NavigationUITestConditions.navigationAction(app, "navigation-tab-settings").control
            settings.doubleTap()
            NavigationUITestConditions.route(app, markers: ["settings-title"])
            XCTAssertTrue(settings.isSelected)
            try NavigationGeometryUITestConditions.captureBoundary(app, navigationID: "navigation-tab-settings", name: "voiceover-settings-activation", testCase: self)

            let health = UITestConditions.element(app, "settings-open-permissions-and-sync")
            try focusWithVoiceOver(health, expected: "권한 및 동기화", service: service)
            health.doubleTap()
            NavigationUITestConditions.route(app, markers: ["settings-permissions-and-sync-title"])
            let back = try NavigationUITestConditions.navigationAction(app, "navigation-back").control
            try focusWithVoiceOver(back, expected: "이전 화면으로 돌아가기", service: service)
            back.doubleTap()
            NavigationUITestConditions.route(app, markers: ["settings-title"])

            try focusWithVoiceOver(health, expected: "권한 및 동기화", service: service)
            health.doubleTap()
            NavigationUITestConditions.route(app, markers: ["settings-permissions-and-sync-title"])
            try focusWithVoiceOver(back, expected: "이전 화면으로 돌아가기", service: service)
            XCTAssertFalse(app.buttons["navigation-home"].exists)
            back.doubleTap()
            NavigationUITestConditions.route(app, markers: ["settings-title"])
            XCTAssertTrue(service.isEnabled)
        } catch {
            voiceOverError(error, phase: "journey")
            throw error
        }
    }

    @available(iOS 27.0, *)
    @MainActor
    private func focusWithVoiceOver(_ control: XCUIElement, expected: String, service: XCUIVoiceOverService, observationApp: XCUIApplication? = nil) throws {
        XCTAssertTrue(UITestConditions.exists(control) && control.isHittable)
        // Require actual service speech after one touch before sending the separate activation gesture.
        control.tap()
        try assertVoiceOverSpeech("focus-\(expected)", expected: expected, observationApp: observationApp) { try service.currentSpeech() }
    }

    @available(iOS 27.0, *)
    @MainActor
    private func assertVoiceOverSpeech(_ phase: String, expected: String, observationApp: XCUIApplication? = nil, read: () throws -> XCUIVoiceOverService.Output) throws {
        let readStarted = Date().timeIntervalSince1970 * 1000
        let output = try read()
        let readEnded = Date().timeIntervalSince1970 * 1000
        assertVoiceOverSpeechOutput(
            output,
            expected: expected,
            phase: phase,
            evidence: ["readStartedAtMs": readStarted, "readEndedAtMs": readEnded],
            testCase: self,
        )
        if let observationApp {
            captureHomeFocus(observationApp, speechStartedAtMs: readStarted, speechEndedAtMs: readEnded)
        }
    }

    /// One immutable XCTest snapshot follows the original Output attachment and precedes its unchanged assertion.
    /// The native 200 ms sample, RN marker delivery and runner IPC are non-atomic and can affect timing.
    @MainActor
    private func captureHomeFocus(_ app: XCUIApplication, speechStartedAtMs: Double, speechEndedAtMs: Double) {
        let requested = Date().timeIntervalSince1970 * 1000
        var payload: [String: Any] = ["snapshotRequestedAtMs": requested, "speechStartedAtMs": speechStartedAtMs,
                                      "speechEndedAtMs": speechEndedAtMs, "timestampUnits": "unix-milliseconds",
                                      "nativeSamplingIntervalMs": 200, "atomic": false]
        do {
            let snapshot = try UITestConditions.element(app, "navigation-test-observation").snapshot()
            payload["snapshotReturnedAtMs"] = Date().timeIntervalSince1970 * 1000
            // Use only this snapshot's immutable attributes; never exists/text requery or wait for a newer sample.
            let text = (snapshot.value as? String).flatMap { $0.isEmpty ? nil : $0 } ?? snapshot.label
            guard let data = text.data(using: .utf8),
                  let root = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let geometry = root["windowGeometry"] as? [String: Any],
                  let ended = geometry["sampleEndedAtMs"] as? Double,
                  let focus = geometry["homeFocus"] ?? (geometry["navigationControls"] as? [String: Any])?["homeFocus"]
            else {
                payload["status"] = "missing"
                voiceOverAttachment("home-focus-observation", payload)
                return
            }
            payload["status"] = ended < speechStartedAtMs ? "stale" : "sampled"
            payload["nativeSampleAgeAtQueryMs"] = requested - ended
            payload["sampleStartedAtMs"] = geometry["sampleStartedAtMs"]
            payload["sampleEndedAtMs"] = ended
            payload["homeFocus"] = focus
            payload["appVoiceOver"] = geometry["appVoiceOver"]
        } catch {
            payload["status"] = "error"
            payload["snapshotReturnedAtMs"] = Date().timeIntervalSince1970 * 1000
            payload["errorDomain"] = (error as NSError).domain
            payload["errorCode"] = (error as NSError).code
        }
        voiceOverAttachment("home-focus-observation", payload)
    }

    @MainActor
    private func voiceOverError(_ error: Error, phase: String) {
        let nativeError = error as NSError
        voiceOverAttachment("\(phase)-error", ["domain": nativeError.domain, "code": nativeError.code, "description": String(reflecting: error)])
    }

    @MainActor
    private func voiceOverAttachment(_ phase: String, _ payload: [String: Any]) {
        let data = (try? JSONSerialization.data(withJSONObject: payload, options: [.sortedKeys])) ?? Data()
        let attachment = XCTAttachment(data: data, uniformTypeIdentifier: "public.json")
        attachment.name = "voiceover-\(phase)"
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
