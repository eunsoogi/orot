import XCTest

/// Keep Home's metric-card reveal separate from activation and checkbox state changes.
@MainActor
enum OverviewMetricScrollUITestConditions {
    /// A card is a plain container without an accessible element of its own, so native hit testing needs a real element
    /// in it: the Sleep card's heading summary, or the heart reading beside the point where a finger holds the body.
    private static func touchTarget(of card: XCUIElement, reading: (any XCUIElementSnapshot)?, in app: XCUIApplication) -> XCUIElement? {
        guard card.identifier == "overview-heart-panel" else { return UITestConditions.element(app, "overview-metric-summary-sleep") }
        guard let reading else { return nil }
        return app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", reading.label))
            .allElementsBoundByIndex.first { FormScrollGeometry.stableStageFrame($0.frame, reading.frame) }
    }

    /// Containment proves placement only; also require a clear body point and a target that wins native hit testing in the card.
    private static func assertTouchTargets(of card: XCUIElement, in app: XCUIApplication, viewport: CGRect) {
        let cardFrame = card.frame
        let body = (try? app.snapshot()).flatMap { OverviewCardTouchPoint.resolve(card: card.identifier, in: viewport, of: $0) }
        let target = touchTarget(of: card, reading: body?.reading, in: app)
        let reachable = body != nil && target.map {
            $0.exists && $0.isHittable && cardFrame.insetBy(dx: -1, dy: -1).contains($0.frame)
        } == true
        let overlays = OverviewCardTouchPoint.overlayIdentifiers
        let state = ([card] + [target].compactMap(\.self) + overlays.map { UITestConditions.element(app, $0) }).map {
            $0.exists ? "\($0.identifier.isEmpty ? $0.label : $0.identifier) frame=\($0.frame) hittable=\($0.isHittable)" : "missing"
        }.joined(separator: "\n")
        let observation = "viewport=\(viewport)\nbody point=\(String(describing: body?.point))\n\(state)"
        XCTContext.runActivity(named: "Home card hit testing: \(card.identifier)") { activity in
            let details = XCTAttachment(string: observation)
            details.name = "\(card.identifier)-hit-testing"
            details.lifetime = .keepAlways
            activity.add(details)
            guard !reachable else { return }
            let screenshot = XCTAttachment(screenshot: app.screenshot())
            screenshot.name = "\(card.identifier)-not-hittable"
            screenshot.lifetime = .keepAlways
            activity.add(screenshot)
        }
        XCTAssertTrue(reachable, observation)
    }

    /// Reveal a Home card with the Home scroll instead of tapping through navigation, then require its body to take a touch.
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
            // On an open Duo the app element swaps its sides and its coordinates get no touch, so measure and touch the window.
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
            let applicationFrame = windowFrame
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
            // Keep full-card containment when it fits. A taller card must show its full-width top band and heading instead.
            let exceedsViewportHeight = cardFrame.height > geometry.viewport.height + containmentTolerance
            let summary = UITestConditions.element(app, "overview-metric-summary-sleep")
            let band = CGRect(x: cardFrame.minX, y: cardFrame.minY, width: cardFrame.width, height: 44)
            let target = !exceedsViewportHeight ? cardFrame
                : card.identifier != "overview-heart-panel" && summary.exists ? band.union(summary.frame) : band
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
            let origin = window.coordinate(withNormalizedOffset: .zero)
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

            let applicationFrame = app.windows.firstMatch.frame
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
            let origin = app.windows.firstMatch.coordinate(withNormalizedOffset: .zero)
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
