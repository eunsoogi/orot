import XCTest

#if targetEnvironment(simulator)
    /// A dedicated owned Core Simulator must contain only the four generated
    /// day-photo assets. The test uses the same selection, consent, Photos
    /// scan, classification, review, save, and subsequent scan as the app.
    @MainActor
    final class DietDayPhotoReviewUITests: OrotFailFastTestCase {
        func testPartialReviewRetainsFoodAndReclassifiesOnlyUncheckedPhoto() throws {
            let app = XCUIApplication()
            let session = try XCTUnwrap(ProcessInfo.processInfo.environment["OROT_IOS_TEST_INVOCATION"])
            XCTAssertNotNil(UUID(uuidString: session))
            app.launchArguments = [
                "-OROT_TEST_PROFILE", "core", "-OROT_E2E_PROBE", "medical-document-import",
                "-OROT_TEST_ASSISTANT_APPEARANCE", "synthetic", "-OROT_TEST_DAY_PHOTO", "synthetic",
                "-OROT_TEST_DAY_PHOTO_SESSION", session,
                "-AppleLanguages", "(en)", "-AppleLocale", "en_US",
                "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXL",
            ]
            app.launch()
            defer { UITestConditions.terminateStandaloneApp(app) }
            XCTAssertTrue(FixtureSetupUITestConditions.appears(node(app, "rag-conversation-screen"), in: app))
            try approveDietModel(app)
            try NavigationUITestConditions.openTab(app, "diet", markers: ["diet-screen"])
            let classify = node(app, "diet-day-classification-button")
            XCTAssertTrue(classify.waitForAppearance())
            classify.tap()
            // A fresh fixture may encounter iOS's real Photos permission.
            let permission = app.alerts.buttons["Allow Full Access"]
            if permission.exists {
                permission.tap()
            }

            let noticeText = "사진 1장은 확인하지 못했어요. 사진 분류를 다시 하면 남은 사진을 확인해요."
            try openReview(app)
            let notice = app.staticTexts[noticeText]
            XCTAssertTrue(notice.waitForAppearance(), app.debugDescription)
            XCTAssertTrue(notice.frame.intersects(app.frame))
            XCTAssertEqual(notice.label, noticeText)
            try assertPhotoCount(3, in: app)
            let keys = ["diet-review-title", "diet-notice", "diet-review-photo-pager-0", "diet-review-save"]
            let snapshot = try app.snapshot()
            let observed = AccessibilityReadingOrder.elements(in: snapshot, matching: keys).map(\.identifier)
            XCTAssertTrue(AccessibilityReadingOrder.miscounted(keys, in: observed).isEmpty, "\(observed)")
            XCTAssertEqual(observed, keys)
            capture(app, name: "partial-classification-large-text")
            try saveReview(app)

            // The real registered-ID/hash prefilter must remove the original three
            // on the second run. The transport permits only the same singleton.
            classify.tap()
            try openReview(app)
            XCTAssertFalse(app.staticTexts[noticeText].exists)
            XCTAssertTrue(app.staticTexts["이미 등록한 사진 3장은 뺐어요."].waitForAppearance())
            try assertPhotoCount(1, in: app)
            capture(app, name: "complete-reclassification-large-text")
            try saveReview(app)

            classify.tap()
            let settled = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
                MainActor.assumeIsolated {
                    classify.exists && classify.label == "오늘 사진은 모두 등록했어요."
                }
            }, object: nil)
            XCTAssertEqual(UITestConditions.wait(for: [settled], on: [classify]), .completed, app.debugDescription)
            XCTAssertFalse(node(app, "diet-review-screen").exists)
            XCTAssertTrue(node(app, "diet-meal-grid-cell").waitForAppearance(), "Saved meals must still be present.")
            capture(app, name: "all-four-photos-registered")
        }

        private func approveDietModel(_ app: XCUIApplication) throws {
            try NavigationUITestConditions.openTab(app, "settings", markers: ["settings-title"])
            node(app, "settings-open-provider").tap()
            let screen = "settings-provider-screen"
            NavigationUITestConditions.route(app, markers: [screen])
            let provider = node(app, "diet-feature-model-provider")
            _ = try XCTUnwrap(FormUITestConditions.reveal(provider, in: app, scrollID: screen))
            provider.tap()
            try choose(app, labels: ["ChatGPT"])
            let refresh = node(app, "settings-provider-load-models")
            _ = try XCTUnwrap(FormUITestConditions.reveal(refresh, in: app, scrollID: screen))
            refresh.tap()
            let model = node(app, "diet-feature-model-model")
            _ = try XCTUnwrap(FormUITestConditions.reveal(model, in: app, scrollID: screen))
            model.tap()
            try choose(app, labels: ["Synthetic Photo", "GPT-6.2 Sol"])
            let confirm = node(app, "provider-selection-confirm")
            XCTAssertTrue(confirm.waitForAppearance())
            confirm.tap()
            XCTAssertTrue(ExternalConsentUITestConditions.approve(app))
            let settled = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
                MainActor.assumeIsolated {
                    !self.node(app, "inference-disclosure-allow").exists && !confirm.exists
                }
            }, object: nil)
            XCTAssertEqual(UITestConditions.wait(for: [settled], on: [confirm]), .completed, app.debugDescription)
        }

        private func choose(_ app: XCUIApplication, labels: [String]) throws {
            let matching = NSPredicate(format: "label IN %@", labels)
            let menuItem = app.menuItems.matching(matching).firstMatch
            let button = app.buttons.matching(matching).firstMatch
            let ready = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
                MainActor.assumeIsolated {
                    [menuItem, button].contains { $0.exists && $0.isHittable && $0.isEnabled }
                }
            }, object: nil)
            XCTAssertEqual(UITestConditions.wait(for: [ready], on: [menuItem, button]), .completed, app.debugDescription)
            let option = try XCTUnwrap([menuItem, button].first { $0.exists && $0.isHittable && $0.isEnabled })
            option.tap()
        }

        private func openReview(_ app: XCUIApplication) throws {
            NavigationUITestConditions.route(app, markers: ["diet-review-screen"])
            XCTAssertTrue(node(app, "diet-review-title").waitForAppearance())
        }

        /// Grouping by capture time can vary at a meal boundary. Sum actual
        /// native accessible photo labels instead of assuming one meal card.
        private func assertPhotoCount(_ count: Int, in app: XCUIApplication) throws {
            let pagers = app.descendants(matching: .any).matching(NSPredicate(
                format: "identifier BEGINSWITH %@", "diet-review-photo-pager-",
            )).allElementsBoundByIndex
            XCTAssertFalse(pagers.isEmpty, app.debugDescription)
            let counts = try pagers.map { pager -> Int in
                let piece = try XCTUnwrap(pager.label.split(separator: ",").last)
                XCTAssertTrue(piece.contains("식사 사진"), pager.debugDescription)
                return try XCTUnwrap(Int(piece.split(separator: "/").last ?? ""))
            }
            XCTAssertEqual(counts.reduce(0, +), count)
        }

        private func saveReview(_ app: XCUIApplication) throws {
            let save = node(app, "diet-review-save")
            _ = try XCTUnwrap(FormUITestConditions.reveal(save, in: app, scrollID: "navigation-route-scroll"))
            XCTAssertTrue(save.isEnabled)
            save.tap()
            let confirmation = app.alerts.buttons["확인"]
            XCTAssertTrue(confirmation.waitForAppearance(), app.debugDescription)
            confirmation.tap()
            NavigationUITestConditions.route(app, markers: ["diet-screen"])
        }

        private func capture(_ app: XCUIApplication, name: String) {
            let image = XCTAttachment(screenshot: app.screenshot())
            image.name = name
            image.lifetime = .keepAlways
            add(image)
            let hierarchy = XCTAttachment(string: app.debugDescription)
            hierarchy.name = name + "-accessibility"
            hierarchy.lifetime = .keepAlways
            add(hierarchy)
        }

        private func node(_ app: XCUIApplication, _ id: String) -> XCUIElement {
            UITestConditions.element(app, id)
        }
    }
#endif
