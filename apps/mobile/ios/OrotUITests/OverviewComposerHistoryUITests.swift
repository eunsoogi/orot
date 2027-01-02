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

            XCTAssertTrue(heading.waitForExistence(timeout: 15), "Stock App must start on Overview without a tab tap")
            XCTAssertTrue(overviewBody.exists, "Overview must retain its normal content beside the composer")
            XCTAssertTrue(composer.waitForExistence(timeout: 10) && composer.isHittable)
            NavigationUITestConditions.assertRetiredConversationTabAbsent(app)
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
            NavigationUITestConditions.assertRetiredConversationTabAbsent(app)

            let command = UITestConditions.element(app, "conversation-composer-history")
            XCTAssertTrue(command.waitForExistence(timeout: 8) && command.isHittable)
            command.tap()
            let history = UITestConditions.element(app, "conversation-read-only-transcript")
            XCTAssertTrue(history.waitForExistence(timeout: 10), "History must open the transcript directly")
            XCTAssertTrue(UITestConditions.element(app, "rag-conversation-history").exists)
            XCTAssertFalse(UITestConditions.element(app, "conversation-history-list").exists)
            XCTAssertFalse(composer.isHittable, "The underlying Overview composer cannot accept input on History")
            XCTAssertFalse(UITestConditions.element(app, "rag-conversation-send").isHittable)
            XCTAssertTrue(NavigationUITestConditions.compactBackGestureRegion(app) != nil || app.buttons["navigation-back"].waitForExistence(timeout: 8))
            try NavigationUITestConditions.tapNavigation(app, "navigation-back")
            XCTAssertTrue(heading.waitForExistence(timeout: 10))
            XCTAssertFalse(history.exists)
            verifyDraft()
        }

        @MainActor
        func testOverviewReadOnlyHistoryKeepsAnEmptyViewportStable() throws {
            try checkSmallHistory("empty")
        }

        @MainActor
        func testOverviewReadOnlyHistoryKeepsAShortReplyVisible() throws {
            try checkSmallHistory("short")
        }

        @MainActor
        func testOverviewHistoryCancelsPendingProtectedReportReadOnBack() throws {
            try withHydrationHistory("long") { app in
                _ = try openHydrationHistory(app)
                let release = app.buttons["history-fixture-release-report"]
                XCTAssertTrue(release.waitForExistence(timeout: 10) && release.isHittable)
                XCTAssertFalse(hydrationReport(app).exists)

                try NavigationUITestConditions.tapNavigation(app, "navigation-back")
                let cancelled = UITestConditions.element(app, "history-fixture-read-cancelled")
                XCTAssertTrue(cancelled.waitForExistence(timeout: 8), "Back must cancel the actual protected reader's signal")
                XCTAssertTrue(UITestConditions.element(app, "overview-title").exists)
                XCTAssertFalse(hydrationReport(app).exists)

                _ = try openHydrationHistory(app)
                XCTAssertTrue(release.waitForExistence(timeout: 10) && release.isHittable)
                XCTAssertFalse(hydrationReport(app).exists)
                release.tap()
                XCTAssertTrue(hydrationReport(app).waitForExistence(timeout: 10), "Only the fresh reader may publish the protected report")
            }
        }

        @MainActor
        func testOverviewHistoryKeepsUserScrollThroughHydrationAndReopen() throws {
            try withHydrationHistory("long") { app in
                let scroll = try openHydrationHistory(app)
                let release = app.buttons["history-fixture-release-report"]
                XCTAssertTrue(release.waitForExistence(timeout: 10) && release.isHittable)
                let tail = hydrationReply(app, "Synthetic history retained last reply")
                XCTAssertTrue(tail.exists && scroll.frame.contains(tail.frame))
                let viewport = scroll.frame
                let initialY = tail.frame.minY

                // A real, slow drag ends before the pending protected report can paint.
                scroll.coordinate(withNormalizedOffset: CGVector(dx: 0.7, dy: 0.28))
                    .press(forDuration: 0.05, thenDragTo: scroll.coordinate(withNormalizedOffset: CGVector(dx: 0.7, dy: 0.67)), withVelocity: .slow, thenHoldForDuration: 0.4)
                XCTAssertGreaterThan(tail.frame.minY, initialY + 2, "The drag must move the native viewport away from Latest")
                let latest = app.buttons["conversation-jump-latest"]
                XCTAssertTrue(latest.waitForExistence(timeout: 8))
                let anchor = try XCTUnwrap((1 ... 8).reversed().map {
                    hydrationReply(app, "Synthetic history archived reply \($0) for viewport placement.")
                }.first { $0.exists && viewport.contains($0.frame) }, "Measure a fully visible saved reply before releasing hydration")
                let anchorLabel = anchor.label
                let relativeY = anchor.frame.minY - viewport.minY

                release.tap()
                let report = hydrationReport(app)
                XCTAssertTrue(report.waitForExistence(timeout: 10))
                XCTAssertGreaterThan(report.frame.height, 44, "The protected report must occupy native layout space")
                XCTAssertEqual(scroll.frame, viewport)
                XCTAssertEqual(anchor.frame.minY - scroll.frame.minY, relativeY, accuracy: 2)

                try NavigationUITestConditions.tapNavigation(app, "navigation-back")
                XCTAssertFalse(UITestConditions.element(app, "conversation-read-only-transcript").exists)
                let reopened = try openHydrationHistory(app)
                let restored = hydrationReply(app, anchorLabel)
                let positioned = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
                    MainActor.assumeIsolated {
                        restored.exists && reopened.frame.contains(restored.frame) &&
                            abs(restored.frame.minY - reopened.frame.minY - relativeY) <= 2
                    }
                }, object: nil)
                XCTAssertEqual(UITestConditions.wait(for: [positioned], on: [restored, reopened]), .completed, "Restore measured reading position without another gesture")
                XCTAssertTrue(latest.waitForExistence(timeout: 8) && latest.isHittable)
                XCTAssertTrue(report.waitForExistence(timeout: 10))
                let reportBottomBeforeJump = report.frame.maxY
                latest.tap()
                // The control hides as soon as the jump starts, even if native scrolling never moves.
                let followed = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
                    MainActor.assumeIsolated {
                        guard !latest.exists, report.exists else { return false }
                        let bottom = report.frame.maxY
                        let viewport = reopened.frame
                        return bottom < reportBottomBeforeJump - 2 && bottom >= viewport.minY && bottom <= viewport.maxY
                    }
                }, object: nil)
                XCTAssertEqual(UITestConditions.wait(for: [followed], on: [latest, report, reopened]), .completed, "Jump to Latest must scroll the report's end into view")
            }
        }

        @MainActor
        private func checkSmallHistory(_ variant: String) throws {
            try withHydrationHistory(variant) { app in
                let scroll = try openHydrationHistory(app)
                let reply = hydrationReply(app, "Synthetic history retained last reply")
                let latest = app.buttons["conversation-jump-latest"]
                let viewport = scroll.frame
                if variant == "short" {
                    XCTAssertTrue(reply.waitForExistence(timeout: 10))
                    XCTAssertTrue(viewport.contains(reply.frame))
                } else {
                    XCTAssertFalse(reply.exists)
                }
                XCTAssertFalse(latest.exists)
                let replyFrame = variant == "short" ? reply.frame : nil
                // The OS can briefly rubber-band; inspect the settled geometry.
                scroll.swipeUp()
                XCTAssertEqual(scroll.frame, viewport)
                XCTAssertFalse(latest.exists)
                if let replyFrame {
                    XCTAssertEqual(reply.frame.minY, replyFrame.minY, accuracy: 2)
                } else {
                    XCTAssertFalse(UITestConditions.element(app, "rag-conversation-answer-body").exists)
                    XCTAssertFalse(UITestConditions.element(app, "conversation-history-restoring").exists)
                }
            }
        }

        @MainActor
        private func withHydrationHistory(_ variant: String, _ journey: (XCUIApplication) throws -> Void) throws {
            continueAfterFailure = false
            let orientation = XCUIDevice.shared.orientation
            XCUIDevice.shared.orientation = .portrait
            let app = XCUIApplication()
            defer {
                UITestConditions.terminateStandaloneApp(app)
                XCUIDevice.shared.orientation = orientation
            }
            app.launchArguments = [
                "-OROT_TEST_PROFILE", "core", "-OROT_E2E_PROBE", "medical-document-import",
                "-OROT_TEST_ASSISTANT_APPEARANCE", "synthetic",
                "-OROT_TEST_OVERVIEW_HISTORY_HYDRATION", variant,
                "-UIPreferredContentSizeCategoryName", UITestConditions.standardContentSize,
                "-AppleLanguages", "(ko)", "-AppleLocale", "ko_KR",
            ]
            app.launch()
            try journey(app)
        }

        @MainActor
        private func openHydrationHistory(_ app: XCUIApplication) throws -> XCUIElement {
            XCTAssertTrue(FixtureSetupUITestConditions.appears(UITestConditions.element(app, "overview-title"), in: app), app.debugDescription)
            let command = UITestConditions.element(app, "conversation-composer-history")
            XCTAssertTrue(command.waitForExistence(timeout: 8) && command.isHittable)
            command.tap()
            XCTAssertTrue(UITestConditions.element(app, "conversation-read-only-transcript").waitForExistence(timeout: 10))
            XCTAssertFalse(UITestConditions.element(app, "rag-conversation-input").isHittable)
            XCTAssertFalse(UITestConditions.element(app, "rag-conversation-send").isHittable)
            let viewport = UITestConditions.element(app, "rag-conversation-history")
            XCTAssertTrue(viewport.exists && viewport.frame.height > 300)
            return viewport
        }

        @MainActor
        private func hydrationReply(_ app: XCUIApplication, _ text: String) -> XCUIElement {
            app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", text)).firstMatch
        }

        @MainActor
        private func hydrationReport(_ app: XCUIApplication) -> XCUIElement {
            hydrationReply(app, "Synthetic late report line")
        }
    }
#endif
