import XCTest

/// Measures the long Home reading viewport and its dock as separate native surfaces.
@MainActor
enum NavigationBottomGapUITestConditions {
    static func assertDockedHomeBottom(_ app: XCUIApplication, testCase: XCTestCase) throws {
        let scrollHost = UITestConditions.element(app, "navigation-route-scroll")
        let nativeScroller = scrollHost.scrollViews.firstMatch
        XCTAssertTrue(nativeScroller.exists, "Home must have a native reading scroller")
        let scroll = nativeScroller.frame
        let content = UITestConditions.element(app, "overview-screen").frame
        let region = UITestConditions.element(app, "navigation-content-region").frame
        let dockElement = UITestConditions.element(app, "conversation-floating-composer-overlay")
        XCTAssertTrue(dockElement.exists, "Large-text Home must expose its composer dock")
        let dock = dockElement.frame
        // The native AX tree exposes the composer field beside the dock's frame marker.
        // Resolve the actual text view from the app and bind it to the dock by geometry.
        let input = FormUITestConditions.multilineInput(app, identifier: "rag-conversation-input")
        XCTAssertTrue(input.exists, "Home must expose the composer input as a native text view")
        XCTAssertTrue(input.isHittable, "The Home composer input must be reachable above the navigation actions")
        let inputFrame = input.frame
        let composerField = UITestConditions.element(app, "rag-conversation-composer-field")
        XCTAssertTrue(composerField.exists, "Home must expose the composer field around the input")
        let composerFrame = composerField.frame
        let metricGrid = UITestConditions.element(app, "overview-metric-grid")
        XCTAssertTrue(metricGrid.exists, "The health grid is the last reading section")
        let gridFrame = metricGrid.frame
        let navigation = try NavigationUITestConditions.navigationAction(app, "navigation-tab-overview").toolbar.frame
        let window = app.frame
        let nativeWindow = app.windows.firstMatch
        XCTAssertTrue(nativeWindow.exists, "Home geometry requires a native app window")
        let nativeWindowFrame = nativeWindow.frame
        let keyboardExists = app.keyboards.firstMatch.exists
        let rail = navigation.height > navigation.width && navigation.minX >= region.maxX - 1
        let overlayElement = UITestConditions.element(app, "navigation-action-bar-overlay")
        let overlayExists = overlayElement.exists
        let observation = XCTAttachment(string: "sideRail=\(rail), actionOverlayExists=\(overlayExists), keyboardExists=\(keyboardExists)")
        observation.name = "Bottom action overlay presence"
        observation.lifetime = .keepAlways
        testCase.add(observation)
        // A side rail intentionally omits this bottom-only AX element. Never query its frame
        // when absent; zero denotes an observed absence, not a fabricated measured rectangle.
        guard rail || overlayExists else {
            XCTFail("Bottom navigation must expose its action overlay")
            return
        }
        let overlay = overlayExists ? overlayElement.frame : CGRect.zero
        let safe = try NavigationUITestConditions.safeArea(app, testCase: testCase)
        try NavigationUITestConditions.panelSnapshot(app, frames: [
            "window": window, "nativeWindow": nativeWindowFrame, "nativeSafeAreaRoot": safe.frame,
            "contentRegion": region, "scrollHost": scrollHost.frame, "scrollViewport": scroll,
            "longHomeContent": content, "finalMetricGrid": gridFrame,
            "composerDock": dock, "composerField": composerFrame, "composerInput": inputFrame,
            "actionOverlay": overlay, "nativeNavigation": navigation,
        ], testCase: testCase)
        XCTAssertFalse(scroll.isEmpty || content.isEmpty || region.isEmpty || dock.isEmpty || navigation.isEmpty)
        XCTAssertGreaterThan(content.height, scroll.height, "Long content is required; clipped AX frames cannot prove bottom padding")
        XCTAssertLessThanOrEqual(content.minY, scroll.minY)
        // At accessibility text sizes the composer owns the remaining bottom band. Bind
        // both native surfaces to the region so overlap and unused space both fail.
        XCTAssertEqual(scroll.minY, region.minY, accuracy: 1)
        XCTAssertEqual(scroll.maxY, dock.minY, accuracy: 1)
        XCTAssertEqual(dock.maxY, region.maxY, accuracy: 1)
        XCTAssertEqual(scroll.maxY - content.maxY, 8, accuracy: 1, "Reserve one end gap before the composer dock")
        XCTAssertFalse(gridFrame.isEmpty)
        XCTAssertGreaterThanOrEqual(gridFrame.minX, scroll.minX - 1)
        XCTAssertLessThanOrEqual(gridFrame.maxX, scroll.maxX + 1)
        // A long grid may extend above the viewport; its bottom must be reachable above the dock.
        XCTAssertGreaterThan(gridFrame.maxY, scroll.minY)
        XCTAssertLessThanOrEqual(gridFrame.maxY, dock.minY + 1)
        XCTAssertFalse(inputFrame.isEmpty || composerFrame.isEmpty || nativeWindowFrame.isEmpty)
        let windowBounds = nativeWindowFrame.insetBy(dx: -1, dy: -1)
        XCTAssertTrue(windowBounds.contains(dock) && windowBounds.contains(composerFrame), "The dock and composer field must share the native app window")
        XCTAssertTrue(composerFrame.insetBy(dx: -1, dy: -1).contains(inputFrame), "The input must fit inside its composer field")
        XCTAssertTrue(dock.insetBy(dx: -1, dy: -1).contains(inputFrame), "The input must fit inside the measured dock")
        let overlap = max(0, min(scroll.maxY, overlay.maxY) - max(scroll.minY, overlay.minY))
        XCTAssertEqual(overlap, 0, accuracy: 1, "The action overlay must leave the reading viewport clear")
        if rail {
            XCTAssertLessThanOrEqual(inputFrame.maxX, navigation.minX + 1, "The composer input must clear the side rail")
        } else {
            XCTAssertLessThanOrEqual(inputFrame.maxY, overlay.minY + 1, "The composer input must clear the bottom actions")
        }
        // With the keyboard dismissed, the dock extends the Home surface to the physical
        // bottom while keeping its interactive input clear of the system indicator.
        XCTAssertFalse(keyboardExists, "Home bottom geometry requires a dismissed keyboard")
        XCTAssertEqual(safe.frame.minX, window.minX, accuracy: 1)
        XCTAssertEqual(safe.frame.minY, window.minY, accuracy: 1)
        XCTAssertEqual(safe.frame.width, window.width, accuracy: 1)
        XCTAssertEqual(safe.frame.height, window.height, accuracy: 1)
        XCTAssertEqual(dock.maxY, safe.frame.maxY, accuracy: 1, "The dock must reach the physical bottom")
        XCTAssertLessThanOrEqual(inputFrame.maxY, safe.frame.maxY - safe.bottom, "The composer input must clear the home indicator")
        XCTAssertLessThanOrEqual(content.maxY, safe.frame.maxY - safe.bottom, "The last item must remain clear of the home indicator")
    }

