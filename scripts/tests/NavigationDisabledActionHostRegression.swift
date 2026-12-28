import UIKit

/// Shipping rail and dock content through Mac Catalyst: an unavailable action is muted in
/// every tone, stays readable, and gets its normal colours back on the same button.
@main
@MainActor
struct NavigationDisabledActionHostRegression {
    typealias Host = NavigationAppearanceHost

    struct Tone {
        let name: String
        let primary: Bool
        let destructive: Bool
        let clearChrome: Bool
    }

    static let tones = [
        Tone(name: "neutral", primary: false, destructive: false, clearChrome: true),
        Tone(name: "prominent", primary: true, destructive: false, clearChrome: true),
        Tone(name: "destructive", primary: false, destructive: true, clearChrome: true),
        Tone(name: "sheet neutral", primary: false, destructive: false, clearChrome: false),
        Tone(name: "sheet prominent", primary: true, destructive: false, clearChrome: false),
        Tone(name: "sheet destructive", primary: false, destructive: true, clearChrome: false),
    ]

    static func payload(_ tone: Tone, disabled: Bool, paused: Bool = false) -> [String: Any] {
        [
            "id": "page:diet-meal", "label": "Meal", "accessibilityLabel": "Meal", "testID": "meal",
            "systemImageName": "trash", "showsTitleWithSystemImage": true, "primary": tone.primary,
            "destructive": tone.destructive, "clearChrome": tone.clearChrome, "disabled": disabled, "paused": paused,
        ]
    }

    static func action(_ tone: Tone, disabled: Bool, paused: Bool = false) -> NavigationActionDescriptor {
        guard let descriptor = NavigationActionDescriptor(payload(tone, disabled: disabled, paused: paused))
        else { preconditionFailure("\(tone.name): payload must decode") }
        return descriptor
    }

    static func rendered(_ button: UIButton) -> (icon: UIColor, title: UIColor, frames: [CGRect]) {
        button.setNeedsLayout()
        button.layoutIfNeeded()
        guard let content = button.subviews.compactMap({ $0 as? UIStackView }).first else {
            preconditionFailure("the shared content must be mounted")
        }
        content.layoutIfNeeded()
        guard let icon = content.arrangedSubviews.compactMap({ $0 as? UIImageView }).first,
              let title = content.arrangedSubviews.compactMap({ $0 as? UILabel }).first
        else { preconditionFailure("the icon and title must be mounted") }
        return (icon.tintColor, title.textColor, [content.frame, icon.frame, title.frame])
    }

    static func verify(_ tone: Tone) {
        let button = UIButton(type: .system)
        button.frame = CGRect(x: 0, y: 0, width: 160, height: 60)
        NavigationContextualActionContent.update(button, for: action(tone, disabled: false))
        let content = button.subviews.compactMap { $0 as? UIStackView }.first
        let enabled = rendered(button)
        NavigationContextualActionContent.update(button, for: action(tone, disabled: true))
        let disabled = rendered(button)
        precondition(enabled.frames == disabled.frames, "\(tone.name): muting must not move or resize the content")

        for appearance in Host.appearances {
            for (part, normal, muted) in [("icon", enabled.icon, disabled.icon), ("title", enabled.title, disabled.title)] {
                let before = normal.resolvedColor(with: appearance.traits)
                let after = muted.resolvedColor(with: appearance.traits)
                let label = "\(tone.name) \(part), \(appearance.name)"
                precondition(!Host.matches(before, after, appearance.traits), "\(label): disabled looks enabled")
                // White on a prominent fill becomes neutral, because UIKit greys that fill out.
                let whiteOnFill = tone.primary && !tone.clearChrome
                if !whiteOnFill {
                    precondition(zip(Host.channels(before), Host.channels(after)).prefix(3).allSatisfy { abs($0 - $1) < 0.002 },
                                 "\(label): the hue must stay")
                }
                for backdrop in appearance.backdrops {
                    let readable = Host.contrast(Host.painted(after, on: backdrop), Host.channels(backdrop))
                    let difference = Host.contrast(Host.painted(after, on: backdrop), Host.painted(before, on: backdrop))
                    print("\(label): readable=\(readable) difference=\(difference)")
                    precondition(readable >= 3, "\(label): contrast \(readable) is below 3:1")
                    precondition(whiteOnFill || difference >= 1.6, "\(label): difference \(difference) is too small")
                }
            }
        }

        // Neither a pause of the whole group nor renewed availability may leave a muted glyph.
        for (blocked, paused) in [(true, true), (true, false), (false, false)] {
            NavigationContextualActionContent.update(button, for: action(tone, disabled: blocked, paused: paused))
            let current = rendered(button)
            let expected = blocked && !paused ? disabled : enabled
            for appearance in Host.appearances {
                precondition(Host.matches(current.icon, expected.icon, appearance.traits), "\(tone.name): icon state")
                precondition(Host.matches(current.title, expected.title, appearance.traits), "\(tone.name): title state")
            }
            precondition(current.frames == enabled.frames, "\(tone.name): state changes must not move the content")
            precondition(button.subviews.compactMap { $0 as? UIStackView }.first === content, "\(tone.name): content was rebuilt")
        }
    }

