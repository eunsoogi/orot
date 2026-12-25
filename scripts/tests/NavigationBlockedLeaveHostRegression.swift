import UIKit

/// Shipping Back button and root-tab bar through Mac Catalyst: a screen that blocks leaving
/// mutes them in place, a momentary pause does not, and the selected tab stays recognisable.
@main
@MainActor
struct NavigationBlockedLeaveHostRegression {
    typealias Host = NavigationAppearanceHost

    enum State: String, CaseIterable {
        case available, paused, blocked

        var payload: [String: Any] {
            ["disabled": self != .available, "paused": self == .paused]
        }
    }

    static func descriptor(_ id: String, _ state: State, _ extra: [String: Any] = [:]) -> NavigationActionDescriptor {
        let payload: [String: Any] = ["id": id, "label": id, "accessibilityLabel": id, "testID": id,
                                      "systemImageName": "house", "clearChrome": true, "showsTitleWithSystemImage": true]
        guard let action = NavigationActionDescriptor(payload.merging(state.payload) { $1 }.merging(extra) { $1 }) else {
            preconditionFailure("\(id): payload must decode")
        }
        return action
    }

    static func tabs(_ state: State) -> [NavigationActionDescriptor] {
        ["tab-overview", "tab-diet", "tab-records", "tab-settings"].map {
            descriptor($0, state, ["rootTab": true, "selected": $0 == "tab-records"])
        }
    }

    /// Compares the drawn colours with the available ones in every appearance.
    static func verify(_ button: UIButton, _ state: State, available: (icon: UIColor, title: UIColor?), _ name: String, selected: Bool = false) {
        let content = Host.content(of: button)
        let pairs: [(String, UIColor, UIColor?)] = [("icon", content.icon.tintColor, available.icon),
                                                    ("title", content.title!.textColor, available.title)]
        for appearance in Host.appearances {
            for (part, color, normal) in pairs {
                let label = "\(name) \(part) \(state.rawValue), \(appearance.name)"
                let same = Host.matches(color, normal!, appearance.traits)
                precondition(same == (state != .blocked), "\(label): \(same ? "looks available" : "is muted")")
                // verifySelectedTab covers the deeper shade that the selected tab uses in light appearance.
                guard state == .blocked, !selected || appearance.traits.userInterfaceStyle == .dark else { continue }
                let muted = color.resolvedColor(with: appearance.traits)
                let full = normal!.resolvedColor(with: appearance.traits)
                precondition(zip(Host.channels(muted), Host.channels(full)).prefix(3).allSatisfy { abs($0 - $1) < 0.002 },
                             "\(label): the hue must stay")
                for backdrop in appearance.backdrops {
                    let readable = Host.contrast(Host.painted(muted, on: backdrop), Host.channels(backdrop))
                    let difference = Host.contrast(Host.painted(muted, on: backdrop), Host.painted(full, on: backdrop))
                    print("\(label): readable=\(readable) difference=\(difference)")
                    precondition(readable >= 3 && difference >= 1.6, "\(label): readable=\(readable) difference=\(difference)")
                }
            }
        }
        precondition(button.isEnabled == (state == .available), "\(name): \(state) must control the press")
        precondition(button.accessibilityTraits.contains(.notEnabled) == (state != .available), "\(name): VoiceOver state")
    }

    /// The plain page colours, the same with the translucent indicator, and the opaque indicator of Reduce Transparency.
    static func surfaces(in appearance: Host.Appearance) -> [(name: String, channels: [CGFloat])] {
        let fill = NavigationGlassPalette.selectedRootTabBackground.resolvedColor(with: appearance.traits)
        return appearance.backdrops.map { ("plain", Host.channels($0)) }
            + appearance.backdrops.map { ("indicator", Host.painted(fill, on: $0)) }
            + [("reduced transparency", Host.channels(UIColor.systemGray4.resolvedColor(with: appearance.traits)))]
    }

