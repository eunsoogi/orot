import XCTest

/// Measures production Home after native layout and keeps chart details attached to their card.
enum OverviewMetricGeometryConditions {
    @MainActor
    static func verify(_ app: XCUIApplication, testCase: XCTestCase) {
        let identifiers = [
            "overview-health-overview-section", "overview-health-overview-heading", "overview-metric-grid",
            "overview-recent-changes-section", "overview-recent-changes-heading", "overview-recent-changes-content",
            "overview-metric-sleep", "overview-heart-panel",
            "overview-metric-status-sleep", "overview-artifact-daily-report",
        ]
        var frames: [String: CGRect] = [:]
        for identifier in identifiers {
            let element = UITestConditions.element(app, identifier)
            XCTAssertTrue(element.waitForAppearance(), identifier)
            let frame = element.frame
            XCTAssertFalse(frame.isEmpty, identifier)
            frames[identifier] = frame
        }
        guard let overview = frames[identifiers[0]], let overviewHeading = frames[identifiers[1]],
              let grid = frames[identifiers[2]], let recent = frames[identifiers[3]],
              let recentHeading = frames[identifiers[4]], let recentContent = frames[identifiers[5]],
              let first = frames[identifiers[6]], let second = frames[identifiers[7]],
              let firstStatus = frames[identifiers[8]], let daily = frames[identifiers[9]] else { return }

        // The synthetic Sleep card has no value: one status line stays inside it and no empty plot is drawn.
        XCTAssertGreaterThan(firstStatus.height, 0, "sleep status height")
        XCTAssertGreaterThanOrEqual(firstStatus.minX, first.minX - 1, "sleep status left edge")
        XCTAssertLessThanOrEqual(firstStatus.maxX, first.maxX + 1, "sleep status right edge")
        XCTAssertGreaterThanOrEqual(firstStatus.minY, first.minY - 1, "sleep status top edge")
        XCTAssertLessThanOrEqual(firstStatus.maxY, first.maxY + 1, "sleep status bottom edge")
        XCTAssertFalse(UITestConditions.element(app, "overview-metric-chart-sleep").exists)
        for metric in ["heartRate", "restingHeartRate", "walkingHeartRate", "workoutHeartRate"] {
            XCTAssertFalse(UITestConditions.element(app, "overview-metric-chart-\(metric)").exists)
        }

        let largeText = app.launchArguments.contains("UICTContentSizeCategoryAccessibilityXXXL")
        // UIKit frame conversion can report nominal layout targets a few floating-point ULPs below their boundary.
        let geometryTolerance: CGFloat = 0.001
        XCTAssertGreaterThanOrEqual(overviewHeading.height, 44 - geometryTolerance, "Health overview heading target")
        XCTAssertGreaterThanOrEqual(recentHeading.height, 44 - geometryTolerance, "Recent changes heading target")
        // At the default text size, matching section headings should occupy the same 44pt target.
        if !largeText {
            XCTAssertEqual(overviewHeading.height, recentHeading.height, accuracy: 1)
        }
        let overviewGap = grid.minY - overviewHeading.maxY
        let recentGap = recentContent.minY - recentHeading.maxY
        XCTAssertEqual(overviewGap, 12, accuracy: 1)
        XCTAssertEqual(recentGap, overviewGap, accuracy: 1)
        // The Daily template is a direct sibling between Recent Changes and Health at a Glance.
        XCTAssertEqual(daily.minY - recent.maxY, 16, accuracy: 1)
        XCTAssertEqual(overview.minY - daily.maxY, 16, accuracy: 1)
        XCTAssertEqual(daily.width, grid.width, accuracy: 1)
        XCTAssertEqual(recentContent.width, grid.width, accuracy: 1)
        XCTAssertGreaterThanOrEqual(first.minX, grid.minX - 1)
        XCTAssertLessThanOrEqual(first.maxX, grid.maxX + 1)
        XCTAssertGreaterThanOrEqual(second.minX, grid.minX - 1)
        XCTAssertLessThanOrEqual(second.maxX, grid.maxX + 1)

        let sameRow = abs(first.minY - second.minY) <= 1
        // Two 320pt cards plus their 8pt gap need 648pt at default text size.
        let shouldUseTwoColumns = !largeText && grid.width >= 648 - geometryTolerance
        if shouldUseTwoColumns {
            XCTAssertTrue(sameRow, "Wide usable content should show two metric columns")
            XCTAssertEqual(first.width, second.width, accuracy: 1)
            XCTAssertGreaterThanOrEqual(first.width, 320 - geometryTolerance)
            XCTAssertGreaterThanOrEqual(second.width, 320 - geometryTolerance)
            XCTAssertEqual(second.minX - first.maxX, 8, accuracy: 1)
        } else {
            XCTAssertFalse(sameRow, "Narrow or accessibility text must keep full-width cards")
            XCTAssertEqual(first.width, grid.width, accuracy: 1)
            XCTAssertEqual(second.width, grid.width, accuracy: 1)
            XCTAssertGreaterThanOrEqual(second.minY - first.maxY, 7)
        }
        // Keep measured frames readable in the result attachment when a native threshold fails.
        let geometry = frames.mapValues { NSCoder.string(for: $0) }
        if let data = try? JSONSerialization.data(withJSONObject: geometry, options: [.sortedKeys]),
           let json = String(data: data, encoding: .utf8)
        {
            print("OROT_HOME_METRIC_GEOMETRY largeText=\(largeText) sameRow=\(sameRow) frames=\(json)")
            let attachment = XCTAttachment(string: json)
            attachment.name = "overview-metric-native-geometry"
            attachment.lifetime = .keepAlways
            testCase.add(attachment)
        }
    }

