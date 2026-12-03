import CoreFoundation
import XCTest

#if targetEnvironment(simulator)
    extension ConversationSentPhotoRestoreUITests {
        /// Run on a disposable Core Simulator seeded with the generated red and blue assets.
        /// Keep the same app process, route owner, and authenticated synthetic transport throughout.
        func testPendingPhotoAppearsAboveComposerAndSurvivesTabAndForeground() throws {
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
            assertPendingPhoto(app, caption: "Synthetic pending red", colors: [.red], phase: "after Send")
            try verifyPendingPhotoReturns(app, caption: "Synthetic pending red", colors: [.red])
            pendingPhotoCommand("inspect", result: "held-1", session: session)
            pendingPhotoCommand("release", result: "released-1", session: session)
            waitForPendingPhotoToClear(app)
            pendingPhotoCommand("inspect", result: "released-1", session: session)

            let longCaption = "Synthetic pending pair." + String(repeating: " Keep the Sending receipt visible while this caption wraps.", count: 3)
            try observePendingPhotoReceipt("held-2", session: session) {
                try submitPhotoGroup(app, caption: longCaption, inOrder: [.red, .blue], selectPhoto: tapPendingPickerPhoto)
            }
            assertPendingPhoto(app, caption: longCaption, colors: [.red, .blue], phase: "after Send")
            try verifyPendingPhotoReturns(app, caption: longCaption, colors: [.red, .blue])
            pendingPhotoCommand("inspect", result: "held-2", session: session)

            pendingPhotoCommand("protection-loss", result: "stopped-2", session: session)
            waitForPendingPhotoToClear(app, revokedCaption: longCaption, phase: "after protection loss")
            pendingPhotoCommand("release", result: "discarded-2", session: session)
            waitForPendingPhotoToClear(app, revokedCaption: longCaption, phase: "after late response")
            pendingPhotoCommand("inspect", result: "stopped-2", session: session)
            XCTAssertFalse(app.staticTexts["Synthetic photo receipt"].exists)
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

        private func verifyPendingPhotoReturns(_ app: XCUIApplication, caption: String, colors: [Color]) throws {
            try NavigationUITestConditions.openTab(app, "records", markers: ["records-title"])
            XCTAssertFalse(app.buttons["conversation-sent-photo-open"].exists)
            try openOverview(app)
            assertPendingPhoto(app, caption: caption, colors: colors, phase: "after Records return")

            XCUIDevice.shared.press(.home)
            let suspended = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in app.state == .runningBackground || app.state == .runningBackgroundSuspended || app.state == .notRunning }, object: nil)
            XCTAssertEqual(UITestConditions.wait(for: [suspended]), .completed)
            XCTAssertNotEqual(app.state, .notRunning, "This journey must keep the original process.")
            app.activate()
            assertPendingPhoto(app, caption: caption, colors: colors, phase: "after foreground return")
        }

        private func assertPendingPhoto(_ app: XCUIApplication, caption: String, colors: [Color], phase: String) {
            let companion = node(app, "conversation-composer-companion")
            let composer = node(app, "rag-conversation-composer")
            let draft = node(app, "rag-conversation-input")
            let previews = companion.buttons.matching(identifier: "conversation-sent-photo-open")
            let receipt = companion.staticTexts.matching(identifier: "conversation-message-receipt")
            let window = app.windows.firstMatch
            let captionScrolls = window.scrollViews.containing(.any, identifier: "conversation-user-message")
            var recorded = Set<String>()
            /// Save the first sample at each boundary even if XCTest is interrupted inside the wait.
            func record(_ boundary: String, _ sample: @autoclosure () -> String) {
                guard recorded.insert(boundary).inserted else { return }
                XCTContext.runActivity(named: "Pending photo \(colors.count) \(phase): \(boundary)") { activity in
                    let attachment = XCTAttachment(string: sample())
                    attachment.lifetime = .keepAlways
                    activity.add(attachment)
                }
            }
            let visible = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
                guard draft.exists, let draftValue = draft.value as? String,
                      draftValue.isEmpty || draftValue == draft.placeholderValue,
                      composer.exists, companion.exists, window.exists
                else {
                    record("ownership not visible", "companion=\(companion.exists), composer=\(composer.exists)")
                    return false
                }
                let frames = SentPhotoObservation.exactVisibleMessageFrames(
                    in: app, transcript: window, bodyID: "conversation-user-message", text: caption,
                )
                // The painted caption can outlive its wrapper's AX identifier. Require its actual native scroll owner.
                let candidates = captionScrolls.allElementsBoundByIndex.map { scroll in
                    (frame: scroll.frame, captions: SentPhotoObservation.exactVisibleMessageFrames(
                        in: app, transcript: scroll, bodyID: "conversation-user-message", text: caption, ownerScope: scroll,
                    ))
                }
                let companionFrame = companion.frame
                guard frames.count == 1, let scrollFrame = pendingCaptionScrollFrame(
                    containing: frames[0], in: companionFrame, candidates: candidates,
                ) else {
                    record("caption scroll owner unresolved",
                           "exact caption frames=\(frames), companion=\(companionFrame), scroll candidates=\(candidates)")
                    return false
                }
                let keyboard = app.keyboards.firstMatch
                let bounds = window.frame
                let composerFrame = composer.frame
                let keyboardFrame = keyboard.exists ? keyboard.frame : nil
                let bottom = min(composerFrame.minY, keyboardFrame?.minY ?? bounds.maxY)
                let unobscured = CGRect(x: bounds.minX, y: bounds.minY, width: bounds.width,
                                        height: max(0, bottom - bounds.minY))
                let viewport = scrollFrame.intersection(unobscured)
                let captionFits = captionFrameIsVisible(frames[0], in: viewport, fully: colors.count == 1)
                record(captionFits ? "caption geometry accepted" : "caption geometry rejected",
                       "exact caption frames=\(frames), scroll=\(scrollFrame), viewport=\(viewport), window=\(bounds), composer=\(composerFrame), keyboard=\(String(describing: keyboardFrame))")
                guard captionFits else { return false }
                let thumbnails = previews.allElementsBoundByIndex.sorted { $0.frame.midX < $1.frame.midX }
                // The pinned photos and receipt must be fully visible above the independent caption scroll.
                let geometryMatches = thumbnails.count == colors.count && thumbnails.allSatisfy {
                    $0.isHittable && unobscured.contains($0.frame) && $0.frame.maxY <= viewport.minY
                } && receipt.count == 1 &&
                    (receipt.firstMatch.label.contains("전송 중") || receipt.firstMatch.label.contains("Sending")) &&
                    unobscured.contains(receipt.firstMatch.frame) && receipt.firstMatch.frame.maxY <= viewport.minY
                // A hittable placeholder cannot satisfy the synthetic red/blue image check.
                guard geometryMatches else {
                    record("pinned row geometry rejected",
                           "thumbnails=\(thumbnails.map(\.frame)), receipt count=\(receipt.count), receipt frame=\(receipt.firstMatch.exists ? receipt.firstMatch.frame : .null), viewport=\(viewport), unobscured=\(unobscured)")
                    return false
                }
                let painted = colors.indices.allSatisfy {
                    colors[$0].matchesCenter(of: thumbnails[$0])
                }
                record(painted ? "photo centers accepted" : "photo centers rejected",
                       "thumbnails=\(thumbnails.map(\.frame)), receipt=\(receipt.firstMatch.frame), viewport=\(viewport)")
                return painted
            }, object: nil)
            XCTAssertEqual(UITestConditions.wait(for: [visible]), .completed,
                           "Expected an empty editor and an outgoing caption, Sending receipt, and painted photos above it.")
        }

        private func waitForPendingPhotoToClear(
            _ app: XCUIApplication, revokedCaption: String? = nil, phase: String = "after completion",
        ) {
            // A completed send may keep its caption in history. A revoked send must clear it everywhere.
            let caption = revokedCaption.map {
                app.descendants(matching: .any).matching(NSPredicate(format: "label == %@ OR value == %@", $0, $0)).firstMatch
            }
            let gone = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
                !app.buttons["conversation-sent-photo-open"].exists &&
                    !self.node(app, "conversation-message-receipt").exists &&
                    !self.node(app, "rag-conversation-cancel").exists &&
                    !self.node(app, "overview-pending-photo-lane").exists &&
                    caption?.exists != true
            }, object: nil)
            XCTAssertEqual(UITestConditions.wait(for: [gone]), .completed,
                           "Expected the pending row and any revoked caption to clear \(phase).")
        }

        private func pendingPhotoCommand(_ command: String, result: String, session: UUID) {
            observePendingPhotoReceipt(result, session: session) {
                let name = CFNotificationName("com.orot.tests.pending-sent-photo.\(session.uuidString).\(command)" as CFString)
                CFNotificationCenterPostNotification(CFNotificationCenterGetDarwinNotifyCenter(), name, nil, nil, true)
            }
        }

        private func observePendingPhotoReceipt(_ result: String, session: UUID, action: () throws -> Void) rethrows {
            let receipt = PendingPhotoReceipt()
            let observed = XCTDarwinNotificationExpectation(notificationName: "com.orot.tests.pending-sent-photo.\(session.uuidString).\(result)")
            observed.handler = { receipt.receive(); return true }
            try action()
            let arrived = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in receipt.received }, object: nil)
            withExtendedLifetime(observed) {
                XCTAssertEqual(UITestConditions.wait(for: [arrived]), .completed, "Fixture did not report \(result)")
            }
        }
    }

    /// Geometry alone cannot give the scroll ownership of a caption exposed only in a sibling.
    private func pendingCaptionScrollFrame(containing caption: CGRect, in companion: CGRect, candidates: [(frame: CGRect, captions: [CGRect])]) -> CGRect? {
        let owned = candidates.filter { frame, captions in
            FormScrollGeometry.valid(frame) && companion.contains(frame) && frame.intersects(caption) &&
                captions.count == 1 && SentPhotoObservation.samePaintedFrame(captions[0], caption)
        }
        return owned.count == 1 ? owned[0].frame : nil
    }

    /// The short caption must fit. The deliberately long caption may extend below its scroll viewport.
    private func captionFrameIsVisible(_ caption: CGRect, in viewport: CGRect, fully: Bool) -> Bool {
        guard FormScrollGeometry.valid(caption), FormScrollGeometry.valid(viewport) else { return false }
        guard fully else { return !viewport.intersection(caption).isEmpty }
        // Match the one-point allowance used by the Overview reading-edge check.
        // Here the AX overhang is on the bottom only, so keep the other three edges exact.
        var textViewport = viewport
        textViewport.size.height += 1
        return textViewport.contains(caption)
    }

    private final class PendingPhotoReceipt: @unchecked Sendable {
        private let lock = NSLock()
        private var observed = false
        var received: Bool {
            lock.withLock { observed }
        }

        func receive() {
            lock.withLock { observed = true }
        }
    }
#endif
