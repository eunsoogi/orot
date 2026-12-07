@testable import Orot
import UIKit
import XCTest

/// Verifies that reduced transparency uses an opaque system surface and restores native material.
enum ComposerGlassSurfaceTestAssertions {
    @MainActor
    static func assertReduceTransparencyFallback() {
        let surface = ComposerGlassSurfaceView()
        surface.updateMaterial(reduceTransparencyEnabled: true)
        XCTAssertNil(surface.effect)
        XCTAssertEqual(surface.backgroundColor, UIColor.secondarySystemBackground)

        surface.updateMaterial(reduceTransparencyEnabled: false)
        XCTAssertEqual(surface.backgroundColor, UIColor.clear)
        if #available(iOS 26.0, *) {
            XCTAssertTrue(surface.effect is UIGlassEffect)
        } else {
            XCTAssertTrue(surface.effect is UIBlurEffect)
        }

        surface.rectangularMaterial = true
        XCTAssertEqual(surface.alpha, 1)
        surface.frame = CGRect(x: 0, y: 0, width: 380, height: 160)
        surface.layoutIfNeeded()
        XCTAssertEqual(surface.layer.cornerRadius, 0)
        XCTAssertFalse(surface.isUserInteractionEnabled)
        XCTAssertFalse(surface.isAccessibilityElement)
        surface.updateMaterial(reduceTransparencyEnabled: false)
        XCTAssertTrue(surface.effect is UIBlurEffect)
        XCTAssertEqual(surface.mask?.frame, surface.bounds)
        XCTAssertEqual(surface.mask?.backgroundColor?.cgColor.alpha ?? 1, 0.82, accuracy: 0.001)
        surface.frame.size.width = 600
        surface.setNeedsLayout()
        surface.layoutIfNeeded()
        XCTAssertEqual(surface.mask?.frame, surface.bounds)
        surface.updateMaterial(reduceTransparencyEnabled: true)
        XCTAssertNil(surface.effect)
        XCTAssertNil(surface.mask)
        XCTAssertEqual(surface.backgroundColor, UIColor.secondarySystemBackground)
        surface.rectangularMaterial = false
        surface.updateMaterial(reduceTransparencyEnabled: false)
        XCTAssertNil(surface.mask)

