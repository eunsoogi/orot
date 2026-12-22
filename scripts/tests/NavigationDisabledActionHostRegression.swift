import UIKit

/// AppSymbolView.swift imports React, so this host supplies the same 18-point glyph contract.
enum AppSymbolSizing {
    static let compactPointSize: CGFloat = 18

    static func configuration(pointSize: CGFloat = compactPointSize) -> UIImage.SymbolConfiguration {
        UIImage.SymbolConfiguration(pointSize: pointSize, weight: .regular)
    }
}

/// Shipping rail and dock content through Mac Catalyst: an unavailable action is muted in
/// every tone, stays readable, and gets its normal colours back on the same button.
@main
@MainActor
struct NavigationDisabledActionHostRegression {
    struct Tone {
        let name: String
        let primary: Bool
        let destructive: Bool
        let clearChrome: Bool
    }

    struct Appearance {
        let name: String
        let traits: UITraitCollection
        /// Page and raised-surface colours behind the clear rail and dock.
        let backdrops: [UIColor]
    }

    static let tones = [
        Tone(name: "neutral", primary: false, destructive: false, clearChrome: true),
        Tone(name: "prominent", primary: true, destructive: false, clearChrome: true),
        Tone(name: "destructive", primary: false, destructive: true, clearChrome: true),
        Tone(name: "sheet neutral", primary: false, destructive: false, clearChrome: false),
        Tone(name: "sheet prominent", primary: true, destructive: false, clearChrome: false),
        Tone(name: "sheet destructive", primary: false, destructive: true, clearChrome: false),
    ]

    static let appearances: [Appearance] = [UIUserInterfaceStyle.light, .dark].flatMap { style in
        [UIAccessibilityContrast.normal, .high].map { contrast in
            Appearance(
                name: "\(style == .dark ? "dark" : "light")\(contrast == .high ? " increased contrast" : "")",
                traits: UITraitCollection(traitsFrom: [
                    UITraitCollection(userInterfaceStyle: style),
                    UITraitCollection(accessibilityContrast: contrast),
                ]),
                backdrops: style == .dark
                    ? [.black, UIColor(red: 44 / 255, green: 44 / 255, blue: 46 / 255, alpha: 1)]
                    : [.white, UIColor(red: 242 / 255, green: 242 / 255, blue: 247 / 255, alpha: 1)],
            )
        }
    }

    static func action(_ tone: Tone, disabled: Bool, paused: Bool = false) -> NavigationActionDescriptor {
        guard let descriptor = NavigationActionDescriptor([
            "id": "page:diet-meal", "label": "Meal", "accessibilityLabel": "Meal", "testID": "meal",
            "systemImageName": "trash", "showsTitleWithSystemImage": true, "primary": tone.primary,
            "destructive": tone.destructive, "clearChrome": tone.clearChrome, "disabled": disabled, "paused": paused,
        ] as [String: Any]) else { preconditionFailure("\(tone.name): payload must decode") }
        return descriptor
    }

    static func channels(_ color: UIColor) -> [CGFloat] {
        var red: CGFloat = 0, green: CGFloat = 0, blue: CGFloat = 0, alpha: CGFloat = 0
        precondition(color.getRed(&red, green: &green, blue: &blue, alpha: &alpha))
        return [red, green, blue, alpha]
    }

    /// Source-over blending of a possibly translucent colour on an opaque backdrop.
    static func painted(_ color: UIColor, on backdrop: UIColor) -> [CGFloat] {
        let top = channels(color), bottom = channels(backdrop)
        return (0 ..< 3).map { top[$0] * top[3] + bottom[$0] * (1 - top[3]) }
    }

    static func contrast(_ first: [CGFloat], _ second: [CGFloat]) -> Double {
        func luminance(_ color: [CGFloat]) -> Double {
            let linear = color.map { channel -> Double in
                let value = Double(channel)
                return value <= 0.04045 ? value / 12.92 : pow((value + 0.055) / 1.055, 2.4)
            }
            return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]
        }
        let values = [luminance(first), luminance(second)]
        return (values.max()! + 0.05) / (values.min()! + 0.05)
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

    static func matches(_ first: UIColor, _ second: UIColor, _ traits: UITraitCollection) -> Bool {
        zip(channels(first.resolvedColor(with: traits)), channels(second.resolvedColor(with: traits)))
            .allSatisfy { abs($0 - $1) < 0.002 }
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

        for appearance in appearances {
            for (part, normal, muted) in [("icon", enabled.icon, disabled.icon), ("title", enabled.title, disabled.title)] {
                let before = normal.resolvedColor(with: appearance.traits)
                let after = muted.resolvedColor(with: appearance.traits)
                let label = "\(tone.name) \(part), \(appearance.name)"
                precondition(!matches(before, after, appearance.traits), "\(label): disabled looks enabled")
                // White on a prominent fill becomes neutral, because UIKit greys that fill out.
                let whiteOnFill = tone.primary && !tone.clearChrome
                if !whiteOnFill {
                    precondition(zip(channels(before), channels(after)).prefix(3).allSatisfy { abs($0 - $1) < 0.002 },
                                 "\(label): the hue must stay")
                }
                for backdrop in appearance.backdrops {
                    let readable = contrast(painted(after, on: backdrop), channels(backdrop))
                    let difference = contrast(painted(after, on: backdrop), painted(before, on: backdrop))
                    print("\(label): readable=\(readable) difference=\(difference)")
                    precondition(readable >= 3, "\(label): contrast \(readable) is below 3:1")
                    precondition(whiteOnFill || difference >= 1.6, "\(label): difference \(difference) is too small")
                }
            }
        }

        // Neither a pause of the whole group nor renewed availability may leave a muted glyph.
        for next in [action(tone, disabled: true, paused: true), action(tone, disabled: true), action(tone, disabled: false)] {
            NavigationContextualActionContent.update(button, for: next)
            let current = rendered(button)
            let expected = next.disabled && !next.paused ? disabled : enabled
            for appearance in appearances {
                precondition(matches(current.icon, expected.icon, appearance.traits), "\(tone.name): icon state")
                precondition(matches(current.title, expected.title, appearance.traits), "\(tone.name): title state")
            }
            precondition(current.frames == enabled.frames, "\(tone.name): state changes must not move the content")
            precondition(button.subviews.compactMap { $0 as? UIStackView }.first === content, "\(tone.name): content was rebuilt")
        }
    }

    /// A sheet confirmation sits on UIKit's filled surface, whose disabled colour UIKit chooses.
    /// Sample the drawn fill beside the content instead of assuming that colour.
    static func verifyDisabledFill(_ appearance: Appearance) {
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
            let readable = contrast(painted(title, on: fill), channels(fill))
            print("disabled fill, \(appearance.name): pixel=\(pixel) readable=\(readable)")
            precondition(readable >= 3, "disabled fill, \(appearance.name): contrast \(readable) is below 3:1")
        }
    }

    static func main() {
        setvbuf(stdout, nil, _IOLBF, 0)
        for tone in tones {
            verify(tone)
        }
        for appearance in appearances {
            verifyDisabledFill(appearance)
        }
        print("navigation disabled action: passed")
    }
}
