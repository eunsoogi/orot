import UIKit

/// AppSymbolView.swift imports React, so this host supplies the same 18-point glyph contract.
enum AppSymbolSizing {
    static let compactPointSize: CGFloat = 18

    static func configuration(pointSize: CGFloat = compactPointSize) -> UIImage.SymbolConfiguration {
        UIImage.SymbolConfiguration(pointSize: pointSize, weight: .regular)
    }
}

/// Appearances, colour arithmetic and mounted content shared by the navigation host regressions.
@MainActor
enum NavigationAppearanceHost {
    struct Appearance {
        let name: String
        let traits: UITraitCollection
        /// Page and raised-surface colours behind the clear rail and dock.
        let backdrops: [UIColor]
    }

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

    /// CIE76 distance. Unlike a luminance ratio it also sees a colour that turns darker and greyer.
    static func colorDistance(_ first: [CGFloat], _ second: [CGFloat]) -> Double {
        func lab(_ color: [CGFloat]) -> [Double] {
            let rgb = color.map { channel -> Double in
                let value = Double(channel)
                return value <= 0.04045 ? value / 12.92 : pow((value + 0.055) / 1.055, 2.4)
            }
            let xyz = [(0.4124 * rgb[0] + 0.3576 * rgb[1] + 0.1805 * rgb[2]) / 0.95047,
                       0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2],
                       (0.0193 * rgb[0] + 0.1192 * rgb[1] + 0.9505 * rgb[2]) / 1.08883]
                .map { $0 > 0.008856 ? cbrt($0) : 7.787 * $0 + 16.0 / 116 }
            return [116 * xyz[1] - 16, 500 * (xyz[0] - xyz[1]), 200 * (xyz[1] - xyz[2])]
        }
        return sqrt(zip(lab(first), lab(second)).map { ($0 - $1) * ($0 - $1) }.reduce(0, +))
    }

    static func hue(_ color: UIColor) -> CGFloat {
        var hue: CGFloat = 0
        precondition(color.getHue(&hue, saturation: nil, brightness: nil, alpha: nil))
        return hue
    }

    static func matches(_ first: UIColor, _ second: UIColor, _ traits: UITraitCollection) -> Bool {
        zip(channels(first.resolvedColor(with: traits)), channels(second.resolvedColor(with: traits)))
            .allSatisfy { abs($0 - $1) < 0.002 }
    }

    /// The icon and title that the shipping code mounted inside a navigation button.
    static func content(of button: UIButton) -> (icon: UIImageView, title: UILabel?) {
        let views = button.subviews.compactMap { $0 as? UIStackView }.flatMap(\.arrangedSubviews)
        guard let icon = views.compactMap({ $0 as? UIImageView }).first else { preconditionFailure("the icon must be mounted") }
        return (icon, views.compactMap { $0 as? UILabel }.first)
    }
}
