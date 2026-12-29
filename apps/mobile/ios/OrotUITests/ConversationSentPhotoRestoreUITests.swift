import UIKit
import XCTest

#if targetEnvironment(simulator)
    /// Requires a disposable test installation seeded with one generated photo.
    @MainActor
    final class ConversationSentPhotoRestoreUITests: OrotFailFastTestCase {
        typealias Color = SentPhotoObservation.SyntheticPhotoColor
        let firstCaption = "Synthetic red photo"

        func testSentPhotoRestoresInItsConversationRowAfterRelaunch() throws {
            let app = XCUIApplication()
            launchStockPhotoApp(app)
            defer { UITestConditions.terminateStandaloneApp(app) }
            try approveSend(app)
            try submitPhotoGroup(app, caption: firstCaption, inOrder: [.red])

            let draft = node(app, "rag-conversation-input")
            let tray = node(app, "conversation-photo-tray")
            let stop = node(app, "rag-conversation-cancel")
            let failure = node(app, "rag-conversation-error")
            // Wait for the send to settle before switching routes, which could cancel an unacknowledged send.
            let settled = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
                failure.exists || (!stop.exists && !tray.exists && draft.exists && draft.value as? String != self.firstCaption)
            }, object: nil)
            XCTAssertEqual(UITestConditions.wait(for: [settled], on: [failure, stop, tray, draft]), .completed, app.debugDescription)
            if failure.exists {
                let message = UITestConditions.text(failure)
                XCTFail("Stock composer reported a photo send failure: \(message)")
                return
            }
            try openCommittedStockTranscript(app)
            app.terminate()
            app.launch()
            try openCommittedStockTranscript(app)

            let transcript = node(app, "conversation-read-only-transcript")
            let photos = app.buttons.matching(identifier: "conversation-sent-photo-open")
            let restored = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in photos.count >= 1 }, object: nil)
            XCTAssertEqual(UITestConditions.wait(for: [restored], on: [photos.firstMatch]), .completed, app.debugDescription)
            XCTAssertEqual(photos.count, 1)
            let thumbnail = photos.firstMatch
            XCTAssertTrue(thumbnail.isHittable && transcript.frame.contains(thumbnail.frame))
            let captions = SentPhotoObservation.exactVisibleMessageFrames(
                in: app, transcript: transcript, bodyID: "conversation-user-message", text: firstCaption,
            )
            // The sole photo precedes its authored caption in the outgoing row.
            XCTAssertEqual(captions.count, 1)
            XCTAssertLessThanOrEqual(thumbnail.frame.maxY, try XCTUnwrap(captions.first).minY + 1)
            XCTAssertGreaterThan(thumbnail.frame.midX, transcript.frame.midX)
            thumbnail.tap()
            let image = node(app, "conversation-photo-viewer-image")
            let painted = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in Color.red.matchesCenter(of: image) }, object: nil)
            XCTAssertEqual(UITestConditions.wait(for: [painted], on: [image]), .completed, "The restored pixels must match the generated photo.")
            tap(app, "conversation-photo-viewer-close")
            XCTAssertFalse(image.exists)
            XCTAssertTrue(thumbnail.exists)
        }

        func launchStockPhotoApp(_ app: XCUIApplication, pendingSession: UUID? = nil) {
            app.launchArguments = [
                "-OROT_TEST_PROFILE", "core", "-OROT_E2E_PROBE", "medical-document-import",
                "-OROT_TEST_ASSISTANT_APPEARANCE", "synthetic", "-OROT_TEST_SENT_PHOTO", "synthetic",
                "-AppleLanguages", "(en)", "-AppleLocale", "en_US",
            ]
            if let pendingSession {
                app.launchArguments += ["-OROT_TEST_PENDING_PHOTO_SESSION", pendingSession.uuidString, "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXL"]
            }
            app.launch()
            XCTAssertTrue(FixtureSetupUITestConditions.appears(UITestConditions.element(app, "rag-conversation-screen"), in: app))
        }

        func approveSend(_ app: XCUIApplication, tapSetup: (@MainActor (XCUIApplication, String, String) throws -> Void)? = nil) throws {
            try openModelSettings(app)
            if let tapSetup {
                try tapSetup(app, "settings-provider-load-models", "settings-provider-screen")
            } else {
                tap(app, "settings-provider-load-models")
            }
            let option = app.descendants(matching: .any).matching(NSPredicate(
                format: "identifier BEGINSWITH %@ AND (label CONTAINS %@ OR label CONTAINS %@)",
                "provider-option-", "Synthetic Photo", "GPT-6.2 Sol",
            )).firstMatch
            XCTAssertTrue(option.waitForAppearance(), app.debugDescription)
            UITestConditions.scrollTo(option, in: node(app, "settings-provider-screen"))
            option.tap()
            tap(app, "provider-selection-confirm")
            XCTAssertTrue(node(app, "inference-disclosure-allow").waitForAppearance(), app.debugDescription)
            ExternalConsentUITestConditions.selectOverseasTransfer(app)
            if let tapSetup, ExternalConsentUITestConditions.scrolls(app) {
                try tapSetup(app, "inference-disclosure-allow", "inference-disclosure-content")
            } else {
                ExternalConsentUITestConditions.approve(app)
            }
            // The provider route closes only after the approved model selection settles.
            let settled = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
                !app.buttons["inference-disclosure-allow"].exists && !app.buttons["provider-selection-confirm"].exists
            }, object: nil)
            XCTAssertEqual(UITestConditions.wait(for: [settled], on: [app.buttons["inference-disclosure-allow"], app.buttons["provider-selection-confirm"]]), .completed, app.debugDescription)

            try openOverview(app)
        }

        func submitPhotoGroup(_ app: XCUIApplication, caption: String, inOrder colors: [Color], selectPhoto: @MainActor (XCUIElement, XCUIApplication, Color) throws -> Void = { photo, _, _ in photo.tap() }, beforeSend: () -> Void = {}) throws {
            let input = node(app, "rag-conversation-input")
            XCTAssertTrue(input.waitForAppearance() && input.isHittable, app.debugDescription)
            tapReadyPhotoButton(app.buttons["사진 첨부"], in: app)
            let picker = XCUIApplication(bundleIdentifier: "com.apple.mobileslideshow.photospicker")
            let grid = picker.images.matching(identifier: "PXGGridLayout-Info")
            XCTAssertTrue(grid.firstMatch.waitForAppearance())
            for color in colors {
                let matches = grid.allElementsBoundByIndex.filter { color.matchesCenter(of: $0) }
                try selectPhoto(XCTUnwrap(
                    matches.count == 1 ? matches.first : nil,
                    "Expected one uniquely identifiable synthetic Photos asset for \(color).",
                ), picker, color)
            }
            let add = picker.buttons["Add"]
            XCTAssertTrue(add.waitForAppearance() && add.isHittable, picker.debugDescription)
            add.tap()
            XCTAssertTrue(node(app, "conversation-photo-tray").waitForAppearance())
            input.tap()
            input.typeText(caption)
            XCTAssertEqual(input.value as? String, caption)
            beforeSend()
            tapReadyPhotoButton(app.buttons["rag-conversation-send"], in: app)
        }

        /// The native Send UIButton shares its identifier with noninteractive host views.
        private func tapReadyPhotoButton(_ button: XCUIElement, in app: XCUIApplication) {
            let ready = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
                button.exists && button.isEnabled && button.isHittable
            }, object: nil)
            XCTAssertEqual(UITestConditions.wait(for: [ready], on: [button]), .completed, app.debugDescription)
            button.tap()
        }

        func openModelSettings(_ app: XCUIApplication) throws {
            try NavigationUITestConditions.openTab(app, "settings", markers: ["settings-title"])
            tap(app, "settings-open-provider")
            NavigationUITestConditions.route(app, markers: ["settings-provider-screen"])
        }

        private func openCommittedStockTranscript(_ app: XCUIApplication) throws {
            let history = app.buttons["conversation-composer-history"]
            let input = node(app, "rag-conversation-input")
            let keyboard = app.keyboards.firstMatch
            let ready = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
                guard app.state == .runningForeground, history.exists, history.isEnabled, history.isHittable, input.exists else { return false }
                let bounds = history.frame
                return app.frame.contains(bounds) && !input.frame.contains(CGPoint(x: bounds.midX, y: bounds.midY)) &&
                    (!keyboard.exists || bounds.maxY <= keyboard.frame.minY + 1)
            }, object: nil)
            XCTAssertEqual(UITestConditions.wait(for: [ready], on: [app, history, input, keyboard]), .completed, app.debugDescription)
            history.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
            NavigationUITestConditions.route(app, markers: ["conversation-read-only-transcript"])
            XCTAssertFalse(node(app, "conversation-history-list").exists)
            let transcript = node(app, "conversation-read-only-transcript")
            let captions = {
                SentPhotoObservation.exactVisibleMessageFrames(in: app, transcript: transcript, bodyID: "conversation-user-message", text: self.firstCaption)
            }
            let receipts = {
                SentPhotoObservation.exactVisibleMessageFrames(in: app, transcript: transcript, bodyID: "rag-conversation-answer-body", text: "Synthetic photo receipt")
            }
            // A pending user row is insufficient. The assistant receipt requires the
            // inert transport to accept the caption and the generated JPEG.
            let committed = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
                !captions().isEmpty && !receipts().isEmpty
            }, object: nil)
            XCTAssertEqual(UITestConditions.wait(for: [committed], on: [transcript]), .completed, app.debugDescription)
            XCTAssertEqual(captions().count, 1)
            XCTAssertEqual(receipts().count, 1)
        }

        func openOverview(_ app: XCUIApplication) throws {
            try NavigationUITestConditions.openTab(app, "overview", markers: ["overview-title", "rag-conversation-input"])
        }

        func tap(_ app: XCUIApplication, _ identifier: String, scroll: String? = nil) {
            let control = node(app, identifier)
            if let scroll {
                FormUITestConditions.reveal(control, in: app, scroll: node(app, scroll))
            }
            XCTAssertTrue(control.waitForAppearance() && control.isHittable && control.isEnabled, app.debugDescription)
            control.tap()
        }

        func node(_ app: XCUIApplication, _ identifier: String) -> XCUIElement {
            UITestConditions.element(app, identifier)
        }
    }

    @MainActor
    enum SentPhotoObservation {
        enum SyntheticPhotoColor: Int {
            case red = 0
            case blue = 2

            @MainActor
            func matchesCenter(of image: XCUIElement) -> Bool {
                guard image.exists, image.isHittable,
                      let source = image.screenshot().image.cgImage,
                      let center = source.cropping(to: CGRect(x: source.width / 2, y: source.height / 2, width: 1, height: 1)),
                      let pixel = CGContext(data: nil, width: 1, height: 1, bitsPerComponent: 8,
                                            bytesPerRow: 4, space: CGColorSpaceCreateDeviceRGB(),
                                            bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue),
                      let channels = pixel.data?.assumingMemoryBound(to: UInt8.self) else { return false }
                pixel.draw(center, in: CGRect(x: 0, y: 0, width: 1, height: 1))
                return channels[rawValue] > 160 && channels[1] < 95 && channels[2 - rawValue] < 95
            }
        }

        /// Count visible exact message text by position. Fabric can expose the same
        /// text through more than one owner, but a second bubble has a different frame.
        static func exactVisibleMessageFrames(
            in app: XCUIApplication, transcript: XCUIElement, bodyID: String, text: String, ownerScope: XCUIElement? = nil,
        ) -> [CGRect] {
            guard transcript.exists else { return [] }
            let visible = transcript.frame.intersection(app.frame)
            guard !visible.isEmpty else { return [] }
            let exactText = NSPredicate(format: "label == %@ OR value == %@", text, text)
            let owners = (ownerScope ?? app).descendants(matching: .any).matching(identifier: bodyID).allElementsBoundByIndex
            var frames: [CGRect] = []
            for owner in owners where owner.exists {
                let descendants = owner.descendants(matching: .any)
                    .matching(exactText).allElementsBoundByIndex
                // Prefer text leaf geometry over the surrounding bubble or copy target.
                let leaves = descendants.filter {
                    !$0.descendants(matching: .any).matching(exactText).firstMatch.exists
                }
                let matches = leaves.isEmpty && (owner.label == text || (owner.value as? String) == text)
                    ? [owner] : leaves
                for element in matches where element.exists {
                    let frame = element.frame
                    guard !frame.isEmpty, !frame.isInfinite, visible.intersects(frame) else { continue }
                    if !frames.contains(where: { samePaintedFrame($0, frame) }) {
                        frames.append(frame)
                    }
                }
            }
            return frames
        }

        nonisolated static func samePaintedFrame(_ first: CGRect, _ second: CGRect) -> Bool {
            // One point allows native rounding, but does not combine distinct bubble positions.
            abs(first.minX - second.minX) <= 1 && abs(first.minY - second.minY) <= 1 &&
                abs(first.maxX - second.maxX) <= 1 && abs(first.maxY - second.maxY) <= 1
        }
    }
#endif
