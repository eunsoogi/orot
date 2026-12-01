import XCTest

#if targetEnvironment(simulator)
    @MainActor
    extension ConversationSentPhotoRetentionUITests {
        /// Verify the stock continuous session through Settings and its actual read-only History screen.
        func testStockTranscriptCommitsAndRestoresSentPhotosThenHonorsRevocation() throws {
            let app = XCUIApplication()
            launchStockPhotoApp(app)
            defer { UITestConditions.terminateStandaloneApp(app) }
            _ = try approveRetention(app)
            try submitPhotoGroup(app, caption: firstCaption, inOrder: [.red, .blue])

            let draft = node(app, "rag-conversation-input")
            let tray = node(app, "conversation-photo-tray")
            let stop = node(app, "rag-conversation-cancel")
            let failure = node(app, "rag-conversation-error")
            // Keep the composer visible until it settles so switching routes cannot
            // cancel an unacknowledged send. Idle state is only a navigation prerequisite.
            let settled = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
                failure.exists || (!stop.exists && !tray.exists && draft.exists && draft.value as? String != self.firstCaption)
            }, object: nil)
            XCTAssertEqual(UITestConditions.wait(for: [settled]), .completed, app.debugDescription)
            if failure.exists {
                let message = UITestConditions.text(failure)
                XCTFail("Stock composer reported a photo send failure: \(message)")
                return
            }
            try openCommittedStockTranscript(app)

            app.terminate()
            app.launch()
            try openCommittedStockTranscript(app)
            try verifyStockPhotos(app, colors: [.red, .blue])
            try NavigationUITestConditions.tapNavigation(app, "navigation-back")

            let retention = try openPhotoPrivacy(app)
            assertSwitch(retention, value: "1")
            retention.tap()
            assertRetentionRevoked(app, toggle: retention)
            app.terminate()
            app.launch()
            try openCommittedStockTranscript(app)
            try verifyStockPhotos(app, colors: [])
            try NavigationUITestConditions.tapNavigation(app, "navigation-back")

            // A fresh grant permits future retention. It must not make photos
            // from the revoked enrollment available to this same transcript again.
            let renewed = try openPhotoPrivacy(app)
            assertSwitch(renewed, value: "0")
            confirmPhotoRetention(app, toggle: renewed)
            app.terminate()
            app.launch()
            try openCommittedStockTranscript(app)
            try verifyStockPhotos(app, colors: [])
        }

        func launchStockPhotoApp(_ app: XCUIApplication) {
            app.launchArguments = [
                "-OROT_TEST_PROFILE", "core", "-OROT_E2E_PROBE", "medical-document-import",
                "-OROT_TEST_ASSISTANT_APPEARANCE", "synthetic", "-OROT_TEST_SENT_PHOTO", "synthetic",
                "-AppleLanguages", "(en)", "-AppleLocale", "en_US",
            ]
            app.launch()
        }

        func approveRetention(_ app: XCUIApplication) throws -> XCUIElement {
            try openModelSettings(app)
            tap(app, "settings-provider-load-models")
            let option = app.descendants(matching: .any).matching(NSPredicate(
                format: "identifier BEGINSWITH %@ AND (label CONTAINS %@ OR label CONTAINS %@)",
                "provider-option-", "Synthetic Photo", "GPT-6.2 Sol",
            )).firstMatch
            XCTAssertTrue(option.waitForAppearance(), app.debugDescription)
            UITestConditions.scrollTo(option, in: node(app, "settings-provider-screen"))
            option.tap()
            tap(app, "provider-selection-confirm")
            tap(app, "inference-disclosure-allow", scroll: "inference-disclosure-content")
            // The provider route closes only after the approved model selection settles.
            let settled = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
                !app.buttons["inference-disclosure-allow"].exists && !app.buttons["provider-selection-confirm"].exists
            }, object: nil)
            XCTAssertEqual(UITestConditions.wait(for: [settled]), .completed, app.debugDescription)

            // Transmission approval must leave original retention off. Only the separate
            // Settings control and explicit disclosure may change its durable state.
            let retention = try openPhotoPrivacy(app)
            assertSwitch(retention, value: "0")
            retention.tap()
            let review = app.alerts["보낸 사진을 이 기기에 보관할까요?"]
            XCTAssertTrue(review.waitForAppearance(), app.debugDescription)
            review.buttons["취소"].tap()
            assertSwitch(retention, value: "0")
            confirmPhotoRetention(app, toggle: retention)
            try NavigationUITestConditions.tapNavigation(app, "navigation-back")
            try openOverview(app)
            return retention
        }

        private func confirmPhotoRetention(_ app: XCUIApplication, toggle: XCUIElement) {
            toggle.tap()
            let review = app.alerts["보낸 사진을 이 기기에 보관할까요?"]
            XCTAssertTrue(review.waitForAppearance(), app.debugDescription)
            let allow = review.buttons["보관에 동의"]
            XCTAssertTrue(allow.isHittable)
            allow.tap()
            assertSwitch(toggle, value: "1")
        }

        private func assertRetentionRevoked(_ app: XCUIApplication, toggle: XCUIElement) {
            // The native bridge can retire the switch's owner after revocation.
            // Settings then shows its explicit completion copy instead of a switch.
            let confirmation = app.descendants(matching: .any).matching(NSPredicate(
                format: "label == %@ OR value == %@",
                "사진 보관 동의를 철회했어요.", "사진 보관 동의를 철회했어요.",
            )).firstMatch
            let revoked = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
                (toggle.exists && toggle.value as? String == "0") || confirmation.exists
            }, object: nil)
            XCTAssertEqual(UITestConditions.wait(for: [revoked]), .completed, app.debugDescription)
        }

        private func openCommittedStockTranscript(_ app: XCUIApplication) throws {
            tap(app, "conversation-composer-history")
            NavigationUITestConditions.route(app, markers: ["conversation-read-only-transcript"])
            XCTAssertFalse(node(app, "conversation-history-list").exists)
            let messages = stockTranscriptMessages(app)
            let captions = {
                SentPhotoObservation.exactRows(in: messages, bodyID: "conversation-user-message", text: self.firstCaption)
            }
            let receipts = {
                SentPhotoObservation.exactRows(in: messages, bodyID: "rag-conversation-answer-body", text: "Synthetic photo receipt")
            }
            // A pending user row is insufficient. The assistant receipt requires the
            // inert transport to accept the caption and both JPEGs in the exact order.
            let committed = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
                !captions().isEmpty && !receipts().isEmpty
            }, object: nil)
            XCTAssertEqual(UITestConditions.wait(for: [committed]), .completed, app.debugDescription)
            XCTAssertEqual(captions().count, 1)
            XCTAssertEqual(receipts().count, 1)
        }

        private func stockTranscriptMessages(_ app: XCUIApplication) -> XCUIElement {
            node(app, "conversation-read-only-transcript").descendants(matching: .any)
                .matching(identifier: "conversation-message-container").firstMatch
        }

        private func verifyStockPhotos(_ app: XCUIApplication, colors: [Color]) throws {
            try SentPhotoObservation.verifyRestoredPhotos(
                in: app, messages: stockTranscriptMessages(app), caption: firstCaption, colors: colors,
            ) {
                UITestConditions.scrollTo($0, in: node(app, "rag-conversation-history"))
            }
        }
    }
#endif
