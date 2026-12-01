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
        let finalAction = UITestConditions.element(app, "overview-artifact-health-summary-create")
        XCTAssertTrue(finalAction.exists)
        let finalActionFrame = finalAction.frame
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
            "longHomeContent": content, "finalHomeAction": finalActionFrame,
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
        XCTAssertFalse(finalActionFrame.isEmpty)
        XCTAssertTrue(scroll.insetBy(dx: -1, dy: -1).contains(finalActionFrame), "The final Home action must fit above the dock")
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
}
