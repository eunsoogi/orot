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

        surface.taperedMaterialHeight = 54
        surface.updateMaterial(reduceTransparencyEnabled: false)
        surface.frame.size = CGSize(width: 600, height: 120)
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
        XCTAssertEqual(stops[1], 0.55, accuracy: 0.001)
        XCTAssertEqual(stops[2], 0.64, accuracy: 0.001)
        XCTAssertEqual(stops[3], 0.775, accuracy: 0.001)
        XCTAssertEqual(stops[4], 0.91, accuracy: 0.001)
        XCTAssertEqual(stops.last, 1)
        for (color, alpha) in zip(colors, [CGFloat(1), 1, 0.74, 0.29, 0.08, 0]) {
            XCTAssertEqual(color.alpha, alpha, accuracy: 0.001)
        }
        XCTAssertEqual(surface.mask?.frame, surface.bounds)
        XCTAssertEqual(surface.contentView.backgroundColor?.cgColor.alpha ?? 0, 0.32, accuracy: 0.001)
        surface.updateMaterial(reduceTransparencyEnabled: true)
        XCTAssertNil(surface.effect)
        XCTAssertEqual(surface.backgroundColor, UIColor.secondarySystemBackground)
        XCTAssertEqual(surface.contentView.backgroundColor, UIColor.clear)
        XCTAssertEqual(surface.mask?.frame, surface.bounds)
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