    /// Device Hub supplies the event; sample the same app/window/scene/display on both sides.
    static func verifySideToTopTransition(_ app: XCUIApplication, testCase: XCTestCase) throws {
        let before = try XCTUnwrap(NavigationUITestConditions.observationSnapshot(app, testCase: testCase, attachmentName: "side-indicator"))
        let baseline = try XCTUnwrap(IndicatorPlacementSample(before), "Start with a committed native side indicator and side rail")
        guard baseline.vertical else { XCTFail("Begin with the system indicator on a side"); return }
        let tab = try NavigationUITestConditions.navigationAction(app, "navigation-tab-overview")
        XCTAssertGreaterThan(tab.toolbar.frame.height, tab.toolbar.frame.width)
        XCTAssertTrue(tab.control.isSelected)
        XCTAssertTrue(UITestConditions.element(app, "overview-screen").exists)
        XCTAssertTrue(tab.control.isHittable)
        let readyAt = Date().timeIntervalSince1970 * 1000
        print("OROT_TOP_INDICATOR_SIDE_READY atMs=\(readyAt)")
        let marker = UITestConditions.element(app, "navigation-test-observation")
        var after: [String: Any]?
        let placed = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            guard marker.exists,
                  let report = try? JSONSerialization.jsonObject(with: Data(UITestConditions.text(marker).utf8)) as? [String: Any],
                  let sample = IndicatorPlacementSample(report), sample.isFreshTop(after: baseline, readyAt: readyAt)
            else { return false }
            after = report
            return true
        }, object: nil)
        guard UITestConditions.wait(for: [placed], on: [marker]) == .completed, let after else {
            XCTFail("Device Hub did not produce a fresh UIKit top indicator with committed bottom navigation")
            return
        }
        let top = try XCTUnwrap(IndicatorPlacementSample(after))
        let attachment = try XCTAttachment(data: JSONSerialization.data(withJSONObject: after), uniformTypeIdentifier: "public.json")
        attachment.name = "top-indicator-after-transition"
        attachment.lifetime = .keepAlways
        testCase.add(attachment)
        XCTAssertEqual(top.owner, baseline.owner, "The same UIKit window, scene and display must report both placements")
        XCTAssertTrue(NavigationCurrentRouteObservation.hasSameMountedRoot(before: before, after: after),
                      "The indicator must move while the same Overview mount and route stay active")
        XCTAssertTrue(try NavigationUITestConditions.navigationAction(app, "navigation-tab-overview").control.isSelected)
        XCTAssertTrue(UITestConditions.element(app, "overview-screen").exists)
        // Record real reflow without assuming width and orientation stayed constant.
        XCTContext.runActivity(named: "Indicator transition: sameWidth=\(top.width == baseline.width), sameOrientation=\(top.orientation == baseline.orientation)") { _ in }
        try verifyTopIndicatorBottomNavigation(app, testCase: testCase, captured: after)
    }

    /// Pair the owning window's actual status-bar payload with measured bottom controls.
    static func verifyTopIndicatorBottomNavigation(_ app: XCUIApplication, testCase: XCTestCase, captured: [String: Any]? = nil) throws {
        let report = try XCTUnwrap(captured ?? NavigationUITestConditions.observationSnapshot(app, testCase: testCase, attachmentName: "top-indicator-bottom-navigation"))
        let geometry = try XCTUnwrap(IndicatorPlacementSample.committedGeometry(report), "The active context must consume the same native window sample")
        let (native, shared) = (geometry.native, geometry.shared)
        let window = try geometryRect(native["windowBounds"])
        let currentUIKit = try XCTUnwrap(report["windowGeometry"] as? [String: Any])
        XCTAssertEqual(window, try geometryRect(currentUIKit["windowBounds"]), "A previous window cannot prove the current navigation layout")
        XCTAssertEqual(currentUIKit["hasVerticalIndicator"] as? Bool, false, "A cached top-band event cannot pass after the current scene moves the system indicator to a side")
        let top = try geometryRect(native["systemTopBarFrame"])
        XCTAssertEqual(shared["systemIndicatorAtTop"] as? Bool, true)
        XCTAssertEqual(shared["side"] as? String, "bottom")
        let sharedWindow = try geometryRect(shared["windowFrame"])
        let available = try geometryRect(shared["availableContentFrame"])
        let viewport = try geometryRect(shared["viewportFrame"])
        let insets = try XCTUnwrap(native["safeAreaInsets"] as? [String: Double])
        let safeRight = try window.maxX - CGFloat(XCTUnwrap(insets["right"]))
        XCTAssertEqual(sharedWindow.minX, window.minX, accuracy: 1)
        XCTAssertEqual(sharedWindow.minY, window.minY, accuracy: 1)
        XCTAssertEqual(sharedWindow.width, window.width, accuracy: 1)
        XCTAssertEqual(sharedWindow.height, window.height, accuracy: 1)
        XCTAssertTrue(window.insetBy(dx: -1, dy: -1).contains(top))
        XCTAssertEqual(top.minY, window.minY, accuracy: 1)
        XCTAssertGreaterThan(top.width, top.height)
        XCTAssertLessThanOrEqual(top.minX, window.midX)
        XCTAssertGreaterThanOrEqual(top.maxX, window.midX)
        XCTAssertGreaterThanOrEqual(available.minY, top.maxY - 1)
        XCTAssertEqual(available.maxX, min(viewport.maxX, safeRight), accuracy: 1, "Do not reserve a side rail in the top-indicator layout")

        let viewportID = "navigation-visible-viewport"
        let contentID = "navigation-content-region"
        let owner = try FormWindowOwnership.resolveStage(app, observed: nil, required: [viewportID, contentID])
        let screenWindow = owner.frame
        XCTAssertEqual(screenWindow.width, window.width, accuracy: 1)
        XCTAssertEqual(screenWindow.height, window.height, accuracy: 1)
        // The native geometry is window-relative; XCUI frames are in screen coordinates.
        let dx = screenWindow.minX - window.minX
        let dy = screenWindow.minY - window.minY
        let content = owner.descendants(matching: .any).matching(identifier: contentID).element.frame
        XCTAssertFalse(content.isEmpty)
        XCTAssertEqual(content.minX, available.minX + dx, accuracy: 1)
        XCTAssertEqual(content.maxX, available.maxX + dx, accuracy: 1, "Rendered content must reach the trailing safe edge")
        XCTAssertGreaterThanOrEqual(content.minY, top.maxY + dy - 1)
        let tab = try NavigationUITestConditions.navigationAction(app, "navigation-tab-overview")
        let toolbar = tab.toolbar.frame
        XCTAssertTrue(screenWindow.insetBy(dx: -1, dy: -1).contains(toolbar))
        XCTAssertGreaterThan(toolbar.width, toolbar.height)
        XCTAssertGreaterThan(toolbar.midY, screenWindow.midY)
        XCTAssertTrue(tab.control.isHittable)
    }

    private static func geometryRect(_ value: Any?) throws -> CGRect {
        let fields = try XCTUnwrap(value as? [String: Double], "Missing native geometry rectangle")
        let frame = try CGRect(x: XCTUnwrap(fields["x"]), y: XCTUnwrap(fields["y"]),
                               width: XCTUnwrap(fields["width"]), height: XCTUnwrap(fields["height"]))
        XCTAssertTrue(FormScrollGeometry.valid(frame))
        return frame
    }
}

