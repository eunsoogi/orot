import UIKit
import XCTest

#if targetEnvironment(simulator)
    /// Requires a disposable test installation whose Photos library contains only the generated pair.
    @MainActor
    final class ConversationSentPhotoRetentionUITests: OrotFailFastTestCase {
        private typealias Color = SentPhotoObservation.SyntheticPhotoColor
        private let firstCaption = "Synthetic red then blue"
        private let secondCaption = "Synthetic blue then red"

        func testExplicitRetentionRestoresOwnedPhotoOrderAndHonorsRevocationAndDeletion() throws {
            let app = XCUIApplication()
            app.launchArguments = [
                "-OROT_TEST_PROFILE", "core", "-OROT_E2E_PROBE", "medical-document-import",
                "-OROT_TEST_ASSISTANT_APPEARANCE", "synthetic", "-OROT_TEST_SENT_PHOTO", "synthetic",
                "-AppleLanguages", "(en)", "-AppleLocale", "en_US",
            ]
            app.launch()
            defer { UITestConditions.terminateStandaloneApp(app) }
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
            retention.tap()
            XCTAssertTrue(review.waitForAppearance(), app.debugDescription)
            let allow = review.buttons["보관에 동의"]
            XCTAssertTrue(allow.isHittable)
            allow.tap()
            assertSwitch(retention, value: "1")
            try NavigationUITestConditions.tapNavigation(app, "navigation-back")
            try openOverview(app)
            try send(app, caption: firstCaption, inOrder: [.red, .blue])
            openHistory(app)
            NavigationPageActionUITestConditions.tap(app, id: "conversation-history-new", label: "새 대화")
            try send(app, caption: secondCaption, inOrder: [.blue, .red])

            // Termination releases the native route and destroys any in-memory draft or preview.
            app.terminate()
            app.launch()
            try restore(app, caption: firstCaption, colors: [.red, .blue], excluding: secondCaption)
            try restore(app, caption: secondCaption, colors: [.blue, .red], excluding: firstCaption)

            openHistory(app)
            let doomed = historyRow(app, caption: firstCaption)
            XCTAssertTrue(doomed.waitForAppearance() && doomed.isHittable)
            let deletedID = doomed.identifier
            doomed.coordinate(withNormalizedOffset: CGVector(dx: 0.95, dy: 0.5))
                .press(forDuration: 0.05, thenDragTo: doomed.coordinate(withNormalizedOffset: CGVector(dx: 0.02, dy: 0.5)))
            XCTAssertTrue(node(app, "conversation-history-undo").waitForAppearance())
            app.terminate()
            app.launch()
            try openOverview(app)
            openHistory(app)
            XCTAssertTrue(historyRow(app, caption: secondCaption).waitForAppearance())
            XCTAssertFalse(node(app, deletedID).exists)
            XCTAssertFalse(historyRow(app, caption: firstCaption).exists)
            try restore(app, caption: secondCaption, colors: [.blue, .red], excluding: firstCaption)

            _ = try openPhotoPrivacy(app)
            assertSwitch(retention, value: "1")
            retention.tap()
            assertSwitch(retention, value: "0")
            app.terminate()
            app.launch()
            try restore(app, caption: secondCaption, colors: [], excluding: firstCaption)
        }

        private func send(_ app: XCUIApplication, caption: String, inOrder colors: [Color]) throws {
            let input = node(app, "rag-conversation-input")
            XCTAssertTrue(input.waitForAppearance() && input.isHittable, app.debugDescription)
            tap(app, "사진 첨부")
            let picker = XCUIApplication(bundleIdentifier: "com.apple.mobileslideshow.photospicker")
            let grid = picker.images.matching(identifier: "PXGGridLayout-Info")
            XCTAssertTrue(grid.firstMatch.waitForAppearance())
            XCTAssertEqual(grid.count, 2, "Use a disposable Photos library seeded with just the generated pair.")
            for color in colors {
                let matches = grid.allElementsBoundByIndex.filter { color.matchesCenter(of: $0) }
                XCTAssertEqual(matches.count, 1, "Exactly one admitted synthetic Photos asset is required.")
                try XCTUnwrap(matches.first).tap()
            }
            let add = picker.buttons["Add"]
            XCTAssertTrue(add.waitForAppearance() && add.isHittable, picker.debugDescription)
            add.tap()
            XCTAssertTrue(node(app, "conversation-photo-tray").waitForAppearance())
            input.tap()
            input.typeText(caption)
            tap(app, "rag-conversation-send")
            XCTAssertTrue(app.staticTexts[caption].waitForAppearance())
            XCTAssertTrue(app.staticTexts["Synthetic photo receipt"].waitForAppearance())
        }

        private func restore(_ app: XCUIApplication, caption: String, colors: [Color], excluding foreign: String) throws {
            if !node(app, "conversation-history-page").exists {
                try openOverview(app)
            }
            openHistory(app)
            let row = historyRow(app, caption: caption)
            XCTAssertTrue(row.waitForAppearance() && row.isHittable, app.debugDescription)
            row.tap()
            XCTAssertTrue(app.staticTexts["Synthetic photo receipt"].waitForAppearance())
            try SentPhotoObservation.verifyRestoredPhotos(in: app, caption: caption, colors: colors) {
                UITestConditions.scrollTo($0, in: node(app, "rag-conversation-history"))
            }
            XCTAssertFalse(app.staticTexts[foreign].exists)
        }

        private func openModelSettings(_ app: XCUIApplication) throws {
            try NavigationUITestConditions.openTab(app, "settings", markers: ["settings-title"])
            tap(app, "settings-open-provider")
            NavigationUITestConditions.route(app, markers: ["settings-provider-screen"])
        }

        private func openPhotoPrivacy(_ app: XCUIApplication) throws -> XCUIElement {
            try NavigationUITestConditions.openTab(app, "settings", markers: ["settings-title"])
            tap(app, "settings-open-privacy")
            NavigationUITestConditions.route(app, markers: ["settings-privacy-title"])
            let toggle = app.switches["settings-photo-retention-toggle"]
            XCTAssertTrue(toggle.waitForAppearance(), app.debugDescription)
            UITestConditions.scrollTo(toggle, in: node(app, "settings-privacy-scroll"))
            return toggle
        }

        private func assertSwitch(_ toggle: XCUIElement, value: String) {
            let settled = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
                toggle.exists && toggle.isHittable && toggle.value as? String == value
            }, object: nil)
            XCTAssertEqual(UITestConditions.wait(for: [settled]), .completed, toggle.debugDescription)
        }

        private func openOverview(_ app: XCUIApplication) throws {
            try NavigationUITestConditions.openTab(app, "overview", markers: ["overview-title", "rag-conversation-input"])
        }

        private func openHistory(_ app: XCUIApplication) {
            if node(app, "conversation-history-page").exists {
                return
            }
            tap(app, "conversation-composer-history")
            NavigationUITestConditions.route(app, markers: ["conversation-history-page"])
        }

        private func historyRow(_ app: XCUIApplication, caption: String) -> XCUIElement {
            app.descendants(matching: .any)
                .matching(NSPredicate(format: "identifier BEGINSWITH %@", "conversation-history-session-"))
                .containing(.staticText, identifier: caption).firstMatch
        }

        private func tap(_ app: XCUIApplication, _ identifier: String, scroll: String? = nil) {
            let control = node(app, identifier)
            if let scroll {
                FormUITestConditions.reveal(control, in: app, scroll: node(app, scroll))
            }
            XCTAssertTrue(control.waitForAppearance() && control.isHittable && control.isEnabled, app.debugDescription)
            control.tap()
        }

        private func node(_ app: XCUIApplication, _ identifier: String) -> XCUIElement {
            UITestConditions.element(app, identifier)
        }
    }

    @MainActor
    private enum SentPhotoObservation {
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

        /// The fixture supplies distinct center colors in pick order. Read the rendered pixels
        /// so reordered or substituted images fail even when the thumbnail count is correct.
        @MainActor
        static func verifyRestoredPhotos(
            in app: XCUIApplication,
            caption: String,
            colors: [SyntheticPhotoColor],
            reveal: (XCUIElement) throws -> Void,
        ) throws {
            let committedCaption = app.staticTexts.matching(identifier: caption)
            XCTAssertTrue(committedCaption.firstMatch.waitForAppearance(), app.debugDescription)
            XCTAssertEqual(committedCaption.count, 1, "The caption must appear once after relaunch.")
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