    /// The selected tab is drawn on its indicator: a translucent fill, or an opaque grey with Reduce Transparency.
    /// The icon and the title are coloured separately, so each one is checked on every backdrop.
    static func verifySelectedTab(_ button: UIButton, available: (icon: UIColor, title: UIColor?), _ name: String) {
        let content = Host.content(of: button)
        guard let title = content.title, let availableTitle = available.title else {
            preconditionFailure("\(name): the title must be mounted")
        }
        let parts: [(String, UIColor, UIColor)] = [("icon", content.icon.tintColor, available.icon),
                                                   ("title", title.textColor, availableTitle)]
        for appearance in Host.appearances {
            let surfaces = Self.surfaces(in: appearance)
            for (part, color, normal) in parts {
                let muted = color.resolvedColor(with: appearance.traits)
                let full = normal.resolvedColor(with: appearance.traits)
                precondition(abs(Host.hue(muted) - Host.hue(full)) < 0.01, "\(name) \(part), \(appearance.name): the hue must stay")
                for (surface, channels) in surfaces {
                    let backdrop = UIColor(red: channels[0], green: channels[1], blue: channels[2], alpha: 1)
                    let drawn = Host.painted(muted, on: backdrop)
                    let readable = Host.contrast(drawn, Host.channels(backdrop))
                    let distance = Host.colorDistance(drawn, Host.painted(full, on: backdrop))
                    let label = "\(name) \(part), \(appearance.name), \(surface) \(channels.prefix(3).map { Int(($0 * 255).rounded()) })"
                    print("\(label): readable=\(readable) distance=\(distance)")
                    // Dark keeps the plain muted colour, whose luminance difference verify already checks.
                    let distinct = distance >= 20 || appearance.traits.userInterfaceStyle == .dark
                    precondition(readable >= 3 && distinct, "\(label): readable=\(readable) distance=\(distance)")
                }
            }
        }
    }

    /// The dimmed and the ordinary selected tab are almost equally light with Increase Contrast and Reduce
    /// Transparency, so without colour the other tabs show that leaving is blocked. Their luminance ratio must
    /// not fall below these calculated values, rounded down, in the order of `surfaces(in:)`.
    static let otherTabRatios = [2.46, 2.32, 2.11, 2.02, 1.80]

    static func verifyOtherTab(_ button: UIButton, available: (icon: UIColor, title: UIColor?), _ name: String) {
        let content = Host.content(of: button)
        let parts: [(String, UIColor, UIColor)] = [("icon", content.icon.tintColor, available.icon),
                                                   ("title", content.title!.textColor, available.title!)]
        for appearance in Host.appearances where appearance.traits.userInterfaceStyle == .light && appearance.traits.accessibilityContrast == .high {
            let surfaces = Self.surfaces(in: appearance)
            precondition(surfaces.count == otherTabRatios.count, "\(name): every backdrop needs its value")
            for (surface, lowest) in zip(surfaces, otherTabRatios) {
                let backdrop = UIColor(red: surface.channels[0], green: surface.channels[1], blue: surface.channels[2], alpha: 1)
                for (part, muted, full) in parts {
                    let ratio = Host.contrast(Host.painted(muted.resolvedColor(with: appearance.traits), on: backdrop),
                                              Host.painted(full.resolvedColor(with: appearance.traits), on: backdrop))
                    let label = "\(name) \(part), \(appearance.name), \(surface.name) \(surface.channels.prefix(3).map { Int(($0 * 255).rounded()) })"
                    print("\(label): dimmed to ordinary=\(ratio)")
                    precondition(ratio >= lowest, "\(label): dimmed to ordinary=\(ratio), lowest=\(lowest)")
                }
            }
        }
    }

    static let sequence: [State] = [.blocked, .available, .paused, .blocked, .paused, .available]

