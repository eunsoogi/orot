import XCTest

/// Measures production Home after native layout and keeps chart details attached to their card.
enum OverviewMetricGeometryConditions {
    @MainActor
    static func verify(_ app: XCUIApplication, testCase: XCTestCase) {
        let identifiers = [
            "overview-health-overview-section", "overview-health-overview-heading", "overview-metric-grid",
            "overview-recent-changes-section", "overview-recent-changes-heading", "overview-recent-changes-content",
            "overview-metric-sleep", "overview-heart-panel",
            "overview-metric-status-sleep", "overview-analysis-section", "overview-next-visit-panel",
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
              let firstStatus = frames[identifiers[8]], let analysis = frames[identifiers[9]],
              let visit = frames[identifiers[10]] else { return }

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
        // Only Health has an edit control. The plain Recent Changes heading may be shorter.
        XCTAssertGreaterThan(recentHeading.height, 0, "Recent changes heading is visible")
        let overviewGap = grid.minY - overviewHeading.maxY
        let recentGap = recentContent.minY - recentHeading.maxY
        XCTAssertEqual(overviewGap, 12, accuracy: 1)
        XCTAssertEqual(recentGap, 4, accuracy: 1)
        // Analysis groups reports before the cardless visit and measured health grid.
        XCTAssertEqual(analysis.minY - recent.maxY, 16, accuracy: 1)
        XCTAssertEqual(visit.minY - analysis.maxY, 16, accuracy: 1)
        XCTAssertGreaterThanOrEqual(overview.minY - visit.maxY, 16 - geometryTolerance)
        XCTAssertEqual(analysis.width, grid.width, accuracy: 1)
        XCTAssertEqual(analysis.minX, grid.minX, accuracy: 1)
        XCTAssertEqual(visit.minX, grid.minX, accuracy: 1)
        XCTAssertEqual(visit.maxX, grid.maxX, accuracy: 1)
        XCTAssertEqual(recentContent.width, grid.width, accuracy: 1)
        XCTAssertGreaterThanOrEqual(first.minX, grid.minX - 1)
        XCTAssertLessThanOrEqual(first.maxX, grid.maxX + 1)
        XCTAssertGreaterThanOrEqual(second.minX, grid.minX - 1)
        XCTAssertLessThanOrEqual(second.maxX, grid.maxX + 1)

        let sameRow = abs(first.minY - second.minY) <= 1
        // Dashboard metrics keep a 252pt floor plus their 14pt gap at default text size.
        let shouldUseTwoColumns = !largeText && grid.width >= 518 - geometryTolerance
        if shouldUseTwoColumns {
            XCTAssertTrue(sameRow, "Wide usable content should show two metric columns")
            XCTAssertEqual(first.width, second.width, accuracy: 1)
            XCTAssertGreaterThanOrEqual(first.width, 252 - geometryTolerance)
            XCTAssertGreaterThanOrEqual(second.width, 252 - geometryTolerance)
            XCTAssertEqual(second.minX - first.maxX, 14, accuracy: 1)
            XCTAssertEqual(first.minX, grid.minX, accuracy: 1)
            XCTAssertEqual(second.maxX, grid.maxX, accuracy: 1)
        } else {
            XCTAssertFalse(sameRow, "Narrow or accessibility text must keep full-width cards")
            XCTAssertEqual(first.width, grid.width, accuracy: 1)
            XCTAssertEqual(second.width, grid.width, accuracy: 1)
            XCTAssertEqual(second.minY - first.maxY, 16, accuracy: 1)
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

    /// Foldable devices can present either an edge rail or a true bottom toolbar.
    /// Classify the committed controls by their UIKit frames, not a device name or rotation request.
    @MainActor
    static func verifyReadingClearance(_ app: XCUIApplication, testCase: XCTestCase) throws {
        let scroll = UITestConditions.element(app, "navigation-route-scroll").scrollViews.firstMatch
        let add = UITestConditions.element(app, "overview-today-meals-add")
        let content = UITestConditions.element(app, "overview-screen")
        let dock = UITestConditions.element(app, "conversation-floating-composer-overlay")
        let input = FormUITestConditions.multilineInput(app, identifier: "rag-conversation-input")
        let navigation = try NavigationUITestConditions.navigationAction(app, "navigation-tab-overview")
        let scrollFrame = scroll.frame
        let region = UITestConditions.element(app, "navigation-content-region").frame
        let dockFrame = dock.frame
        let inputFrame = input.frame
        let bar = navigation.toolbar.frame
        // AX can expose the scroll view as the full window. The app's actual
        // navigation content region bounds the scroll horizontally; overlays
        // independently occlude its lower edge.
        let reading = region.intersection(scrollFrame)
        let bottomBar = bar.width >= bar.height
        let unobscuredBottom = min(reading.maxY, dockFrame.minY, bottomBar ? bar.minY : reading.maxY)
        let viewport = CGRect(x: reading.minX, y: reading.minY, width: reading.width,
                              height: max(0, unobscuredBottom - reading.minY))
        try revealReadingEndpoint(content, in: app, viewport: viewport)
        let addFrame = add.frame
        let contentFrame = content.frame
        try NavigationUITestConditions.panelSnapshot(app, frames: [
            "rawScrollView": scrollFrame, "navigationContentRegion": region, "readingViewport": viewport,
            "readingContent": contentFrame, "lastMealAction": addFrame,
            "composerDock": dockFrame, "composerInput": inputFrame, "rootNavigation": bar,
        ], testCase: testCase)
        XCTAssertFalse([region, viewport, addFrame, contentFrame, dockFrame, inputFrame, bar].contains { $0.isNull || $0.isEmpty })
        XCTAssertTrue(input.isHittable && navigation.control.isSelected)
        XCTAssertTrue(dockFrame.insetBy(dx: -1, dy: -1).contains(inputFrame))
        // Meals follows the metric grid. Verify the actual last interactive element in the clipped viewport.
        XCTAssertTrue(add.exists && add.isHittable, "The last meal action must be reachable at the scroll endpoint")
        XCTAssertTrue(viewport.insetBy(dx: -1, dy: -1).contains(addFrame),
                      "The entire meal action must fit the unobscured reading viewport")
        XCTAssertEqual(addFrame.maxY, contentFrame.maxY, accuracy: 1)
        XCTAssertEqual(dockFrame.minY - addFrame.maxY, 8, accuracy: 1,
                       "The last meal action must clear the measured composer dock")

        if bottomBar {
            XCTAssertLessThanOrEqual(addFrame.maxY, bar.minY - 16)
            XCTAssertLessThanOrEqual(inputFrame.maxY, bar.minY + 1)
        } else if bar.midX > region.midX {
            XCTAssertLessThanOrEqual(max(region.maxX, contentFrame.maxX, inputFrame.maxX, addFrame.maxX), bar.minX + 1)
        } else {
            XCTAssertGreaterThanOrEqual(min(region.minX, contentFrame.minX, inputFrame.minX, addFrame.minX), bar.maxX - 1)
        }
    }

    /// Drag inside the measured reading region, outside the composer and preferentially
    /// in edge gutters so a chart's own gestures are less likely to consume the scroll.
    @MainActor
    private static func revealReadingEndpoint(
        _ content: XCUIElement, in app: XCUIApplication, viewport: CGRect,
    ) throws {
        let appFrame = app.frame
        let endpoint = content.frame
        guard !endpoint.isEmpty, !viewport.isNull, viewport.width > 28, viewport.height > 56,
              endpoint.maxY.isFinite, viewport.maxY.isFinite, viewport.height.isFinite
        else {
            throw NSError(domain: "OverviewReadingScroll", code: 1,
                          userInfo: [NSLocalizedDescriptionKey: "Invalid reading viewport or content: \(viewport), \(endpoint)"])
        }
        let origin = app.coordinate(withNormalizedOffset: .zero)
        // Stay clear of the draggable system scroll indicator on the right edge.
        // The first interior lane can still avoid chart gestures consuming a vertical drag.
        let origins = [viewport.minX + 12, viewport.minX + viewport.width * 0.10, viewport.midX]
        let nearBottom = viewport.minY + viewport.height * 0.80
        let nearTop = viewport.minY + viewport.height * 0.24
        var previous = endpoint.maxY
        var stable = 0

        // Allow for incomplete drag travel and a full stationary cycle after the tail is visible.
        let hiddenDistance = max(0, previous - viewport.maxY)
        let conservativeTravel = (nearBottom - nearTop) * 0.75
        let estimatedAttempts = ceil(hiddenDistance / conservativeTravel) + CGFloat(origins.count)
        let attemptLimit = Int(min(96, max(20, estimatedAttempts)))
        for attempt in 0 ..< attemptLimit {
            let x = origins[attempt % origins.count]
            let start = origin.withOffset(CGVector(dx: x - appFrame.minX, dy: nearBottom - appFrame.minY))
            let end = origin.withOffset(CGVector(dx: x - appFrame.minX, dy: nearTop - appFrame.minY))
            start.press(forDuration: 0.05, thenDragTo: end, withVelocity: .slow, thenHoldForDuration: 0)
            let current = content.frame.maxY
            print("OROT_HOME_READING_SCROLL attempt=\(attempt + 1) x=\(x) startY=\(nearBottom) endY=\(nearTop) before=\(previous) after=\(current) readableBottom=\(viewport.maxY)")
            stable = abs(current - previous) < 0.5 ? stable + 1 : 0
            previous = current
            // A visible, stable endpoint is necessary before measuring its exact gap.
            // No progress while out of view remains a failure, not a successful scroll.
            if stable == origins.count {
                if current > viewport.minY, current <= viewport.maxY + 1 {
                    return
                }
                break
            }
        }
        throw NSError(domain: "OverviewReadingScroll", code: 2,
                      userInfo: [NSLocalizedDescriptionKey: "Reading endpoint did not settle visibly: y=\(previous), viewport=\(viewport), stableDrags=\(stable), attemptLimit=\(attemptLimit)"])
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
