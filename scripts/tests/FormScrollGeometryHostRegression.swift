import CoreGraphics
import Foundation

private func expect(_ condition: Bool, _ message: String) {
    if !condition {
        fatalError("FormScrollGeometryHostRegression failed: \(message)")
    }
    print("ok - \(message)")
}

/// Verifies FormScrollGeometry's floating composer occlusion boundary, self-exclusion,
/// invalid/absent overlay preservation, and shifted-window coordinates on macOS host.
@main
enum FormScrollGeometryHostRegression {
    static func main() {
        let app = CGRect(x: 0, y: 0, width: 402, height: 874)
        let scroll = CGRect(x: 0, y: 62, width: 402, height: 778)
        let tabBarButton = CGRect(x: 25, y: 784, width: 353, height: 90)
        let composerOverlay = CGRect(x: 0, y: 718, width: 402, height: 156)
        let workoutRow = CGRect(x: 20, y: 726, width: 362, height: 44)
        let composerInput = CGRect(x: 20, y: 732, width: 310, height: 40)

        // Baseline without floating composer: only the tab bar boundary (y=784) applies.
        let tabOnly = FormScrollGeometry.unobstructedScrollFrame(scroll, target: workoutRow, controls: [tabBarButton])
        expect(tabOnly.maxY == 784, "tab bar alone leaves viewport maxY at 784")
        if let tabGeometry = FormScrollGeometry(application: app, scroll: tabOnly, keyboard: nil) {
            expect(tabGeometry.contains(workoutRow), "workout row below y=718 was previously treated as visible without composer occlusion")
        } else {
            fatalError("expected valid tab-only geometry")
        }

        // With floating composer above the tab bar: unobstructedScrollFrame subtracts composerOverlay (y=718).
        for origin in [CGPoint.zero, CGPoint(x: 11, y: 23)] {
            let shiftedApp = app.offsetBy(dx: origin.x, dy: origin.y)
            let shiftedScroll = scroll.offsetBy(dx: origin.x, dy: origin.y)
            let shiftedTab = tabBarButton.offsetBy(dx: origin.x, dy: origin.y)
            let shiftedComposer = composerOverlay.offsetBy(dx: origin.x, dy: origin.y)
            let shiftedWorkout = workoutRow.offsetBy(dx: origin.x, dy: origin.y)
            let shiftedInput = composerInput.offsetBy(dx: origin.x, dy: origin.y)

            let included = FormScrollGeometry.floatingComposerOcclusion(shiftedComposer, targetIsOverlayOrDescendant: false)
            expect(included == shiftedComposer, "valid composer overlay is included for external scroll targets (origin=\(origin))")

            let unobstructed = FormScrollGeometry.unobstructedScrollFrame(
                shiftedScroll,
                target: shiftedWorkout,
                controls: [shiftedTab] + [included].compactMap(\.self),
            )
            expect(unobstructed.maxY == 718 + origin.y, "composer above tab bar clips unobstructed viewport to y=718 (origin=\(origin))")

            guard let geometry = FormScrollGeometry(application: shiftedApp, scroll: unobstructed, keyboard: nil) else {
                fatalError("expected valid geometry with composer occlusion")
            }
            expect(!geometry.contains(shiftedWorkout), "workout row behind composer is not contained (origin=\(origin))")
            guard let drag = geometry.gesture(target: shiftedWorkout, towardTop: false, horizontalPosition: 0.5) else {
                fatalError("expected valid scroll gesture to reveal workout row")
            }
            expect(drag.end.dy < drag.start.dy, "gesture scrolls upward to lift covered workout row above composer (origin=\(origin))")
            expect(geometry.contains(shiftedWorkout.offsetBy(dx: 0, dy: -60)), "workout row lifted above y=718 is contained (origin=\(origin))")

            // Self-exclusion: targeting the composer overlay itself or a descendant inside it excludes the overlay.
            let excludedSelf = FormScrollGeometry.floatingComposerOcclusion(shiftedComposer, targetIsOverlayOrDescendant: true)
            expect(excludedSelf == nil, "composer overlay does not occlude itself or its descendants (origin=\(origin))")
            let forComposerControl = FormScrollGeometry.unobstructedScrollFrame(
                shiftedScroll,
                target: shiftedInput,
                controls: [shiftedTab] + [excludedSelf].compactMap(\.self),
            )
            expect(forComposerControl.maxY == 784 + origin.y, "self-excluded composer keeps tab bar boundary only (origin=\(origin))")
            guard let composerGeometry = FormScrollGeometry(application: shiftedApp, scroll: forComposerControl, keyboard: nil) else {
                fatalError("expected valid geometry when revealing composer control")
            }
            expect(composerGeometry.contains(shiftedInput), "composer descendant remains contained above tab bar (origin=\(origin))")
        }

        // Screens without a floating composer or with invalid/hidden overlay frames keep existing geometry unchanged.
        expect(FormScrollGeometry.floatingComposerOcclusion(nil, targetIsOverlayOrDescendant: false) == nil, "absent composer returns nil")
        let invalidFrames: [CGRect] = [
            .zero,
            .null,
            .infinite,
            CGRect(x: 0, y: 718, width: 0, height: 156),
            CGRect(x: 0, y: 718, width: 402, height: -10),
            CGRect(x: CGFloat.nan, y: 718, width: 402, height: 156),
            CGRect(x: 0, y: CGFloat.greatestFiniteMagnitude, width: 402, height: CGFloat.greatestFiniteMagnitude),
        ]
        for frame in invalidFrames {
            expect(FormScrollGeometry.floatingComposerOcclusion(frame, targetIsOverlayOrDescendant: false) == nil, "invalid composer frame \(frame) is ignored")
        }
        let unchanged = FormScrollGeometry.unobstructedScrollFrame(
            scroll,
            target: workoutRow,
            controls: [tabBarButton] + [FormScrollGeometry.floatingComposerOcclusion(.zero, targetIsOverlayOrDescendant: false)].compactMap(\.self),
        )
        expect(unchanged == tabOnly, "invalid or absent composer leaves unobstructed scroll frame unchanged")

        // Side-rail layout (no bottom navigation-action-bar-overlay): composer alone still clips bottom scroll area.
        let sideRailControls = [FormScrollGeometry.floatingComposerOcclusion(composerOverlay, targetIsOverlayOrDescendant: false)].compactMap(\.self)
        let sideRailSafe = FormScrollGeometry.unobstructedScrollFrame(scroll, target: workoutRow, controls: sideRailControls)
        expect(sideRailSafe.maxY == 718, "composer overlay clips scroll viewport even without a bottom navigation bar")

        // Navigation control containment: settled tab fits inside backdrop; transient SpringBoard animation offset is rejected.
        let backdrop = CGRect(x: 116, y: 798, width: 170, height: 52)
        let overviewTab = CGRect(x: 116, y: 798, width: 54, height: 52)
        expect(FormScrollGeometry.containsNavigationControl(overviewTab, in: backdrop), "settled overview tab fits inside root glass backdrop")
        expect(FormScrollGeometry.containsNavigationControl(overviewTab.offsetBy(dx: -1, dy: 1), in: backdrop), "1-point tolerance accepts sub-point AX rounding")
        expect(!FormScrollGeometry.containsNavigationControl(overviewTab.offsetBy(dx: 0, dy: 2.5), in: backdrop), "shifted frame during foreground animation is rejected until settled")
        expect(!FormScrollGeometry.containsNavigationControl(CGRect(x: 116, y: 798, width: 43, height: 52), in: backdrop), "navigation control narrower than 44pt is rejected")
        expect(!FormScrollGeometry.containsNavigationControl(CGRect(x: 116, y: 798, width: 54, height: 43), in: backdrop), "navigation control shorter than 44pt is rejected")
        expect(!FormScrollGeometry.containsNavigationControl(.zero, in: backdrop), "zero control frame is rejected")
        expect(!FormScrollGeometry.containsNavigationControl(overviewTab, in: .zero), "zero backdrop frame is rejected")
        verifyFloatingIdentity()
        verifyDetachedNavigation()
        verifyPreparedQuestionReveal()
    }

