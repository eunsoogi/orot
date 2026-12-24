@testable import Orot
import UIKit
import XCTest

/// Provides native image inspection helpers so glyph bounds can be compared independently of touch-target size.
@MainActor
enum AppSymbolSizingTestAssertions {
    static func firstImageView(in view: UIView) -> UIImageView? {
        if let imageView = view as? UIImageView, imageView.image != nil {
            return imageView
        }
        for subview in view.subviews {
            if let imageView = firstImageView(in: subview) {
                return imageView
            }
        }
        return nil
    }

    /// Measures visible alpha pixels inside UIKit's symbol image view rather than assuming its full frame is ink.
    static func visibleGlyphBounds(in imageView: UIImageView) -> CGRect? {
        let scale: CGFloat = 3
        let width = Int((imageView.bounds.width * scale).rounded(.up))
        let height = Int((imageView.bounds.height * scale).rounded(.up))
        guard width > 0, height > 0 else { return nil }
        var pixels = [UInt8](repeating: 0, count: width * height * 4)
        return pixels.withUnsafeMutableBytes { buffer -> CGRect? in
            let bitmapInfo = CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue).union(.byteOrder32Big)
            guard let context = CGContext(data: buffer.baseAddress, width: width, height: height, bitsPerComponent: 8,
                                          bytesPerRow: width * 4, space: CGColorSpaceCreateDeviceRGB(),
                                          bitmapInfo: bitmapInfo.rawValue) else { return nil }
            context.scaleBy(x: scale, y: scale)
            imageView.layer.render(in: context)
            let values = buffer.bindMemory(to: UInt8.self)
            var minX = width, minY = height, maxX = -1, maxY = -1
            for pixel in 0 ..< (width * height) where values[pixel * 4 + 3] > 8 {
                let x = pixel % width, y = pixel / width
                minX = min(minX, x); minY = min(minY, y)
                maxX = max(maxX, x); maxY = max(maxY, y)
            }
            guard maxX >= minX, maxY >= minY else { return nil }
            return CGRect(x: CGFloat(minX) / scale, y: CGFloat(minY) / scale,
                          width: CGFloat(maxX - minX + 1) / scale, height: CGFloat(maxY - minY + 1) / scale)
        }
    }

    /// Send and Stop share one circle. Returns where the icon and its ink sit relative to the circle's center.
    static func assertComposerAction(_ name: String, matching bodyBounds: CGRect, in view: UIView) throws -> [String: Double] {
        let composer = ComposerGlassActionView(frame: CGRect(x: -100, y: -100, width: 120, height: 44))
        composer.busy = name == "stop.fill"
        composer.sendBackgroundColor = .systemBlue
        composer.sendForegroundColor = .white
        view.addSubview(composer)
        composer.layoutIfNeeded()
        let button = try XCTUnwrap(composer.subviews.compactMap { $0 as? UIButton }.first)
        let icon = try XCTUnwrap(firstImageView(in: button))
        let ink = try XCTUnwrap(visibleGlyphBounds(in: icon))
        let target = CGSize(width: 44, height: 44)
        XCTAssertTrue(button.isEnabled && button.bounds.size == target, "\(name) remains enabled with its native hit target")
        XCTAssertLessThanOrEqual(max(abs(ink.width - bodyBounds.width), abs(ink.height - bodyBounds.height)), 0.5, "\(name): composer \(ink) differs from body \(bodyBounds)")

        let backing = try XCTUnwrap(button.subviews.first { $0.layer.cornerRadius == 16 })
        XCTAssertFalse(backing.isUserInteractionEnabled)
        XCTAssertFalse(backing.isAccessibilityElement)
        XCTAssertEqual(backing.bounds.size, CGSize(width: 32, height: 32))
        XCTAssertEqual(backing.center, CGPoint(x: 22, y: 22))
        // Auto Layout centers the symbol's alignment rectangle. Its insets can differ by a pixel, which
        // moves the frame's center in half-pixel steps, so half a pixel is expected and a whole one is not.
        let tolerance = 0.75 / button.traitCollection.displayScale
        XCTAssertEqual(icon.center.x, backing.center.x, accuracy: tolerance, "\(name) is centered in its circle")
        XCTAssertEqual(icon.center.y, backing.center.y, accuracy: tolerance, "\(name) is centered in its circle")
        // The frame alone can hide a whole pixel in one direction. The alignment rectangle moves by whole pixels.
        let aligned = icon.alignmentRect(forFrame: icon.frame), halfPixel = 0.5 / button.traitCollection.displayScale
        XCTAssertEqual(aligned.midX, backing.center.x, accuracy: halfPixel, "\(name) is aligned with its circle")
        XCTAssertEqual(aligned.midY, backing.center.y, accuracy: halfPixel, "\(name) is aligned with its circle")
        XCTAssertFalse(backing.isHidden, "\(name) shows its circle")
        XCTAssertEqual(backing.alpha, 1)
        XCTAssertEqual(backing.backgroundColor, .systemBlue)
        XCTAssertEqual(icon.tintColor, .white)

        let inkInButton = icon.convert(ink, to: button)
        composer.disabled = true
        XCTAssertFalse(backing.isHidden, "Disabled \(name) keeps its circle")
        XCTAssertLessThan(backing.alpha, 1)
        XCTAssertTrue(!button.isEnabled && button.bounds.size == target, "Disabled \(name) stays unavailable without shrinking its hit target")
        composer.sendBackgroundColor = nil
        XCTAssertTrue(backing.isHidden, "\(name) has no circle in a composer without a circle color")
        return ["composerFrameOffsetY": icon.center.y - backing.center.y,
                "composerAlignmentOffsetY": aligned.midY - backing.center.y,
                "composerInkOffsetX": inkInButton.midX - backing.center.x,
                "composerInkOffsetY": inkInButton.midY - backing.center.y].mapValues { Double($0) }
    }

    /// Rail and dock share one content builder; each must mute an unavailable action in place.
    static func assertDisabledPageActionsAreMuted(in view: UIView) throws {
        for layout in ["right", "bottom"] {
            let surface = NavigationGlassSurfaceView(frame: view.bounds)
            surface.isPageDock = true
            surface.railAvailableHeight = view.bounds.height
            surface.layoutMode = layout
            view.addSubview(surface)
            defer { surface.removeFromSuperview() }
            func render(disabled: Bool) {
                surface.actions = [("share", false, false), ("add", true, false), ("delete", false, true)].map { id, primary, destructive in
                    ["id": "page:\(id)", "label": id, "accessibilityLabel": id, "testID": id, "systemImageName": "plus",
                     "clearChrome": true, "primary": primary, "destructive": destructive, "disabled": disabled] as [String: Any]
                } as NSArray
                // Rail buttons live in a window-level host, so the surface alone does not lay them out.
                (view.window ?? surface).layoutIfNeeded()
            }
            render(disabled: false)
            let buttons = surface.contextualButtons
            XCTAssertEqual(buttons.count, 3)
            let frames = buttons.mapValues(\.frame)
            for disabled in [true, false] {
                render(disabled: disabled)
                for (id, button) in buttons {
                    let icon = try XCTUnwrap(firstImageView(in: button))
                    XCTAssertTrue(surface.contextualButtons[id] === button, "\(layout) \(id) keeps its button")
                    XCTAssertEqual(button.frame, frames[id])
                    XCTAssertEqual(button.accessibilityTraits.contains(.notEnabled), disabled)
                    XCTAssertEqual(icon.tintColor.cgColor.alpha < 1, disabled, "\(layout) \(id) appearance")
                }
            }
        }
    }
}
