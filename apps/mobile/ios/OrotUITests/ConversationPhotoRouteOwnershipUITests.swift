import XCTest

#if targetEnvironment(simulator)
    /// Observe only test-build native mount/retire ordinals. The existing UIKit
    /// app entry and actions remain real; the case does not pick, send or inspect photos.
    final class ConversationPhotoRouteOwnershipUITests: OrotFailFastTestCase {
        private struct Boundary: Equatable {
            let event: String
            let ownerOrdinal: Int
            let current: Bool

            var mounted: Bool {
                event == "photo-route-native-mounted" && current
            }

            var retired: Bool {
                event == "photo-route-native-retired" && !current
            }
        }

        @MainActor
        func testMountedConversationOwnerRetiresOnTabChangeAndSessionReset() throws {
            let app = XCUIApplication()
            app.launchArguments = [
                "-OROT_TEST_PROFILE", "core", "-OROT_E2E_PROBE", "medical-document-import",
                "-OROT_TEST_ASSISTANT_APPEARANCE", "synthetic",
                "-OROT_TEST_UI_GEOMETRY", "YES", "-OROT_TEST_NAVIGATION_OBSERVATION", "YES",
                "-AppleLanguages", "(ko)", "-AppleLocale", "ko_KR",
            ]
            app.launch()
            defer { UITestConditions.terminateStandaloneApp(app) }

            NavigationUITestConditions.route(app, markers: ["overview-title", "rag-conversation-input"])
            XCTAssertFalse(UITestConditions.element(app, "navigation-tab-conversation").exists)
            let first = try XCTUnwrap(waitForBoundaries(app, name: "first-native-mount") {
                $0.last?.mounted == true
            }.last)

            try NavigationUITestConditions.openTab(app, "records", markers: ["records-title"])
            let hidden = try waitForBoundaries(app, name: "root-tab-retired") {
                $0.contains { $0.retired && $0.ownerOrdinal == first.ownerOrdinal }
            }
            XCTAssertTrue(hidden.last?.retired == true, "The retained Conversation must not issue while Records is selected.")
            XCTAssertEqual(hidden.last?.ownerOrdinal, first.ownerOrdinal)

            try NavigationUITestConditions.openTab(app, "overview", markers: ["overview-title", "rag-conversation-input"])
            let restored = try XCTUnwrap(waitForBoundaries(app, name: "fresh-native-return") {
                $0.last.map { $0.mounted && $0.ownerOrdinal > first.ownerOrdinal } == true
            }.last)
            XCTAssertGreaterThan(restored.ownerOrdinal, first.ownerOrdinal)

            let historyAction = UITestConditions.element(app, "conversation-composer-history")
            XCTAssertTrue(historyAction.waitForExistence(timeout: 8) && historyAction.isHittable)
            historyAction.tap()
            NavigationUITestConditions.route(app, markers: ["conversation-history-page"])
            let covered = try waitForBoundaries(app, name: "history-covered-retirement") {
                $0.last.map { $0.retired && $0.ownerOrdinal == restored.ownerOrdinal } == true
            }
            XCTAssertTrue(covered.last?.retired == true)

            NavigationPageActionUITestConditions.tap(app, id: "conversation-history-new", label: "새 대화")
            NavigationUITestConditions.route(app, markers: ["overview-title", "rag-conversation-input"])
            let reset = try waitForBoundaries(app, name: "native-session-reset") { events in
                guard let retirement = events.lastIndex(where: {
                    $0.retired && $0.ownerOrdinal == restored.ownerOrdinal
                }),
                    let replacement = events.lastIndex(where: {
                        $0.mounted && $0.ownerOrdinal > restored.ownerOrdinal
                    }) else { return false }
                return retirement < replacement && replacement == events.count - 1
            }
            XCTAssertGreaterThan(reset.last?.ownerOrdinal ?? 0, restored.ownerOrdinal)
        }

        @MainActor
        private func waitForBoundaries(
            _ app: XCUIApplication,
            name: String,
            isReady: @escaping ([Boundary]) -> Bool,
        ) throws -> [Boundary] {
            var latest: [Boundary] = []
            let marker = UITestConditions.element(app, "navigation-test-observation")
            let expectation = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
                guard marker.exists,
                      let bytes = UITestConditions.text(marker).data(using: .utf8),
                      let report = try? JSONSerialization.jsonObject(with: bytes) as? [String: Any],
                      let lifecycle = report["lifecycle"] as? [[String: Any]] else { return false }
                latest = lifecycle.compactMap { fields in
                    guard let event = fields["event"] as? String,
                          event == "photo-route-native-mounted" || event == "photo-route-native-retired",
                          let ordinal = fields["ownerOrdinal"] as? Int, ordinal > 0,
                          let current = fields["current"] as? Bool else { return nil }
                    return Boundary(event: event, ownerOrdinal: ordinal, current: current)
                }
                return isReady(latest)
            }, object: nil)
            let outcome = UITestConditions.wait(for: [expectation])
            // Attach only the three whitelisted content-free fields, not the shared navigation payload.
            let bytes = try JSONSerialization.data(withJSONObject: latest.map { row in
                ["event": row.event, "ownerOrdinal": row.ownerOrdinal, "current": row.current] as [String: Any]
            }, options: [.prettyPrinted, .sortedKeys])
            let attachment = XCTAttachment(data: bytes, uniformTypeIdentifier: "public.json")
            attachment.name = name
            attachment.lifetime = .keepAlways
            add(attachment)
            guard outcome == .completed else {
                XCTFail("Missing exact native route witness: \(name)")
                throw NSError(domain: "ConversationPhotoRouteOwnershipUITests", code: 1)
            }
            return latest
        }
    }
#endif