        let host = UIView(frame: CGRect(x: 0, y: 0, width: 600, height: 240))
        let grid = UIView(frame: host.bounds)
        host.addSubview(grid)
        // High-contrast tiles move under the fixed material; their colors are generated here.
        for index in 0 ..< 8 {
            let tile = UIView(frame: CGRect(x: (index % 4) * 150, y: (index / 4) * 150, width: 150, height: 150))
            tile.backgroundColor = index.isMultiple(of: 2) ? .white : .black
            grid.addSubview(tile)
        }
        host.addSubview(surface)
        surface.taperedMaterialHeight = 118
        surface.solidTaperBottomInset = 40
        surface.updateMaterial(reduceTransparencyEnabled: false)
        surface.frame = CGRect(x: 0, y: 0, width: 600, height: 178)
        surface.setNeedsLayout()
        surface.layoutIfNeeded()
        XCTAssertTrue(surface.effect is UIBlurEffect)
        XCTAssertEqual(surface.layer.cornerRadius, 0)
        guard let gradient = surface.mask?.layer as? CAGradientLayer,
              let stops = gradient.locations?.map(\.doubleValue),
              stops.count == 6,
              let colors = gradient.colors as? [CGColor],
              colors.count == 6
        else {
            return XCTFail("The material must use a progressive alpha mask")
        }
        let safeTop = 60.0
        let taper = 118.0
        let positions = [0.0, safeTop, safeTop + taper * 0.18, safeTop + taper * 0.4, safeTop + taper * 0.72, 178.0]
        for (stop, position) in zip(stops, positions) {
            XCTAssertEqual(stop, position / 178, accuracy: 0.001)
        }
        for (color, alpha) in zip(colors, [CGFloat(1), 1, 0.88, 0.67, 0.34, 0]) {
            XCTAssertEqual(color.alpha, alpha, accuracy: 0.001)
        }
        let firstRowY = safeTop + 66 + 12
        XCTAssertGreaterThan(positions[4], firstRowY)
        XCTAssertEqual(positions[5], firstRowY + 40, accuracy: 0.001)
        // The shared title blur carries no tint or scrim in either appearance.
        for style: UIUserInterfaceStyle in [.light, .dark] {
            surface.overrideUserInterfaceStyle = style
            surface.updateMaterial(reduceTransparencyEnabled: false)
            XCTAssertTrue(surface.effect is UIBlurEffect)
            XCTAssertEqual(surface.backgroundColor, UIColor.clear)
            XCTAssertEqual(surface.contentView.backgroundColor, UIColor.clear)
            XCTAssertEqual(surface.contentView.subviews.count, 0)
        }
        // With the caller's canvas, only a blur and a pull toward that canvas remain:
        // no UIKit tint layer is visible and the backdrop keeps only blur filters.
        let canvas = UIColor { $0.userInterfaceStyle == .dark ? .black : UIColor(white: 0.95, alpha: 1) }
        surface.canvasColor = canvas
        for style: UIUserInterfaceStyle in [.light, .dark] {
            surface.overrideUserInterfaceStyle = style
            surface.updateMaterial(reduceTransparencyEnabled: false)
            surface.layoutIfNeeded()
            let traits = UITraitCollection(userInterfaceStyle: style)
            XCTAssertEqual(surface.contentView.backgroundColor?.resolvedColor(with: traits),
                           canvas.withAlphaComponent(TitleBlurRecipe.canvasPull).resolvedColor(with: traits))
            assertColorlessBlur(surface)
            surface.updateMaterial(reduceTransparencyEnabled: true)
            XCTAssertEqual(surface.backgroundColor?.resolvedColor(with: traits), canvas.resolvedColor(with: traits))
        }
        surface.canvasColor = nil
        surface.overrideUserInterfaceStyle = .unspecified
        grid.frame.origin.y -= 40
        host.layoutIfNeeded()
        XCTAssertEqual(surface.frame, CGRect(x: 0, y: 0, width: 600, height: 178))
        XCTAssertEqual(gradient.locations?.map(\.doubleValue), stops)
        XCTAssertEqual(surface.mask?.frame, surface.bounds)
        surface.updateMaterial(reduceTransparencyEnabled: true)
        XCTAssertNil(surface.effect)
        XCTAssertEqual(surface.backgroundColor, UIColor.secondarySystemBackground)
        XCTAssertEqual(surface.contentView.backgroundColor, UIColor.clear)
        XCTAssertEqual(surface.mask?.frame, surface.bounds)
        let solidPositions = [0.0, safeTop, safeTop + 78 * 0.4, safeTop + 78 * 0.6, safeTop + 78 * 0.83, firstRowY, 178]
        let solidStops = gradient.locations?.map(\.doubleValue) ?? []
        let solidColors = (gradient.colors as? [CGColor]) ?? []
        XCTAssertEqual(solidStops.count, solidPositions.count)
        XCTAssertEqual(solidColors.count, solidPositions.count)
        for (color, alpha) in zip(solidColors, [CGFloat(1), 1, 1, 0.85, 0.45, 0, 0]) {
            XCTAssertEqual(color.alpha, alpha, accuracy: 0.001)
        }
        for (stop, position) in zip(solidStops, solidPositions) {
            XCTAssertEqual(stop, position / 178, accuracy: 0.001)
        }
        // Both profiles are full-width and touch-transparent in the safe area and on tiles.
        for point in [CGPoint(x: 1, y: 30), CGPoint(x: 599, y: 30), CGPoint(x: 10, y: firstRowY + 1)] {
            XCTAssertNil(surface.hitTest(point, with: nil))
        }
        XCTAssertFalse(surface.isAccessibilityElement)
        XCTAssertEqual(surface.mask?.bounds.width, host.bounds.width)
        surface.updateMaterial(reduceTransparencyEnabled: false)
        XCTAssertTrue(surface.effect is UIBlurEffect)
        XCTAssertEqual(gradient.locations?.map(\.doubleValue), stops)
        XCTAssertNil(surface.hitTest(CGPoint(x: 10, y: firstRowY + 1), with: nil))
    }
}