    /// A sheet confirmation sits on UIKit's filled surface, whose disabled colour UIKit chooses.
    /// Sample the drawn fill beside the content instead of assuming that colour.
    static func verifyDisabledFill(_ appearance: Host.Appearance) {
        guard let tone = tones.first(where: { $0.primary && !$0.clearChrome }) else { preconditionFailure("missing tone") }
        let descriptor = action(tone, disabled: true)
        let button = UIButton(type: .system)
        button.frame = CGRect(x: 0, y: 0, width: 160, height: 60)
        button.overrideUserInterfaceStyle = appearance.traits.userInterfaceStyle
        button.configuration = NavigationActionTone.configuration(for: .filled)
        button.tintColor = NavigationActionTone.legacyTint(for: descriptor)
        button.isEnabled = false
        NavigationContextualActionContent.update(button, for: descriptor)
        let title = rendered(button).title.resolvedColor(with: appearance.traits)
        for backdrop in appearance.backdrops {
            var pixel = [UInt8](repeating: 0, count: 4)
            guard let context = CGContext(data: &pixel, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4,
                                          space: CGColorSpaceCreateDeviceRGB(),
                                          bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
            else { preconditionFailure("pixel context") }
            context.setFillColor(backdrop.cgColor)
            context.fill(CGRect(x: 0, y: 0, width: 1, height: 1))
            context.translateBy(x: -20, y: -30)
            button.layer.render(in: context)
            let fill = UIColor(red: CGFloat(pixel[0]) / 255, green: CGFloat(pixel[1]) / 255, blue: CGFloat(pixel[2]) / 255, alpha: 1)
            let readable = Host.contrast(Host.painted(title, on: fill), Host.channels(fill))
            print("disabled fill, \(appearance.name): pixel=\(pixel) readable=\(readable)")
            precondition(readable >= 3, "disabled fill, \(appearance.name): contrast \(readable) is below 3:1")
        }
    }

    /// The production header uses UIKit's configuration image; prove its drawn pixels
    /// against the actual mounted rail glyph, including disabled and restored same-button states.
    static func verifyHeader(_ appearance: Host.Appearance) -> Int {
        guard #available(iOS 17.0, *) else { preconditionFailure("UIKit trait overrides required") }
        let parent = UIViewController(), child = UIViewController()
        parent.loadViewIfNeeded()
        parent.addChild(child)
        parent.setOverrideTraitCollection(appearance.traits, forChild: child)
        child.loadViewIfNeeded()
        let root = child.view!
        root.frame = CGRect(x: 0, y: 0, width: 320, height: 200)
        parent.view.addSubview(root)
        child.didMove(toParent: parent)
        root.overrideUserInterfaceStyle = appearance.traits.userInterfaceStyle
        Host.applyAppearance(appearance, to: root)
        var differences = 0
        func matches(_ left: [Double], _ right: [Double]) -> Bool {
            zip(left, right).allSatisfy { abs($0 - $1) < 0.02 }
        }
        for tone in tones where tone.clearChrome {
            let header = GlassIconButton(frame: CGRect(x: 0, y: 0, width: 48, height: 48))
            let rail = UIButton(type: .system)
            rail.frame = CGRect(x: 64, y: 0, width: 48, height: 48)
            root.addSubview(header)
            root.addSubview(rail)
            Host.applyAppearance(appearance, to: header)
            Host.applyAppearance(appearance, to: rail)
            header.symbolName = "trash"
            header.actionLabel = "Meal"
            header.actionTestID = "meal"
            var presses = 0
            header.onGlassIconPress = { _ in presses += 1 }
            var original: (pixel: [Double], button: CGRect, glyph: CGRect)?
            for (disabled, paused) in [(false, false), (true, false), (true, true), (false, false)] {
                header.navigationAction = payload(tone, disabled: disabled, paused: paused) as NSDictionary
                header.disabled = disabled
                Host.applyAppearance(appearance, to: header)
                rail.isEnabled = !disabled
                NavigationContextualActionContent.update(rail, for: action(tone, disabled: disabled, paused: paused))
                header.setNeedsLayout()
                header.layoutIfNeeded()
                rail.setNeedsLayout()
                rail.layoutIfNeeded()
                guard let glyph = header.imageView,
                      let content = rail.subviews.compactMap({ $0 as? UIStackView }).first
                else { preconditionFailure("the native action glyph must be mounted") }
                content.layoutIfNeeded()
                content.updateTraitsIfNeeded()
                let railGlyph = Host.content(of: rail).icon
                Host.applyAppearance(appearance, to: railGlyph)
                Host.applyAppearance(appearance, to: glyph)
                let pixel = Host.glyphPixel(glyph), railPixel = Host.glyphPixel(railGlyph)
                let stage = "\(appearance.name), \(tone.name), disabled=\(disabled), paused=\(paused)"
                print("header raster \(stage): header=\(pixel) rail=\(railPixel)")
                precondition(header.isEnabled == !disabled && header.isAccessibilityElement)
                precondition(header.accessibilityLabel == "Meal" && header.accessibilityIdentifier == "meal")
                let before = presses
                header.sendActions(for: .touchUpInside)
                precondition(presses - before == (disabled ? 0 : 1), "native activation must respect the disabled state")
                if let original {
                    precondition(header.frame == original.button && glyph.frame == original.glyph, "the header action moved")
                    if !disabled {
                        precondition(matches(pixel, original.pixel), "the same action did not recover")
                    }
                    if disabled, !paused {
                        precondition(!matches(pixel, original.pixel), "a disabled action still looks enabled")
                    }
                } else {
                    original = (pixel, header.frame, glyph.frame)
                }
                if tone.destructive {
                    if !matches(pixel, railPixel) {
                        differences += 1
                        print("destructive header raster differs from shared content: \(stage)")
                    }
                } else if disabled {
                    precondition(pixel[0 ... 2].allSatisfy { abs($0 - pixel[0]) < 0.02 },
                                 "disabled neutral or prominent header gained a tint")
                }
            }
            header.removeFromSuperview()
            rail.removeFromSuperview()
        }
        return differences
    }

    static func main() {
        setvbuf(stdout, nil, _IOLBF, 0)
        for tone in tones {
            verify(tone)
        }
        var headerDifferences = 0
        for appearance in Host.appearances {
            verifyDisabledFill(appearance)
            headerDifferences += verifyHeader(appearance)
        }
        if headerDifferences != 0 {
            print("destructive header raster mismatches: \(headerDifferences)")
            exit(1)
        }
        print("navigation disabled action: passed")
    }
}
