import XCTest

/// Compare the same Live status and controls with actual VoiceOver speech on explicit viewports.
@MainActor
final class LiveVoiceStatusSpeechUITests: OrotFailFastTestCase {
    func testVoiceOverReadsExpandedLiveStatusAndControlsInOrder() throws {
        try verifyReadingOrder(expanded: true)
    }

    func testVoiceOverReadsCompactLiveStatusAndControlsInOrder() throws {
        try verifyReadingOrder(expanded: false)
    }

    private func verifyReadingOrder(expanded: Bool) throws {
        guard #available(iOS 27.0, *) else {
            XCTFail("The VoiceOver speech service requires iOS 27")
            return
        }
        let voiceOver = VoiceOverTestSession()
        voiceOver.registerRestoration(in: self)
        try voiceOver.prepareForStandardInteraction()
        if !expanded {
            // SpringBoard owns this Korean label. A missing system utterance must stop the app journey.
            guard try verifySystemSpeech() else { return }
            try voiceOver.prepareForStandardInteraction()
        }
        let app = XCUIApplication()
        let previousOrientation = XCUIDevice.shared.orientation
        XCUIDevice.shared.orientation = .landscapeRight
        defer {
            UITestConditions.terminateStandaloneApp(app)
            XCUIDevice.shared.orientation = previousOrientation
        }
        app.launchArguments = [
            "-OROT_E2E_PROBE", "live-voice-status-speech",
            "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL",
            "-AppleLanguages", "(ko)", "-AppleLocale", "ko_KR",
        ]
        app.launch()

        let nameID = "voice-call-assistant-name"
        let statusID = "voice-call-status"
        let muteID = "voice-call-mute"
        let endID = "voice-call-end"
        let name = app.staticTexts.matching(identifier: nameID).element
        XCTAssertTrue(UITestConditions.exists(name))
        let window = try FormWindowOwnership.resolveStage(app, observed: nil, required: [nameID, statusID, muteID, endID])
        let frame = window.frame
        XCTAssertGreaterThan(frame.width, frame.height)
        // The same fixture must receive a measured compact or expanded window from UIKit.
        let shortSide = min(frame.width, frame.height)
        if expanded {
            XCTAssertGreaterThanOrEqual(shortSide, 650, "The test requires an expanded landscape window")
        } else {
            XCTAssertLessThan(shortSide, 650, "The control requires a compact landscape window")
        }

        let status = window.staticTexts.matching(identifier: statusID).element
        let mute = window.buttons.matching(identifier: muteID).element
        let end = window.buttons.matching(identifier: endID).element
        XCTAssertEqual(name.label, "합성 도우미")
        XCTAssertEqual(status.label, "듣고 있어요. 잠시 멈추면 답변을 준비해요.")
        XCTAssertEqual(mute.label, "마이크 끄기")
        XCTAssertEqual(end.label, "음성 대화 종료")
        // The name is a speech positive control. Each forward step must be the next actual stop.
        try voiceOver.assertSpeech(from: name, expected: name.label, forbiddenTerms: [], phase: "live-assistant", testCase: self)
        let service = XCUIDevice.shared.voiceOverService
        try assertVoiceOverSpeechOutput(service.moveForward(), expected: status.label, phase: "live-status", testCase: self)
        try assertVoiceOverSpeechOutput(service.moveForward(), expected: mute.label, phase: "live-mute", testCase: self)
        try assertVoiceOverSpeechOutput(service.moveForward(), expected: end.label, phase: "live-end", testCase: self)
    }

    @available(iOS 27.0, *)
    private func verifySystemSpeech() throws -> Bool {
        try XCTContext.runActivity(named: "Read the Korean Settings icon on the Home Screen") { _ in
            XCUIDevice.shared.press(.home)
            let home = XCUIApplication(bundleIdentifier: "com.apple.springboard")
            let icon = home.icons["설정"]
            let service = XCUIDevice.shared.voiceOverService
            try service.enable()
            guard service.isEnabled, icon.waitForAppearance(), icon.isHittable, icon.label == "설정" else {
                XCTFail("The Korean Settings icon must be available on the VoiceOver-enabled Home Screen")
                return false
            }
            // A single touch explores the icon. Settings must stay closed while the system supplies its speech.
            icon.tap()
            guard XCUIApplication(bundleIdentifier: "com.apple.Preferences").state != .runningForeground else {
                XCTFail("Touching the Settings icon activated the app instead of exploring the Home Screen")
                return false
            }
            let output = try service.currentSpeech()
            assertVoiceOverSpeechOutput(output, expected: "설정", phase: "system-settings", testCase: self)
            return output.utterance.contains("설정")
        }
    }
}