@MainActor
extension ComposerGlassSurfaceTestAssertions {
    /// The title material blurs and adds no tint, on one of three paths: a visible
    /// blur backdrop with no fill or color filter beside it; the app-rendered
    /// fallback leaving out the title host; or, before the material has a window,
    /// an undecided material that draws nothing and keeps its effect.
    static func assertColorlessBlur(_ surface: ComposerGlassSurfaceView, file: StaticString = #filePath, line: UInt = #line) {
        if surface.effect == nil {
            let fallback = surface.contentView.subviews.compactMap { $0 as? AppRenderedTitleBlurView }.first
            XCTAssertNotNil(fallback, "an unrecognized material must use the app-rendered blur", file: file, line: line)
            XCTAssertNotNil(surface.window, "the fallback is chosen only on screen", file: file, line: line)
            XCTAssertTrue(fallback?.resolveExcludedView?() === surface.titleHost,
                          "the fallback leaves out the current title host", file: file, line: line)
            return
        }
        func visible(_ layer: CALayer) -> [CALayer] {
            layer.isHidden ? [] : [layer] + (layer.sublayers ?? []).flatMap(visible)
        }
        func names(_ layer: CALayer) -> [String?] {
            (layer.filters ?? []).map { ($0 as AnyObject).value(forKey: "name") as? String }
        }
        let drawing = surface.subviews.filter { $0 !== surface.contentView }.flatMap { visible($0.layer) }
        let blurs = drawing.contains { names($0).contains { TitleBlurRecipe.isBlurFilter(named: $0) } }
        if !blurs, surface.window == nil {
            XCTAssertTrue(drawing.isEmpty, "an undecided material draws no tint", file: file, line: line)
            XCTAssertFalse(surface.contentView.subviews.contains { $0 is AppRenderedTitleBlurView },
                           "no fallback before the material is on screen", file: file, line: line)
            return
        }
        XCTAssertTrue(blurs, "a blur backdrop must stay visible", file: file, line: line)
        for layer in drawing {
            XCTAssertNil(layer.backgroundColor, "no tint fill may draw", file: file, line: line)
            XCTAssertTrue(names(layer).allSatisfy { TitleBlurRecipe.keepsBackdropFilter(named: $0) },
                          "no color filter may stay", file: file, line: line)
        }
    }
}

/// Exercises actual UIKit controls rather than the JavaScript adapter's event simulation.
enum GlassIconButtonTestAssertions {
    @MainActor
    static func assertNativeControls(in host: UIView) {
        for size: CGFloat in [44, 64] {
            let control = GlassIconButton(frame: CGRect(x: 8, y: 8, width: size, height: size))
            control.symbolName = "waveform"
            control.actionLabel = "합성 음성 버튼"
            control.actionHint = "실제 음성을 시작하지 않는 검사"
            control.actionTestID = "synthetic-native-glass-button"
            var calls = 0
            control.onGlassIconPress = { _ in calls += 1 }
            host.addSubview(control)
            control.layoutIfNeeded()
            XCTAssertEqual(control.bounds.size, CGSize(width: size, height: size))
            XCTAssertEqual(control.alpha, 1)
            XCTAssertEqual(control.accessibilityLabel, "합성 음성 버튼")
            XCTAssertTrue(control.isAccessibilityElement)
            XCTAssertNotNil(control.configuration?.image)
            XCTAssertEqual(control.configuration?.cornerStyle, .capsule)
            XCTAssertTrue(control.hitTest(CGPoint(x: size / 2, y: size / 2), with: nil) === control)
            control.sendActions(for: .touchUpInside)
            XCTAssertEqual(calls, 1)
            control.disabled = true
            XCTAssertFalse(control.isEnabled)
            control.sendActions(for: .touchUpInside)
            XCTAssertEqual(calls, 1, "Queued activation must not run a disabled action")
            control.disabled = false
            control.sendActions(for: .touchUpInside)
            XCTAssertEqual(calls, 2)
            // The compact visual treatment must not scale the interactive or accessible frame.
            control.visualScale = 0.5
            control.layoutIfNeeded()
            XCTAssertEqual(control.bounds.size, CGSize(width: size, height: size))
            XCTAssertEqual(control.configuration?.background.backgroundInsets.top, size / 4)
            XCTAssertEqual(control.configuration?.background.backgroundInsets.leading, size / 4)
            XCTAssertTrue(control.hitTest(CGPoint(x: 1, y: 1), with: nil) === control)
            control.sendActions(for: .touchUpInside)
            XCTAssertEqual(calls, 3)
            control.visualScale = 1
            control.layoutIfNeeded()
            XCTAssertEqual(control.configuration?.background.backgroundInsets.top, 0)
            control.removeFromSuperview()
        }
    }
}
