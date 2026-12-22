import XCTest

/// Keep Home's metric-card reveal separate from activation and checkbox state changes.
@MainActor
enum OverviewMetricScrollUITestConditions {
    /// A card is a plain container without an accessible element of its own, and an empty reading leaves nothing under
    /// its centre. Touch reaches its heading summary and reorder grip, which stay together at the top of every card.
    private static func touchTargets(of card: XCUIElement, in app: XCUIApplication) -> [XCUIElement] {
        let identifiers = card.identifier == "overview-heart-panel"
            ? ["overview-widget-drag-heartRate"]
            : ["overview-metric-summary-sleep", "overview-widget-drag-sleep"]
        return identifiers.map { UITestConditions.element(app, $0) }
    }

    /// Containment proves placement only; also require each touch target to win native hit testing inside its card.
    private static func assertTouchTargets(of card: XCUIElement, in app: XCUIApplication, viewport: CGRect) {
        let cardFrame = card.frame
        let targets = touchTargets(of: card, in: app)
        let reachable = targets.allSatisfy {
            $0.exists && $0.isHittable && cardFrame.insetBy(dx: -1, dy: -1).contains($0.frame)
        }
        let overlays = ["conversation-floating-composer-overlay", "assistant-floating-identity", "navigation-action-bar-overlay"]
        let state = ([card] + targets + overlays.map { UITestConditions.element(app, $0) }).map {
            $0.exists ? "\($0.identifier) frame=\($0.frame) hittable=\($0.isHittable)" : "missing"
        }.joined(separator: "\n")
        XCTContext.runActivity(named: "Home card hit testing: \(card.identifier)") { activity in
            let details = XCTAttachment(string: "viewport=\(viewport)\n\(state)")
            details.name = "\(card.identifier)-hit-testing"
            details.lifetime = .keepAlways
            activity.add(details)
            guard !reachable else { return }
            let screenshot = XCTAttachment(screenshot: app.screenshot())
            screenshot.name = "\(card.identifier)-not-hittable"
            screenshot.lifetime = .keepAlways
            activity.add(screenshot)
        }
        XCTAssertTrue(reachable, state)
    }

    /// Reveal a Home card with the Home scroll instead of tapping through navigation, then require its touch targets.
    static func revealCard(
        _ card: XCUIElement,
        in app: XCUIApplication,
        homeScroll: XCUIElement,
        navigationOcclusion: XCUIElement,
    ) {
        XCTAssertEqual(homeScroll.identifier, "navigation-route-scroll")
        let scrollView = homeScroll.scrollViews.firstMatch
        XCTAssertTrue(UITestConditions.exists(scrollView))
        let containmentTolerance: CGFloat = 0.001

        // Largest text and landscape leave a short viewport above the composer, so use the shared form reveal's budget.
        for attempt in 0 ... 16 {
            let applicationFrame = app.frame
            let window = app.windows.firstMatch
            guard window.exists else {
                XCTFail("The Home metric has no app window")
                return
            }
            guard navigationOcclusion.exists else {
                XCTFail("The Home metric has no active navigation occlusion")
                return
            }
            let windowFrame = window.frame
            let routeFrame = homeScroll.frame
            let scrollFrame = scrollView.frame
            let navigationFrame = navigationOcclusion.frame
            // Home also floats the conversation composer above the tab bar; reuse the form boundary that excludes it.
            let usableFrame = OverviewMetricScrollGeometry.unobscuredViewport(
                application: applicationFrame,
                window: windowFrame,
                route: routeFrame,
                scroll: scrollFrame,
                navigationOcclusion: navigationFrame,
            ).map { FormUITestConditions.unobstructedScrollFrame($0, target: card.exists ? card.frame : nil, in: app) }
            guard let usableFrame,
                  let geometry = FormScrollGeometry(application: applicationFrame, scroll: usableFrame, keyboard: nil)
            else {
                XCTFail(
                    "The Home metric has no finite unobscured viewport: app=\(applicationFrame), " +
                        "window=\(windowFrame), route=\(routeFrame), scroll=\(scrollFrame), " +
                        "navigation=\(navigationFrame)",
                )
                return
            }
            guard card.exists else {
                XCTFail("The Home metric card is missing: \(card.identifier)")
                return
            }
            let cardFrame = card.frame
            guard FormScrollGeometry.valid(cardFrame) else {
                XCTFail("The Home metric card has no finite frame: \(card.identifier)")
                return
            }
            // Keep full-card containment when it fits. A taller card must show all of its touch targets instead.
            let exceedsViewportHeight = cardFrame.height > geometry.viewport.height + containmentTolerance
            let target = exceedsViewportHeight
                ? touchTargets(of: card, in: app).filter(\.exists).map(\.frame).reduce(CGRect.null) { $0.union($1) }
                : cardFrame
            guard FormScrollGeometry.valid(target) else {
                XCTFail("The Home metric card has no measured touch target: \(card.identifier)")
                return
            }
            if OverviewMetricScrollGeometry.contains(target, in: geometry.viewport) {
                assertTouchTargets(of: card, in: app, viewport: geometry.viewport)
                return
            }
            guard attempt < 16 else { break }

            guard let horizontalPosition = geometry.horizontalPosition(outside: cardFrame) else {
                XCTFail("The Home metric has no measured scroll corridor outside \(card.identifier)")
                return
            }
            let towardTop = target.minY < geometry.viewport.minY
            guard let gesture = FormDragStart.clear(geometry.gesture(
                target: target,
                towardTop: towardTop,
                horizontalPosition: horizontalPosition,
                maximumScrollFraction: 0.7,
            ), in: geometry, of: try? app.snapshot(), outside: cardFrame) else {
                XCTFail("The Home metric has no measured drag start outside \(card.identifier) and the floating assistant")
                return
            }

            // Anchor both touch points to the app window and keep the bounded drag outside the card.
            let origin = app.coordinate(withNormalizedOffset: .zero)
            let start = origin.withOffset(gesture.start)
            let end = origin.withOffset(gesture.end)
            start.press(forDuration: 0.05, thenDragTo: end, withVelocity: .slow, thenHoldForDuration: 0)
        }

        assertTouchTargets(of: card, in: app, viewport: .null)
        XCTFail("The Home metric card did not become reachable inside its unobscured scroll viewport: \(card.identifier)")
    }