    /// The compact tab bar floats inside the safe area, so none of its edges meets the scroll viewport.
    private static func verifyDetachedNavigation() {
        for origin in [CGPoint.zero, CGPoint(x: 11, y: 23)] {
            func moved(_ rect: CGRect) -> CGRect {
                rect.offsetBy(dx: origin.x, dy: origin.y)
            }
            func viewport(_ size: CGSize, top: CGFloat, navigation: CGRect) -> CGRect? {
                let app = moved(CGRect(origin: .zero, size: size))
                let scroll = moved(CGRect(x: 0, y: top, width: size.width, height: size.height - top))
                return OverviewMetricScrollGeometry.unobscuredViewport(application: app, window: app, route: scroll, scroll: scroll, navigationOcclusion: moved(navigation))
            }
            let portrait = CGSize(width: 402, height: 874)
            let landscape = CGSize(width: 874, height: 402)
            expect(viewport(portrait, top: 62, navigation: CGRect(x: 116, y: 798, width: 170, height: 52)) == moved(CGRect(x: 0, y: 62, width: 402, height: 736)), "observed floating tab bar trims only the band below its top (origin=\(origin))")
            expect(viewport(portrait, top: 62, navigation: CGRect(x: 116, y: 80, width: 170, height: 52)) == moved(CGRect(x: 0, y: 132, width: 402, height: 742)), "floating top bar trims only the band above its bottom (origin=\(origin))")
            expect(viewport(landscape, top: 0, navigation: CGRect(x: 806, y: 116, width: 48, height: 170)) == moved(CGRect(x: 0, y: 0, width: 806, height: 402)), "floating trailing rail trims only its own lane (origin=\(origin))")
            expect(viewport(landscape, top: 0, navigation: CGRect(x: 20, y: 116, width: 48, height: 170)) == moved(CGRect(x: 68, y: 0, width: 806, height: 402)), "floating leading rail trims only its own lane (origin=\(origin))")
            // An overlay away from every edge leaves no single usable rectangle and stays rejected.
            expect(viewport(portrait, top: 62, navigation: CGRect(x: 116, y: 440, width: 170, height: 52)) == nil, "central bar is rejected (origin=\(origin))")
            expect(viewport(landscape, top: 0, navigation: CGRect(x: 400, y: 116, width: 48, height: 170)) == nil, "central rail is rejected (origin=\(origin))")
            expect(viewport(portrait, top: 62, navigation: CGRect(x: 180, y: 806, width: 44, height: 44)) == nil, "square overlay has no navigation axis (origin=\(origin))")
            expect(viewport(portrait, top: 62, navigation: CGRect(x: 0, y: 784, width: 402, height: 90)) == moved(CGRect(x: 0, y: 62, width: 402, height: 722)), "edge-aligned bar keeps its existing boundary (origin=\(origin))")
        }
    }

