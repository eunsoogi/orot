import XCTest

#if targetEnvironment(simulator)
    extension ConversationHistoryDuoUITests {
        /// Launch the real App with only the existing neutral appearance fixture; never submit the draft.
        @MainActor
        func testOverviewComposerKeepsDraftAcrossTabsAndOpensDedicatedHistory() throws {
            continueAfterFailure = false
            XCUIDevice.shared.orientation = .portrait
            let app = XCUIApplication()
            app.launchArguments = [
                "-OROT_TEST_PROFILE", "core",
                "-OROT_E2E_PROBE", "medical-document-import",
                "-OROT_TEST_ASSISTANT_APPEARANCE", "synthetic",
                "-AppleLanguages", "(ko)", "-AppleLocale", "ko_KR",
            ]
            app.launch()
            defer { UITestConditions.terminateStandaloneApp(app) }

            let heading = UITestConditions.element(app, "overview-title")
            let overviewBody = UITestConditions.element(app, "overview-overview-sections")
            let composer = UITestConditions.element(app, "rag-conversation-input")
            let removedTab = UITestConditions.element(app, "navigation-tab-conversation")
            XCTAssertTrue(heading.waitForExistence(timeout: 15), "Stock App must start on Overview without a tab tap")
            XCTAssertTrue(overviewBody.exists, "Overview must retain its normal content beside the composer")
            XCTAssertTrue(composer.waitForExistence(timeout: 10) && composer.isHittable)
            XCTAssertFalse(removedTab.exists, "Conversation is no longer a standalone root tab")
            let draft = "Synthetic overview draft"
            composer.tap()
            composer.typeText(draft)

            func verifyDraft() {
                let exactDraft = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
                    composer.exists && (composer.value as? String) == draft
                }, object: nil)
                XCTAssertEqual(XCTWaiter.wait(for: [exactDraft], timeout: 8), .completed)
            }
            func visitTab(_ tab: String, marker: XCUIElement) throws {
                let identifier = "navigation-tab-\(tab)"
                XCTAssertTrue(app.buttons[identifier].waitForExistence(timeout: 8), "Missing root tab: \(tab)")
                try NavigationUITestConditions.tapNavigation(app, identifier)
                XCTAssertTrue(marker.waitForExistence(timeout: 10), "Root tab did not show its own presentation: \(tab)")
            }

            verifyDraft()
            try visitTab("records", marker: UITestConditions.element(app, "records-title"))
            try visitTab("overview", marker: heading)
            verifyDraft()
            XCTAssertTrue(overviewBody.exists)
            XCTAssertFalse(removedTab.exists)

            let command = UITestConditions.element(app, "conversation-composer-history")
            XCTAssertTrue(command.waitForExistence(timeout: 8) && command.isHittable)
            command.tap()
            let history = UITestConditions.element(app, "conversation-read-only-transcript")
            XCTAssertTrue(history.waitForExistence(timeout: 10), "History must open the transcript directly")
            XCTAssertTrue(UITestConditions.element(app, "rag-conversation-history").exists)
            XCTAssertFalse(UITestConditions.element(app, "conversation-history-list").exists)
            XCTAssertFalse(composer.isHittable, "The underlying Overview composer cannot accept input on History")
            XCTAssertFalse(UITestConditions.element(app, "rag-conversation-send").isHittable)
            XCTAssertTrue(app.buttons["navigation-back"].waitForExistence(timeout: 8))
            try NavigationUITestConditions.tapNavigation(app, "navigation-back")
            XCTAssertTrue(heading.waitForExistence(timeout: 10))
            XCTAssertFalse(history.exists)
            verifyDraft()
        }
    }
#endif
