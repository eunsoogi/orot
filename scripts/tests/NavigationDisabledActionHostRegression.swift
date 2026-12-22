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

    static func action(_ tone: Tone, disabled: Bool, paused: Bool = false) -> NavigationActionDescriptor {
        guard let descriptor = NavigationActionDescriptor([
            "id": "page:diet-meal", "label": "Meal", "accessibilityLabel": "Meal", "testID": "meal",
            "systemImageName": "trash", "showsTitleWithSystemImage": true, "primary": tone.primary,
            "destructive": tone.destructive, "clearChrome": tone.clearChrome, "disabled": disabled, "paused": paused,
        ] as [String: Any]) else { preconditionFailure("\(tone.name): payload must decode") }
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

    static func main() {
        setvbuf(stdout, nil, _IOLBF, 0)
        for tone in tones {
            verify(tone)
        }
        for appearance in Host.appearances {
            verifyDisabledFill(appearance)
        }
        print("navigation disabled action: passed")
    }
}