    /// At the largest text size the prepare action starts below the composer field, and the content can scroll 378 points.
    private static func verifyPreparedQuestionReveal() {
        let app = CGRect(x: 0, y: 0, width: 402, height: 874)
        let history = CGRect(x: 0, y: 62, width: 402, height: 812)
        let composer = CGRect(x: 0, y: 536, width: 402, height: 338)
        var target = CGRect(x: 20, y: 669.3, width: 362, height: 181.3)
        let usable = FormScrollGeometry.unobstructedScrollFrame(history, target: target, controls: [composer])
        guard let geometry = FormScrollGeometry(application: app, scroll: usable, keyboard: nil) else { fatalError("expected valid history geometry") }
        var remainingScroll: CGFloat = 378
        var drags = 0
        while !geometry.contains(target), drags < 16 {
            guard let drag = geometry.gesture(target: target, towardTop: false, horizontalPosition: 0.03) else { fatalError("expected history gesture") }
            expect(max(drag.start.dy, drag.end.dy) < composer.minY, "history drag \(drags + 1) stays off the composer's own scrollable input")
            let distance = min(drag.start.dy - drag.end.dy - 10, remainingScroll)
            target.origin.y -= distance
            remainingScroll -= distance
            drags += 1
        }
        expect(geometry.contains(target) && drags <= 3, "prepare action clears the composer within its real scroll range (drags=\(drags))")
    }