/// A receipt pairs fresh UIKit geometry with the subsequent committed React layout.
private struct IndicatorPlacementSample {
    let owner: [String]
    let readAt: Double
    let eventAt: Double
    let width: Double
    let orientation: Int
    let vertical: Bool

    init?(_ report: [String: Any]) {
        guard let geometry = Self.committedGeometry(report),
              let ui = report["windowGeometry"] as? [String: Any], let dock = ui["dockControls"] as? [String: Any],
              let observer = report["observerID"] as? String, let window = dock["windowID"] as? String,
              let scene = dock["sceneID"] as? String, let screen = dock["screenID"] as? String,
              let readAt = ui["sampleEndedAtMs"] as? Double, let eventAt = geometry.event["receivedAtMs"] as? Double, readAt >= eventAt,
              let orientation = ui["sceneOrientation"] as? Int, orientation != 0,
              let bounds = ui["windowBounds"] as? [String: Double], let width = bounds["width"],
              bounds == geometry.native["windowBounds"] as? [String: Double],
              let vertical = ui["hasVerticalIndicator"] as? Bool, let side = geometry.shared["side"] as? String
        else { return nil }
        let expectedSides = vertical ? ["left", "right"] : ["bottom"]
        let hasTopBand = geometry.native["systemTopBarFrame"] != nil
        guard expectedSides.contains(side), hasTopBand != vertical else { return nil }
        owner = [observer, window, scene, screen]
        self.readAt = readAt
        self.eventAt = eventAt
        self.orientation = orientation
        self.width = width
        self.vertical = vertical
    }

    func isFreshTop(after baseline: Self, readyAt: Double) -> Bool {
        baseline.vertical && !vertical && eventAt > max(baseline.readAt, readyAt)
    }

    static func committedGeometry(_ report: [String: Any]) -> (event: [String: Any], native: [String: Any], shared: [String: Any])? {
        guard let events = report["lifecycle"] as? [[String: Any]],
              let index = events.lastIndex(where: { $0["event"] as? String == "window-geometry" }),
              let normalized = events[index]["normalizedSnapshot"] as? String
        else { return nil }
        let later = events.dropFirst(index + 1)
        guard let context = later.last(where: { $0["event"] as? String == "window-geometry-context" }),
              context["normalizedSnapshot"] as? String == normalized,
              let frame = later.last(where: { $0["event"] as? String == "navigation-content-frame" }),
              let native = payload(events[index]["nativePayload"]), let shared = payload(frame["frame"])
        else { return nil }
        return (events[index], native, shared)
    }

    private static func payload(_ value: Any?) -> [String: Any]? {
        guard let text = value as? String else { return nil }
        return (try? JSONSerialization.jsonObject(with: Data(text.utf8))) as? [String: Any]
    }
}
