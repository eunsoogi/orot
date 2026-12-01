import UIKit
import XCTest

#if targetEnvironment(simulator)
    /// Requires a disposable test installation seeded with the generated pair.
    @MainActor
    final class ConversationSentPhotoRetentionUITests: OrotFailFastTestCase {
        typealias Color = SentPhotoObservation.SyntheticPhotoColor
        let firstCaption = "Synthetic red then blue"

        func submitPhotoGroup(_ app: XCUIApplication, caption: String, inOrder colors: [Color]) throws {
            let input = node(app, "rag-conversation-input")
            XCTAssertTrue(input.waitForAppearance() && input.isHittable, app.debugDescription)
            tapReadyPhotoButton(app.buttons["사진 첨부"], in: app)
            let picker = XCUIApplication(bundleIdentifier: "com.apple.mobileslideshow.photospicker")
            let grid = picker.images.matching(identifier: "PXGGridLayout-Info")
            XCTAssertTrue(grid.firstMatch.waitForAppearance())
            for color in colors {
                let matches = grid.allElementsBoundByIndex.filter { color.matchesCenter(of: $0) }
                try XCTUnwrap(
                    matches.count == 1 ? matches.first : nil,
                    "Expected one uniquely identifiable synthetic Photos asset for \(color).",
                ).tap()
            }
            let add = picker.buttons["Add"]
            XCTAssertTrue(add.waitForAppearance() && add.isHittable, picker.debugDescription)
            add.tap()
            XCTAssertTrue(node(app, "conversation-photo-tray").waitForAppearance())
            input.tap()
            input.typeText(caption)
            XCTAssertEqual(input.value as? String, caption)
            tapReadyPhotoButton(app.buttons["rag-conversation-send"], in: app)
        }

        /// The native Send UIButton shares its identifier with noninteractive host views.
        private func tapReadyPhotoButton(_ button: XCUIElement, in app: XCUIApplication) {
            let ready = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
                button.exists && button.isEnabled && button.isHittable
            }, object: nil)
            XCTAssertEqual(UITestConditions.wait(for: [ready]), .completed, app.debugDescription)
            button.tap()
        }

        func openModelSettings(_ app: XCUIApplication) throws {
            try NavigationUITestConditions.openTab(app, "settings", markers: ["settings-title"])
            tap(app, "settings-open-provider")
            NavigationUITestConditions.route(app, markers: ["settings-provider-screen"])
        }

        func openPhotoPrivacy(_ app: XCUIApplication) throws -> XCUIElement {
            try NavigationUITestConditions.openTab(app, "settings", markers: ["settings-title"])
            tap(app, "settings-open-privacy")
            NavigationUITestConditions.route(app, markers: ["settings-privacy-title"])
            let toggle = app.switches["settings-photo-retention-toggle"]
            XCTAssertTrue(toggle.waitForAppearance(), app.debugDescription)
            UITestConditions.scrollTo(toggle, in: node(app, "settings-privacy-scroll"))
            return toggle
        }

        func assertSwitch(_ toggle: XCUIElement, value: String) {
            let settled = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
                toggle.exists && toggle.isHittable && toggle.value as? String == value
            }, object: nil)
            XCTAssertEqual(UITestConditions.wait(for: [settled]), .completed, toggle.debugDescription)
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
            in app: XCUIApplication, transcript: XCUIElement, bodyID: String, text: String,
        ) -> [CGRect] {
            guard transcript.exists else { return [] }
            let visible = transcript.frame.intersection(app.frame)
            guard !visible.isEmpty else { return [] }
            let exactText = NSPredicate(format: "label == %@ OR value == %@", text, text)
            let owners = app.descendants(matching: .any).matching(identifier: bodyID).allElementsBoundByIndex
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

        private static func samePaintedFrame(_ first: CGRect, _ second: CGRect) -> Bool {
            // One point allows native rounding, but does not combine distinct bubble positions.
            abs(first.minX - second.minX) <= 1 && abs(first.minY - second.minY) <= 1 &&
                abs(first.maxX - second.maxX) <= 1 && abs(first.maxY - second.maxY) <= 1
        }

        /// The fixture supplies distinct center colors in pick order. Read the rendered pixels
        /// so reordered or substituted images fail even when the thumbnail count is correct.
        @MainActor
        static func verifyRestoredPhotos(
            in app: XCUIApplication,
            transcript: XCUIElement,
            caption: String,
            colors: [SyntheticPhotoColor],
            reveal: (XCUIElement) throws -> Void,
        ) throws {
            let captions = {
                exactVisibleMessageFrames(in: app, transcript: transcript, bodyID: "conversation-user-message", text: caption)
            }
            let committedCaption = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
                !captions().isEmpty
            }, object: nil)
            XCTAssertEqual(UITestConditions.wait(for: [committedCaption]), .completed, app.debugDescription)
            XCTAssertEqual(captions().count, 1, "The caption must appear once after relaunch.")
            // The current fixture commits exactly one caption in this transcript.
            let thumbnails = app.buttons.matching(identifier: "conversation-sent-photo-open")
            let loaded = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
                thumbnails.count == colors.count
            }, object: nil)
            XCTAssertEqual(UITestConditions.wait(for: [loaded]), .completed, app.debugDescription)
            XCTAssertEqual(thumbnails.count, colors.count)
            for (index, color) in colors.enumerated() {
                let thumbnail = thumbnails.element(boundBy: index)
                try reveal(thumbnail)
                XCTAssertTrue(thumbnail.exists && thumbnail.isHittable, app.debugDescription)
                XCTAssertTrue(transcript.frame.intersects(thumbnail.frame), "The photo must be in the stock transcript.")
                thumbnail.tap()
                let image = UITestConditions.element(app, "conversation-photo-viewer-image")
                XCTAssertTrue(image.waitForAppearance() && image.isHittable, app.debugDescription)
                let rendered = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
                    color.matchesCenter(of: image)
                }, object: nil)
                XCTAssertEqual(UITestConditions.wait(for: [rendered]), .completed, "Wrong pixels at photo index \(index)")
                if index == 0 {
                    let width = image.frame.width
                    image.pinch(withScale: 1.7, velocity: 1)
                    let zoomed = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
                        image.exists && image.frame.width > width * 1.1
                    }, object: nil)
                    XCTAssertEqual(UITestConditions.wait(for: [zoomed]), .completed, "The displayed photo must enlarge.")
                }
                let close = UITestConditions.element(app, "conversation-photo-viewer-close")
                XCTAssertTrue(close.exists && close.isHittable, app.debugDescription)
                close.tap()
                XCTAssertFalse(image.exists, app.debugDescription)
            }
        }
    }
#endif