    /// Keep native card hit testing, Home selection, measured lane alignment and seven-date readability together.
    static func revealAndCaptureCards(
        in app: XCUIApplication,
        homeScroll: XCUIElement,
        navigation: NavigationUITestConditions.NavigationAction,
        testCase: XCTestCase,
    ) {
        for identifier in ["overview-metric-sleep", "overview-heart-panel"] {
            let card = UITestConditions.element(app, identifier)
            XCTAssertTrue(card.waitForAppearance())
            revealCard(card, in: app, homeScroll: homeScroll, navigationOcclusion: navigation.toolbar)
            OverviewSleepCardUITestConditions.captureCard(card, in: app, testCase: testCase)
            if navigation.toolbar.frame.height > navigation.toolbar.frame.width {
                XCTAssertLessThanOrEqual(card.frame.maxX, navigation.toolbar.frame.minX + 1, identifier)
            }
        }
    }

    static func toggleCheckboxAndAssertState(
        _ app: XCUIApplication,
        identifier: String,
        in homeScroll: XCUIElement,
        minimumHitHeight: CGFloat = 44,
    ) {
        let checkbox = UITestConditions.element(app, identifier)
        scrollTo(checkbox, in: app, homeScroll: homeScroll)
        UITestConditions.toggleCheckboxAndAssertState(checkbox, minimumHitHeight: minimumHitHeight)
    }

    private static func scrollTo(
        _ target: XCUIElement,
        in app: XCUIApplication,
        homeScroll: XCUIElement,
    ) {
        XCTAssertEqual(homeScroll.identifier, "navigation-route-scroll")
        let scrollView = homeScroll.scrollViews.firstMatch
        XCTAssertTrue(UITestConditions.exists(scrollView))
        // Checkboxes can be virtualized; compare state whenever the target remains observable.
        let initialChecked = target.exists ? UITestConditions.checkboxIsChecked(target) : nil

        for _ in 0 ..< 8 {
            let targetExists = target.exists
            let targetFrame = targetExists ? target.frame : nil
            let targetHittable = targetExists && target.isHittable
            if targetExists, targetHittable {
                return
            }

            let applicationFrame = app.frame
            let scrollFrame = scrollView.frame
            guard let geometry = FormScrollGeometry.current(
                application: applicationFrame,
                scroll: scrollFrame,
                keyboard: nil,
                input: nil,
                referenceSize: nil,
            ) else {
                XCTFail("The Home metric has no finite visible scroll viewport")
                return
            }

            let towardTop = targetFrame.map { $0.midY < geometry.viewport.midY } ?? false
            let horizontalPosition: CGFloat
            if let targetFrame {
                guard let outsideTarget = geometry.horizontalPosition(outside: targetFrame) else {
                    XCTFail("The Home metric has no measured scroll corridor outside its hit target")
                    return
                }
                horizontalPosition = outsideTarget
            } else {
                horizontalPosition = 0.5
            }
            guard let gesture = FormDragStart.clear(geometry.gesture(
                target: targetFrame,
                towardTop: towardTop,
                horizontalPosition: horizontalPosition,
            ), in: geometry, of: try? app.snapshot(), outside: targetFrame) else {
                XCTFail("The Home metric has no measured drag start outside its hit target and the floating assistant")
                return
            }

            // Keep checkbox reveal on its existing Home scroll path and preserve its state during the drag.
            let origin = app.coordinate(withNormalizedOffset: .zero)
            let start = origin.withOffset(gesture.start)
            let end = origin.withOffset(gesture.end)
            start.press(forDuration: 0.05, thenDragTo: end, withVelocity: .slow, thenHoldForDuration: 0)

            let afterExists = target.exists
            let afterChecked = afterExists ? UITestConditions.checkboxIsChecked(target) : nil
            if let initialChecked, let afterChecked {
                XCTAssertEqual(
                    afterChecked,
                    initialChecked,
                    "A measured Home scroll must preserve checkbox state before activation",
                )
            }
        }

        XCTAssertTrue(target.exists && target.isHittable, target.debugDescription)
    }
}
