import UIKit

/// Shows the branded privacy cover over one window while its scene is not
/// foreground active, so the iOS app switcher shows the Orot startup look
/// instead of private content or an unexplained all-black card.
///
/// The cover is a plain sibling above the window's existing subviews. It never
/// touches the React root, its data owners, or protected-data state, and it is
/// removed only when the scene becomes active again (or disconnects), so a
/// return reveals the same retained screen. `AppSwitcherPrivacyCoverPolicy`
/// owns the lifecycle decision.
@MainActor
final class AppSwitcherPrivacyCover {
    private var policy = AppSwitcherPrivacyCoverPolicy()
    private weak var window: UIWindow?
    private var cover: UIView?

    /// Binds the scene's only window. A replaced window retires the previous cover.
    func attach(to window: UIWindow) {
        if self.window !== window {
            cover?.removeFromSuperview(); cover = nil
        }
        self.window = window
        // An uncovered region must draw the system canvas, not UIWindow's
        // default black, during resizes and snapshots.
        window.backgroundColor = .systemBackground
        render()
    }

    func apply(_ event: AppSwitcherPrivacyCoverPolicy.Event) {
        policy.apply(event)
        render()
    }

    private func render() {
        guard let window else { return }
        guard policy.covered else {
            cover?.removeFromSuperview()
            cover = nil
            return
        }
        let view = cover ?? Self.makeCover()
        cover = view
        view.frame = window.bounds
        if view.superview !== window {
            window.addSubview(view)
        }
        window.bringSubviewToFront(view)
    }

    /// Mirrors `StartupLoadingScreen`: system background, the app mark and the
    /// app name. It contains no user data and follows the window's appearance.
    private static func makeCover() -> UIView {
        let root = UIView()
        root.backgroundColor = .systemBackground
        root.isOpaque = true
        root.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        root.layer.zPosition = 1024
        // The cover absorbs touches and hides the covered screen from VoiceOver
        // until the scene is active again.
        root.isUserInteractionEnabled = true
        root.accessibilityViewIsModal = true
        root.isAccessibilityElement = false
        root.accessibilityIdentifier = "app-switcher-privacy-cover"

        let mark = AppSwitcherMarkView()
        let title = UILabel()
        title.text = Bundle.main.object(forInfoDictionaryKey: "CFBundleDisplayName") as? String
        title.font = .systemFont(ofSize: 38, weight: .bold)
        title.textColor = .label
        title.isAccessibilityElement = false
        let lockup = UIStackView(arrangedSubviews: [mark, title])
        lockup.axis = .vertical
        lockup.alignment = .center
        lockup.spacing = 20
        lockup.translatesAutoresizingMaskIntoConstraints = false
        root.addSubview(lockup)
        NSLayoutConstraint.activate([
            mark.widthAnchor.constraint(equalToConstant: 92),
            mark.heightAnchor.constraint(equalToConstant: 92),
            lockup.centerXAnchor.constraint(equalTo: root.centerXAnchor),
            lockup.centerYAnchor.constraint(equalTo: root.centerYAnchor),
        ])
        return root
    }
}

/// The app icon silhouette from `StartupLoadingScreen`: an open white ring and
/// a pale satellite on the primary color, drawn from the same 1024-unit path.
private final class AppSwitcherMarkView: UIView {
    private static let primary = UIColor(red: 0x31 / 255, green: 0x82 / 255, blue: 0xF6 / 255, alpha: 1)
    private static let satellite = UIColor(red: 0xB6 / 255, green: 0xE4 / 255, blue: 0xFC / 255, alpha: 1)
    /// Absolute move and cubic commands only, matching the startup SVG path.
    private static let ring: [[CGFloat]] = [
        [732, 196], [552, 108, 338, 160, 225, 300], [100, 454, 130, 688, 295, 810],
        [455, 930, 679, 902, 811, 748], [913, 629, 914, 465, 826, 349], [784, 294, 738, 312, 746, 359],
        [752, 400, 721, 430, 678, 442], [663, 446, 663, 458, 678, 473], [735, 530, 712, 629, 650, 686],
        [572, 757, 442, 747, 367, 674], [288, 597, 285, 470, 354, 388], [438, 286, 585, 249, 705, 287],
        [758, 312, 772, 243, 732, 196],
    ]

    override init(frame: CGRect) {
        super.init(frame: frame)
        isOpaque = false
        backgroundColor = .clear
        isAccessibilityElement = false
    }

    required init?(coder: NSCoder) {
        super.init(coder: coder)
        isOpaque = false
        backgroundColor = .clear
    }

    override func draw(_: CGRect) {
        let side = min(bounds.width, bounds.height)
        Self.primary.setFill()
        UIBezierPath(roundedRect: CGRect(x: 0, y: 0, width: side, height: side), cornerRadius: side * 0.28).fill()
        // The glyph fills 72% of the tile, centered, like the startup screen.
        let glyph = side * 0.72
        let scale = glyph / 1024
        let inset = (side - glyph) / 2
        func point(_ x: CGFloat, _ y: CGFloat) -> CGPoint {
            CGPoint(x: inset + x * scale, y: inset + y * scale)
        }
        let path = UIBezierPath()
        for command in Self.ring {
            if command.count == 2 {
                path.move(to: point(command[0], command[1]))
            } else {
                path.addCurve(to: point(command[4], command[5]),
                              controlPoint1: point(command[0], command[1]),
                              controlPoint2: point(command[2], command[3]))
            }
        }
        path.close()
        UIColor.white.setFill()
        path.fill()
        Self.satellite.setFill()
        let center = point(669, 358)
        let radius = 56 * scale
        UIBezierPath(ovalIn: CGRect(x: center.x - radius, y: center.y - radius, width: radius * 2, height: radius * 2)).fill()
    }
}