    /// On a wide viewport either artifact may be tallest. Check both end controls at the same bottom offset.
    @MainActor
    static func verifyTrailingArtifactsAboveBar(
        _ app: XCUIApplication,
        navigation: NavigationUITestConditions.NavigationAction,
    ) throws {
        try NavigationUITestConditions.contentAboveBar(
            app,
            scrollID: "navigation-route-scroll",
            contentID: "overview-artifact-health-summary-create",
            navigationID: "navigation-tab-overview",
        )
        let possibilities = UITestConditions.element(app, "overview-artifact-possibilities-create")
        XCTAssertTrue(possibilities.exists && !possibilities.frame.isEmpty)
        XCTAssertLessThanOrEqual(possibilities.frame.maxY, navigation.toolbar.frame.minY - 16)
    }

    @MainActor
    static func captureCard(_ card: XCUIElement, in app: XCUIApplication, testCase: XCTestCase) {
        if card.identifier == "overview-heart-panel" {
            let attachment = XCTAttachment(screenshot: app.screenshot())
            attachment.name = "overview-heart-panel-readability"
            attachment.lifetime = .keepAlways
            testCase.add(attachment)
            return
        }
        // The summary stays grouped; the chart exposes one exact selected observation at a time.
        let metric = String(card.identifier.dropFirst("overview-metric-".count))
        let summary = UITestConditions.element(app, "overview-metric-summary-\(metric)")
        XCTAssertFalse(summary.label.isEmpty)
        let status = UITestConditions.element(app, "overview-metric-status-\(metric)-message")
        if status.exists {
            // A card without a value shows one status sentence and no chart.
            XCTAssertFalse(status.label.isEmpty)
            XCTAssertFalse(UITestConditions.element(app, "overview-metric-chart-\(metric)").exists)
            let attachment = XCTAttachment(screenshot: app.screenshot())
            attachment.name = "\(card.identifier)-readability"
            attachment.lifetime = .keepAlways
            testCase.add(attachment)
            return
        }
        let chart = UITestConditions.element(app, "overview-metric-chart-\(metric)")
        let selected = UITestConditions.element(app, "overview-metric-chart-\(metric)-selected-point")
        XCTAssertTrue(selected.waitForAppearance(), selected.debugDescription)
        XCTAssertTrue(selected.label.contains("출처: 건강 기록"), selected.label)
        let dateCount = (try? NSRegularExpression(pattern: #"\d{4}-\d{2}-\d{2}"#))?
            .numberOfMatches(in: selected.label, range: NSRange(selected.label.startIndex..., in: selected.label)) ?? 0
        XCTAssertEqual(dateCount, 1, selected.label)
        XCTAssertEqual(selected.label.components(separatedBy: "출처:").count - 1, 1, selected.label)
        XCTAssertTrue(
            UITestConditions.element(app, "overview-metric-chart-\(metric)-selected-point-previous").exists,
            chart.debugDescription,
        )
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = "\(card.identifier)-readability"
        attachment.lifetime = .keepAlways
        testCase.add(attachment)
    }

    /// Retains the existing scene/window rotation diagnostic independently of metric layout assertions.
    @MainActor
    static func logRotation(_ app: XCUIApplication, phase: String, testCase: XCTestCase) {
        let snapshot = NavigationUITestConditions.observationSnapshot(app, testCase: testCase, attachmentName: "home-rotation-\(phase)")
        let geometry = snapshot?["windowGeometry"] as? [String: Any] ?? [:]
        let fields = geometry.filter { ["sceneOrientation", "orientationPolicy", "windowBounds", "sampleStartedAtMs", "sampleEndedAtMs"].contains($0.key) }
        if let data = try? JSONSerialization.data(withJSONObject: fields, options: [.sortedKeys]), let json = String(data: data, encoding: .utf8) {
            print("OROT_HOME_ROTATION_GEOMETRY phase=\(phase) observedAtMs=\(Date().timeIntervalSince1970 * 1000) geometry=\(json)")
        }
    }
}
