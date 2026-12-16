import XCTest

/// Drive stock Settings against display-only catalog data with a synthetic Refresh failure.
final class SettingsVoiceCatalogUITests: OrotFailFastTestCase {
    @MainActor
    func testLegacyCachedVoiceModelsExposeOnlyPublicIdentifiersAndKeepRefresh() throws {
        let app = XCUIApplication()
        app.launchArguments = [
            "-OROT_TEST_SCENARIO", "settings-voice-catalog",
            "-OROT_TEST_LEGACY_VOICE_CATALOG", "synthetic",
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
    func testFeatureVoiceCatalogKeepsCachedSpeechUnavailableAndRefreshesWithoutKeys() throws {
        let app = XCUIApplication()
        app.launchArguments = [
            "-OROT_TEST_SCENARIO", "settings-voice-catalog",
            "-AppleLanguages", "(ko)", "-AppleLocale", "ko_KR",
        ]
        app.launch()
        defer { app.terminate() }

        NavigationUITestConditions.route(app, markers: ["settings-title"])
        let settings = UITestConditions.element(app, "settings-open-provider")
        _ = try XCTUnwrap(FormUITestConditions.reveal(settings, in: app, scrollID: "navigation-route-scroll"))
        settings.tap()
        let screenID = "settings-provider-screen"
        NavigationUITestConditions.route(app, markers: [screenID])

        let provider = UITestConditions.element(app, "voice-feature-model-provider")
        let model = UITestConditions.element(app, "voice-feature-model-model")
        _ = try XCTUnwrap(FormUITestConditions.reveal(model, in: app, scrollID: screenID))
        XCTAssertEqual(model.value as? String, "Apple 시스템 음성")
        model.tap()
        let local = try nativeOption("Apple 시스템 음성", in: app)
        XCTAssertTrue(local.isSelected)
        local.tap()

        _ = try XCTUnwrap(FormUITestConditions.reveal(provider, in: app, scrollID: screenID))
        provider.tap()
        let openAI = try nativeOption("OpenAI API", in: app)
        XCTAssertTrue(openAI.isHittable)
        openAI.tap()
        _ = try XCTUnwrap(FormUITestConditions.reveal(model, in: app, scrollID: screenID))
        XCTAssertEqual(model.value as? String, "선택 안 함")
        model.tap()

        let cached = try nativeOption("GPT-Live-1.1", in: app)
        XCTAssertFalse(cached.isEnabled)
        XCTAssertFalse(cached.isSelected)
        XCTAssertEqual(model.value as? String, "선택 안 함")
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.04, dy: 0.15)).tap()
        XCTAssertTrue(cached.waitForNonExistence(timeout: 5))
        XCTAssertFalse(UITestConditions.element(app, "model-tab-voice").exists)
        XCTAssertEqual(app.secureTextFields.count, 0)
        let refresh = app.buttons["voice-model-refresh"]
        _ = try XCTUnwrap(FormUITestConditions.reveal(refresh, in: app, scrollID: screenID))
        XCTAssertTrue(refresh.isHittable)
        XCTAssertTrue(refresh.isEnabled)
        XCTAssertEqual(refresh.label, "OpenAI API 모델 새로고침")
        let refreshCount = app.staticTexts["synthetic-voice-catalog-refresh-count"]
        UITestConditions.value(refreshCount, equals: "0")
        refresh.tap()
        UITestConditions.value(refreshCount, equals: "1")
        XCTAssertTrue(app.staticTexts["네트워크 연결을 확인한 뒤 다시 시도해 주세요."].waitForAppearance())
        _ = try XCTUnwrap(FormUITestConditions.reveal(model, in: app, scrollID: screenID))
        XCTAssertEqual(model.value as? String, "선택 안 함")
        model.tap()
        let afterRefresh = try nativeOption("GPT-Live-1.1", in: app)
        XCTAssertFalse(afterRefresh.isEnabled)
        XCTAssertFalse(afterRefresh.isSelected)
        XCTAssertEqual(app.secureTextFields.count, 0)
    }

    @MainActor
    private func nativeOption(_ title: String, in app: XCUIApplication) throws -> XCUIElement {
        let menuItem = app.menuItems[title]
        let button = app.buttons[title]
        let deadline = Date().addingTimeInterval(5)
        while Date() < deadline {
            if menuItem.exists {
                return menuItem
            }
            if button.exists {
                return button
            }
            RunLoop.current.run(until: Date().addingTimeInterval(0.05))
        }
        return try XCTUnwrap([menuItem, button].first(where: \.exists),
                             "UIKit did not expose the expected native menu option: \(title)")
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
