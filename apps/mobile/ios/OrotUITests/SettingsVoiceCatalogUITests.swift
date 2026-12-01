import XCTest

/// Drive stock Settings against display-only catalog data with a synthetic Refresh failure.
final class SettingsVoiceCatalogUITests: OrotFailFastTestCase {
    @MainActor
    func testCachedVoiceModelsExposeOnlyPublicIdentifiersAndKeepRefresh() throws {
        let app = XCUIApplication()
        app.launchArguments = [
            "-OROT_TEST_SCENARIO", "settings-voice-catalog",
            "-AppleLanguages", "(ko)", "-AppleLocale", "ko_KR",
        ]
        app.launch()
        defer { app.terminate() }

        NavigationUITestConditions.route(app, markers: ["settings-title"])
        let openModels = UITestConditions.element(app, "settings-open-provider")
        guard FormUITestConditions.reveal(openModels, in: app, scrollID: "navigation-route-scroll") != nil else { return }
        XCTAssertTrue(openModels.isHittable)
        openModels.tap()

        let screenID = "settings-provider-screen"
        NavigationUITestConditions.route(app, markers: [screenID])
        let voiceTab = UITestConditions.element(app, "model-tab-voice")
        guard FormUITestConditions.reveal(voiceTab, in: app, scrollID: screenID, towardTop: true) != nil else { return }
        XCTAssertTrue(voiceTab.isHittable)
        voiceTab.tap()

        // Query the controls directly. The layout-only Apple section need not be
        // their ancestor in the native accessibility tree.
        let system = UITestConditions.element(app, "voice-model-apple-system-speech")
        let pcc = UITestConditions.element(app, "provider-option-0")
        let speech = UITestConditions.element(app, "voice-model-gpt-live-1.1")
        let tools = UITestConditions.element(app, "voice-tool-model-gpt-6-sol")
        try assertRow(system, in: app, scrollID: screenID, contains: ["Apple 시스템 음성"], excludes: ["apple-system-speech"])
        try assertRow(
            pcc,
            in: app,
            scrollID: screenID,
            contains: ["Apple Intelligence", "Private Cloud Compute에서 처리", "사용 승인을 받지 못했어요."],
            excludes: ["apple-private-cloud-compute-default"],
        )
        XCTAssertFalse(pcc.isEnabled)
        try assertRow(speech, in: app, scrollID: screenID, contains: ["GPT-Live-1.1", "gpt-live-1.1"])
        try assertRow(tools, in: app, scrollID: screenID, contains: ["GPT-6 Sol", "gpt-6-sol"])
        XCTAssertFalse(speech.isEnabled)
        XCTAssertFalse(tools.isEnabled)

        let refresh = app.buttons["voice-model-refresh"]
        _ = try XCTUnwrap(FormUITestConditions.reveal(refresh, in: app, scrollID: screenID, towardTop: true))
        XCTAssertTrue(refresh.isHittable)
        XCTAssertTrue(refresh.isEnabled)
        XCTAssertEqual(refresh.label, "음성 모델 새로고침")
        XCTAssertFalse(app.staticTexts["이 API 계정의 모델 목록을 새로고침해 주세요."].exists)
        XCTAssertFalse(app.staticTexts["이 API 계정의 이전 조회 목록입니다. 최신 목록이 아니므로 새로고침 후 선택해 주세요."].exists)
        XCTAssertEqual(app.secureTextFields.count, 0)

        refresh.tap()
        XCTAssertTrue(app.staticTexts["네트워크 연결을 확인한 뒤 다시 시도해 주세요."].waitForAppearance())
        XCTAssertFalse(speech.isEnabled)
        XCTAssertFalse(tools.isEnabled)
    }

    @MainActor
    private func assertRow(
        _ row: XCUIElement,
        in app: XCUIApplication,
        scrollID: String,
        contains: [String],
        excludes: [String] = [],
    ) throws {
        // Use the viewport's measured reveal before reading content, including for disabled rows.
        _ = try XCTUnwrap(FormUITestConditions.reveal(row, in: app, scrollID: scrollID, requireHittable: false))
        XCTAssertTrue(row.exists)
        // React Native can group the rendered copy into the row label or expose text descendants.
        let labels = [row.label] + row.staticTexts.allElementsBoundByIndex.map(\.label)
        for text in contains {
            XCTAssertTrue(labels.contains { $0.contains(text) }, "Missing \(text) in \(labels)")
        }
        for text in excludes {
            XCTAssertFalse(labels.contains { $0.contains(text) }, "Unexpected \(text) in \(labels)")
        }
    }
}
