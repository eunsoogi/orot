import CoreFoundation
import os
import XCTest

#if targetEnvironment(simulator)
    extension ConversationSentPhotoRestoreUITests {
        /// Run on a disposable Core Simulator seeded with the generated red and blue assets.
        /// Keep the same app process, route owner, and authenticated synthetic transport throughout.
        func testPendingPhotoStaysInHistoryAcrossTabsAndForeground() throws {
            let app = XCUIApplication()
            let session = UUID()
            launchStockPhotoApp(app, pendingSession: session)
            defer { UITestConditions.terminateStandaloneApp(app) }
            try approveSend(app, tapSetup: tapLargeTextSetupButton)

            // React Native puts the route identifier on the AX wrapper around the native scroll view.
            let reading = node(app, "navigation-route-scroll").scrollViews.firstMatch
            let title = reading.staticTexts["overview-title"]
            _ = try XCTUnwrap(reading.exists && reading.isHittable && title.exists ? reading : nil,
                              "Expected Overview's hittable reading viewport and its title")
            let before = title.frame.minY - reading.frame.minY
            reading.swipeUp()
            try observePendingPhotoReceipt("held-1", session: session) {
                try submitPhotoGroup(app, caption: "Synthetic pending red", inOrder: [.red], selectPhoto: tapPendingPickerPhoto) {
                    XCTAssertTrue(!title.exists || title.frame.minY - reading.frame.minY < before - 1,
                                  "Send must start from a scrolled dashboard after picking and typing.")
                }
            }
            try verifyPendingPhotoReturns(app, caption: "Synthetic pending red", colors: [.red])
            pendingPhotoCommand("inspect", result: "held-1", session: session)
            pendingPhotoCommand("release", result: "released-1", session: session)
            let committedRowID = try assertCompletedPhoto(app, caption: "Synthetic pending red")
            try returnToOverview(app, caption: "Synthetic pending red")
            pendingPhotoCommand("inspect", result: "released-1", session: session)

            let longCaption = "Synthetic pending pair." + String(repeating: " This caption wraps across multiple lines in the transcript.", count: 3)
            try observePendingPhotoReceipt("held-2", session: session) {
                try submitPhotoGroup(app, caption: longCaption, inOrder: [.red, .blue], selectPhoto: tapPendingPickerPhoto)
            }
            try verifyPendingPhotoReturns(app, caption: longCaption, colors: [.red, .blue])
            pendingPhotoCommand("inspect", result: "held-2", session: session)

            pendingPhotoCommand("protection-loss", result: "stopped-2", session: session)
            waitForPendingPhotoToClear(app, revokedCaption: longCaption, committedRowID: committedRowID, phase: "after protection loss")
            pendingPhotoCommand("release", result: "discarded-2", session: session)
            waitForPendingPhotoToClear(app, revokedCaption: longCaption, committedRowID: committedRowID, phase: "after late response")
            pendingPhotoCommand("inspect", result: "stopped-2", session: session)
            try returnToOverview(app, caption: longCaption)
        }

        /// At large text, the private-access notice can push the first row behind the picker controls.
        /// Read the actual grid again after scrolling so a reused cell cannot stand in for the requested color.
        private func tapPendingPickerPhoto(_ photo: XCUIElement, _ picker: XCUIApplication, _ color: Color) throws {
            let pickerFrame = picker.frame
            let photoFrame = photo.frame
            let readingArea = pickerFrame.insetBy(dx: 0, dy: photoFrame.height)
            if !readingArea.contains(CGPoint(x: photoFrame.midX, y: photoFrame.midY)) {
                picker.swipeUp()
            }
            let visible = picker.images.matching(identifier: "PXGGridLayout-Info").allElementsBoundByIndex.filter { candidate in
                let frame = candidate.frame
                return pickerFrame.contains(frame) && readingArea.contains(CGPoint(x: frame.midX, y: frame.midY)) &&
                    color.matchesCenter(of: candidate)
            }
            let match = try XCTUnwrap(visible.count == 1 ? visible.first : nil,
                                      "Expected one fully visible synthetic \(color) photo clear of picker controls")
            match.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        }

        /// Large text places the setup actions several pages below the fold. Use the existing
        /// longer in-viewport gesture and stop setup if the actual action cannot be reached.
        private func tapLargeTextSetupButton(_ app: XCUIApplication, _ identifier: String, _ scrollID: String) throws {
            let button = app.buttons[identifier]
            let page = node(app, scrollID)
            let scroll = page.scrollViews.firstMatch
            _ = try XCTUnwrap(scroll.exists ? scroll : nil, "Expected the native scroll viewport for \(scrollID)")
            // The native child supplies geometry. Its tagged wrapper and the button identify their shared AX window.
            let visible = FormUITestConditions.reveal(button, in: app, scroll: scroll, maximumScrollFraction: 0.7, windowResolver: {
                FormWindowOwnership.resolve(app, scroll: page, target: button)
            })
            _ = try XCTUnwrap(visible, "Expected \(identifier) inside the visible setup viewport")
            _ = try XCTUnwrap(button.exists && button.isHittable && button.isEnabled ? button : nil,
                              "Expected a hittable, enabled \(identifier)")
            button.tap()
        }

        private func openPendingHistory(_ app: XCUIApplication) throws {
            let history = app.buttons["conversation-composer-history"]
            let ready = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
                history.exists && history.isEnabled && history.isHittable
            }, object: nil)
            XCTAssertEqual(UITestConditions.wait(for: [ready], on: [history]), .completed, "History must be reachable during Send.")
            history.tap()
            NavigationUITestConditions.route(app, markers: ["conversation-read-only-transcript"])
        }

        private func returnToOverview(_ app: XCUIApplication, caption: String) throws {
            try NavigationUITestConditions.tapNavigation(app, "navigation-back")
            XCTAssertTrue(node(app, "overview-title").waitForAppearance())
            assertNoOutgoingPhoto(app, caption: caption)
        }

        private func assertNoOutgoingPhoto(_ app: XCUIApplication, caption: String) {
            XCTAssertFalse(node(app, "conversation-read-only-transcript").exists)
            XCTAssertFalse(app.buttons["conversation-sent-photo-open"].exists)
            XCTAssertFalse(captionElement(app, caption).exists)
            XCTAssertFalse(sendingReceipts(app).firstMatch.exists)
        }

        private func verifyPendingPhotoReturns(_ app: XCUIApplication, caption: String, colors: [Color]) throws {
            let draft = node(app, "rag-conversation-input")
            let cleared = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
                guard draft.exists, let value = draft.value as? String else { return false }
                return value.isEmpty || value == draft.placeholderValue
            }, object: nil)
            XCTAssertEqual(UITestConditions.wait(for: [cleared], on: [draft]), .completed, "The accepted caption should leave the composer.")
            assertNoOutgoingPhoto(app, caption: caption)
            try openPendingHistory(app)
            try assertPendingPhoto(app, caption: caption, colors: colors)

            try returnToOverview(app, caption: caption)
            try NavigationUITestConditions.openTab(app, "records", markers: ["records-title"])
            assertNoOutgoingPhoto(app, caption: caption)
            try openOverview(app)
            assertNoOutgoingPhoto(app, caption: caption)
            try openPendingHistory(app)
            try assertPendingPhoto(app, caption: caption, colors: colors)

            XCUIDevice.shared.press(.home)
            let suspended = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in app.state == .runningBackground || app.state == .runningBackgroundSuspended || app.state == .notRunning }, object: nil)
            XCTAssertEqual(UITestConditions.wait(for: [suspended], on: [app]), .completed)
            XCTAssertNotEqual(app.state, .notRunning, "This journey must keep the original process.")
            app.activate()
            try assertPendingPhoto(app, caption: caption, colors: colors)
        }

        private func sendingReceipts(_ owner: XCUIElement) -> XCUIElementQuery {
            owner.staticTexts.matching(identifier: "conversation-message-receipt").matching(
                NSPredicate(format: "label CONTAINS %@ OR label CONTAINS %@", "전송 중", "Sending"),
            )
        }

        private func captionQuery(_ owner: XCUIElement, _ caption: String) -> XCUIElementQuery {
            owner.descendants(matching: .any).matching(identifier: "conversation-user-message").matching(
                NSPredicate(format: "label == %@ OR value == %@", caption, caption),
            )
        }

        private func captionElement(_ owner: XCUIElement, _ caption: String) -> XCUIElement {
            captionQuery(owner, caption).firstMatch
        }

        private func assertPendingPhoto(_ app: XCUIApplication, caption: String, colors: [Color]) throws {
            let transcript = node(app, "conversation-read-only-transcript")
            let scroll = node(app, "rag-conversation-history")
            let receipts = sendingReceipts(scroll)
            XCTAssertTrue(receipts.firstMatch.waitForAppearance())
            XCTAssertEqual(receipts.count, 1)
            // The new row owns its receipt and previews. An earlier completed row cannot satisfy this check.
            let rows = scroll.descendants(matching: .any).matching(
                NSPredicate(format: "identifier BEGINSWITH %@", "conversation-reading-row-"),
            ).containing(.staticText, identifier: "conversation-message-receipt").allElementsBoundByIndex
            let outgoing = rows.filter { self.sendingReceipts($0).count == 1 }
            let row = try XCTUnwrap(outgoing.count == 1 ? outgoing.first : nil, "Expected one Sending row inside History's scroll.")
            let thumbnails = row.buttons.matching(identifier: "conversation-sent-photo-open")
            XCTAssertEqual(thumbnails.count, colors.count)
            for (index, color) in colors.enumerated() {
                let thumbnail = thumbnails.element(boundBy: index)
                UITestConditions.scrollTo(thumbnail, in: scroll)
                XCTAssertTrue(thumbnail.exists && thumbnail.isHittable && transcript.frame.intersects(thumbnail.frame))
                XCTAssertTrue(color.matchesCenter(of: thumbnail), "Expected the generated photo in submission order.")
            }
            let body = captionElement(row, caption)
            UITestConditions.scrollTo(body, in: scroll)
            XCTAssertEqual(SentPhotoObservation.exactVisibleMessageFrames(
                in: app, transcript: transcript, bodyID: "conversation-user-message", text: caption, ownerScope: scroll,
            ).count, 1)
            let receipt = receipts.firstMatch
            UITestConditions.scrollTo(receipt, in: scroll)
            XCTAssertTrue(receipt.exists && transcript.frame.intersects(receipt.frame))
        }

        private func assertCompletedPhoto(_ app: XCUIApplication, caption: String) throws -> String {
            let transcript = node(app, "conversation-read-only-transcript")
            let scroll = node(app, "rag-conversation-history")
            let photo = scroll.buttons["conversation-sent-photo-open"]
            let settled = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
                !self.sendingReceipts(scroll).firstMatch.exists &&
                    self.captionQuery(scroll, caption).count == 1 &&
                    scroll.staticTexts["Synthetic photo receipt"].exists &&
                    photo.exists
            }, object: nil)
            XCTAssertEqual(UITestConditions.wait(for: [settled], on: [sendingReceipts(scroll).firstMatch, captionQuery(scroll, caption).firstMatch, scroll.staticTexts["Synthetic photo receipt"], photo]), .completed)
            XCTAssertEqual(scroll.buttons.matching(identifier: "conversation-sent-photo-open").count, 1)
            UITestConditions.scrollTo(photo, in: scroll)
            XCTAssertTrue(photo.isHittable && transcript.frame.intersects(photo.frame))
            XCTAssertTrue(Color.red.matchesCenter(of: photo))
            let rows = scroll.descendants(matching: .any).matching(
                NSPredicate(format: "identifier BEGINSWITH %@", "conversation-reading-row-"),
            ).allElementsBoundByIndex.filter {
                self.captionQuery($0, caption).count == 1 &&
                    $0.buttons.matching(identifier: "conversation-sent-photo-open").count == 1
            }
            return try XCTUnwrap(rows.count == 1 ? rows.first?.identifier : nil,
                                 "The committed caption and its red photo must belong to one identifiable History row.")
        }

        private func waitForPendingPhotoToClear(_ app: XCUIApplication, revokedCaption: String, committedRowID: String, phase: String) {
            let scroll = node(app, "rag-conversation-history")
            let gone = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
                scroll.exists && !self.captionElement(scroll, revokedCaption).exists &&
                    !self.sendingReceipts(scroll).firstMatch.exists &&
                    scroll.buttons.matching(identifier: "conversation-sent-photo-open").count <= 1
            }, object: nil)
            XCTAssertEqual(UITestConditions.wait(for: [gone], on: [scroll, captionElement(scroll, revokedCaption), sendingReceipts(scroll).firstMatch, scroll.buttons.matching(identifier: "conversation-sent-photo-open").firstMatch]), .completed,
                           "Expected only the earlier committed photo to be eligible for display \(phase).")
            let photos = scroll.buttons.matching(identifier: "conversation-sent-photo-open")
            guard photos.count == 1 else { return }
            // An old completed photo may still paint. A lone thumbnail from a different row
            // must never stand in for it, even if the revoked caption and receipt are gone.
            let committedRow = scroll.descendants(matching: .any)[committedRowID]
            let committedPhotos = committedRow.buttons.matching(identifier: "conversation-sent-photo-open")
            XCTAssertEqual(committedPhotos.count, 1, "A remaining thumbnail must belong to the same committed row \(phase).")
            guard committedPhotos.count == 1 else { return }
            let photo = committedPhotos.firstMatch
            UITestConditions.scrollTo(photo, in: scroll, searchTowardTop: true)
            XCTAssertTrue(Color.red.matchesCenter(of: photo), "A remaining photo must contain the committed red pixels \(phase).")
        }

        private func pendingPhotoCommand(_ command: String, result: String, session: UUID) {
            observePendingPhotoReceipt(result, session: session) {
                let name = CFNotificationName("com.orot.tests.pending-sent-photo.\(session.uuidString).\(command)" as CFString)
                CFNotificationCenterPostNotification(CFNotificationCenterGetDarwinNotifyCenter(), name, nil, nil, true)
            }
        }

        private func observePendingPhotoReceipt(_ result: String, session: UUID, action: () throws -> Void) rethrows {
            let receipt = OSAllocatedUnfairLock(initialState: false)
            let observed = XCTDarwinNotificationExpectation(notificationName: "com.orot.tests.pending-sent-photo.\(session.uuidString).\(result)")
            observed.handler = { receipt.withLock { $0 = true }; return true }
            try action()
            let arrived = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in receipt.withLock { $0 } }, object: nil)
            withExtendedLifetime(observed) {
                XCTAssertEqual(UITestConditions.wait(for: [arrived], on: [XCUIApplication()]), .completed, "Fixture did not report \(result)")
            }
        }
    }
#endif