    /// Frames observed on a 402 x 874 point screen after Overview scrolled its heart panel above the composer.
    private static func verifyFloatingIdentity() {
        let identity = CGRect(x: 153, y: 62, width: 96, height: 100)
        let retry = CGRect(x: 20, y: 100.33, width: 362, height: 48)
        let controls = [CGRect(x: 116, y: 798, width: 54, height: 52), CGRect(x: 0, y: 718, width: 402, height: 156)]
        for origin in [CGPoint.zero, CGPoint(x: 11, y: 23)] {
            func moved(_ rect: CGRect) -> CGRect {
                rect.offsetBy(dx: origin.x, dy: origin.y)
            }
            let app = moved(CGRect(x: 0, y: 0, width: 402, height: 874))
            let base = FormScrollGeometry.unobstructedScrollFrame(moved(CGRect(x: 0, y: 62, width: 402, height: 812)), target: moved(retry), controls: controls.map(moved))
            func usable(_ target: CGRect, belongs: Bool = false) -> CGRect {
                FormScrollGeometry.scrollFrame(base, below: moved(identity), for: target, targetBelongsToIdentity: belongs)
            }
            func geometry(_ target: CGRect) -> FormScrollGeometry {
                guard let result = FormScrollGeometry(application: app, scroll: usable(target), keyboard: nil) else { fatalError("expected valid identity geometry") }
                return result
            }
            expect(moved(identity).contains(CGPoint(x: moved(retry).midX, y: moved(retry).midY)), "identity covers the Retry tap point (origin=\(origin))")
            expect(FormScrollGeometry(application: app, scroll: base, keyboard: nil)?.contains(moved(retry)) == true, "bottom exclusions alone treat the covered Retry as revealed (origin=\(origin))")
            expect(!geometry(moved(retry)).contains(moved(retry)), "Retry under the identity is not revealed (origin=\(origin))")

            // UIKit consumes about ten points of a drag before content moves.
            var target = moved(retry)
            var drags = 0
            while !geometry(target).contains(target), drags < 16 {
                guard let drag = geometry(target).gesture(target: target, towardTop: false, horizontalPosition: 0.5) else { fatalError("expected identity gesture") }
                expect(drag.end.dy > drag.start.dy, "covered target moves down the screen (origin=\(origin), drag=\(drags + 1))")
                let start = CGPoint(x: drag.start.dx + app.minX, y: drag.start.dy + app.minY)
                expect(!moved(identity).contains(start), "drag starts outside the identity (origin=\(origin), drag=\(drags + 1))")
                target.origin.y += drag.end.dy - drag.start.dy - 10
                drags += 1
            }
            expect(drags <= 3 && target.minY >= moved(identity).maxY, "Retry clears the identity within the gesture budget (origin=\(origin), drags=\(drags))")
            expect(usable(target) == base, "a cleared target gets the full viewport back (origin=\(origin))")

            expect(usable(moved(CGRect(x: 169, y: 70, width: 64, height: 44)), belongs: true) == base, "identity does not occlude itself or its descendants (origin=\(origin))")
            expect(usable(moved(CGRect(x: 20, y: 100, width: 133, height: 48))) == base, "target beside the identity keeps the viewport (origin=\(origin))")
            expect(usable(moved(CGRect(x: 249, y: 100, width: 133, height: 48))) == base, "target on the other side keeps the viewport (origin=\(origin))")
            expect(usable(moved(CGRect(x: 20, y: 162, width: 362, height: 48))) == base, "target touching the lower edge is not covered (origin=\(origin))")
            expect(usable(moved(CGRect(x: 20, y: 62, width: 362, height: 556))).minY == moved(identity).maxY, "target that just fits underneath is moved (origin=\(origin))")
            expect(usable(moved(CGRect(x: 20, y: 62, width: 362, height: 600))) == base, "target too tall to fit underneath keeps its reachable viewport (origin=\(origin))")
            for absent in [CGRect.zero, .null, .infinite, CGRect(x: CGFloat.nan, y: 62, width: 96, height: 100)] {
                expect(FormScrollGeometry.scrollFrame(base, below: absent, for: moved(retry), targetBelongsToIdentity: false) == base, "absent identity \(absent) changes nothing (origin=\(origin))")
            }
        }
    }
}