    static func verifyBack(_ id: String) {
        let button = NavigationGlassButton.make(for: descriptor(id, .available)) { _ in }
        let host = UIView(frame: CGRect(x: 0, y: 0, width: 200, height: 80))
        host.addSubview(button)
        host.layoutIfNeeded()
        let content = Host.content(of: button)
        let normal = (icon: content.icon.tintColor!, title: content.title!.textColor)
        let frames = [button.frame, content.icon.frame, content.title!.frame]
        for state in sequence {
            NavigationGlassButton.update(button, for: descriptor(id, state))
            host.layoutIfNeeded()
            verify(button, state, available: normal, id)
            let current = Host.content(of: button)
            precondition(current.icon === content.icon && current.title === content.title, "\(id): content was rebuilt")
            precondition([button.frame, content.icon.frame, content.title!.frame] == frames, "\(id): \(state) moved the button")
        }
        // A screen can already block leaving when its button is created.
        verify(NavigationGlassButton.make(for: descriptor(id, .blocked)) { _ in }, .blocked, available: normal, "new \(id)")
    }

    static func descendants<View: UIView>(_ view: UIView, _: View.Type) -> [View] {
        view.subviews.flatMap { ($0 as? View).map { [$0] } ?? descendants($0, View.self) }
    }

    static func verifyTabs(vertical: Bool) {
        let name = vertical ? "rail" : "dock"
        let bar = NavigationRootGlassBar()
        bar.setVerticalLayout(vertical)
        bar.render(tabs(.available), animated: false) { _, _ in }
        bar.frame = vertical ? CGRect(x: 0, y: 0, width: 48, height: bar.railHeight) : CGRect(x: 0, y: 0, width: 386, height: 52)
        bar.layoutIfNeeded()
        // The first pass sizes the tabs; the next one settles the indicator on the selected tab.
        bar.setNeedsLayout()
        bar.layoutIfNeeded()
        let buttons = descendants(bar.contentView, UIButton.self)
        guard buttons.count == 4, let indicator = descendants(bar.contentView, NavigationSelectionGlass.self).first else {
            preconditionFailure("\(name): four tabs and one indicator must be mounted")
        }
        let normal = buttons.map { (icon: Host.content(of: $0).icon.tintColor!, title: Host.content(of: $0).title?.textColor) }
        let frames = buttons.map { $0.convert($0.bounds, to: bar) } + [indicator.frame]
        precondition(!indicator.isHidden && abs(indicator.frame.midX - frames[2].midX) < 0.5 && frames[2].contains(indicator.frame),
                     "\(name): the indicator must sit on the selected tab")
        for state in sequence {
            bar.render(tabs(state), animated: true) { _, _ in }
            bar.layoutIfNeeded()
            precondition(zip(descendants(bar.contentView, UIButton.self), buttons).allSatisfy { $0 === $1 }, "\(name): tabs were rebuilt")
            for (index, button) in buttons.enumerated() {
                verify(button, state, available: normal[index], "\(name) \(index == 2 ? "selected" : "other") tab", selected: index == 2)
                precondition(button.accessibilityTraits.contains(.selected) == (index == 2), "\(name): selected trait")
            }
            if state == .blocked {
                verifySelectedTab(buttons[2], available: normal[2], "\(name) selected tab")
                for index in buttons.indices where index != 2 {
                    verifyOtherTab(buttons[index], available: normal[index], "\(name) other tab \(index)")
                }
            }
            let current = buttons.map { $0.convert($0.bounds, to: bar) } + [indicator.frame]
            precondition(current == frames, "\(name): \(state) moved a tab from \(frames) to \(current)")
            precondition(!indicator.isHidden && indicator.alpha == 1, "\(name): \(state) changed the indicator")
            for appearance in Host.appearances {
                let selected = Host.content(of: buttons[2]).icon.tintColor!, other = Host.content(of: buttons[0]).icon.tintColor!
                precondition(!Host.matches(selected, other, appearance.traits), "\(name): \(state) lost the selected colour")
            }
        }
    }

    static func main() {
        setvbuf(stdout, nil, _IOLBF, 0)
        verifyBack("back")
        verifyBack("home")
        verifyTabs(vertical: false)
        verifyTabs(vertical: true)
        print("navigation blocked leave: passed")
    }
}
