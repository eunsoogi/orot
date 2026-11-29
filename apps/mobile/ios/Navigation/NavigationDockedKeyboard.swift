import UIKit

/// Publishes this key window's docked overlap and recovers missed opens from its local guide.
@MainActor
final class NavigationDockedKeyboard: NSObject {
    private enum Evidence {
        case unknown, hidden(CGFloat?, CGRect), screen(CGRect)
    }

    private weak var window: UIWindow?
    private var evidence = Evidence.unknown
    private var probe: LayoutProbe?
    private var generation = 0
    private var diagnostics = NavigationDockedKeyboardDiagnostics()
    private let guideFrame: @MainActor (UIView, UIWindow) -> CGRect
    var changed: (() -> Void)?

    init(guideFrame: @escaping @MainActor (UIView, UIWindow) -> CGRect = { root, window in
        root.convert(root.keyboardLayoutGuide.layoutFrame, to: window)
    }) {
        self.guideFrame = guideFrame
        super.init()
        let center = NotificationCenter.default
        for name in [
            UIResponder.keyboardWillChangeFrameNotification, UIResponder.keyboardDidChangeFrameNotification,
            UIResponder.keyboardWillShowNotification, UIResponder.keyboardDidShowNotification, UIResponder.keyboardWillHideNotification,
        ] {
            center.addObserver(self, selector: #selector(keyboardChanged), name: name, object: nil)
        }
        for name in [UIWindow.didBecomeKeyNotification, UIWindow.didResignKeyNotification] {
            center.addObserver(self, selector: #selector(keyStatusChanged), name: name, object: nil)
        }
    }

    deinit { NotificationCenter.default.removeObserver(self) }

    func attach(to next: UIWindow?) {
        guard window !== next else { return }
        generation += 1
        probe?.removeFromSuperview()
        probe = nil
        evidence = .unknown
        window = next
        installProbe()
        let lease = generation
        DispatchQueue.main.async { [weak self] in
            // A root can finish attaching after the sensor enters the window.
            guard let self, generation == lease else { return }
            installProbe()
            changed?()
        }
    }

    /// Observe window-owned guide changes even when the React viewport doesn't resize.
    private func installProbe() {
        guard probe == nil, let window, window.isKeyWindow, let root = fullRoot(in: window) else { return }
        let marker = LayoutProbe(frame: .zero)
        let lease = generation
        marker.changed = { [weak self, weak marker] publish in
            guard let self, let marker, probe === marker, generation == lease,
                  marker.window === self.window
            else { return }
            if !publish, let window = self.window, window.isKeyWindow, case let .hidden(top, bounds) = evidence {
                // Sample reversals before coalesced publication without reentering React layout.
                _ = resolveHiddenGuide(in: window, prior: top, bounds: bounds)
            }
            if publish {
                changed?()
            }
        }
        marker.translatesAutoresizingMaskIntoConstraints = false
        marker.isUserInteractionEnabled = false
        marker.accessibilityElementsHidden = true
        root.addSubview(marker)
        NSLayoutConstraint.activate([
            marker.topAnchor.constraint(equalTo: root.keyboardLayoutGuide.topAnchor),
            marker.bottomAnchor.constraint(equalTo: root.bottomAnchor),
            marker.leadingAnchor.constraint(equalTo: root.leadingAnchor),
            marker.widthAnchor.constraint(equalToConstant: 0),
        ])
        probe = marker
    }

    @objc private func keyStatusChanged(_ note: Notification) {
        guard let window, note.object as? UIWindow === window else { return }
        evidence = .unknown
        generation += 1
        probe?.removeFromSuperview()
        probe = nil
        installProbe()
        changed?()
    }

    @objc private func keyboardChanged(_ note: Notification) {
        if NavigationDockedKeyboardDiagnostics.enabled {
            let owner = window.flatMap { $0.isKeyWindow ? $0.windowScene?.screen : nil }
            let ownership = if owner == nil {
                "no-key-owner"
            } else if note.userInfo?[UIResponder.keyboardIsLocalUserInfoKey] as? Bool == false {
                "nonlocal"
            } else if let source = note.object as? UIScreen {
                source === owner ? "same-screen" : "foreign-screen"
            } else {
                "unspecified"
            }
            diagnostics.observe("notification", ownership)
        }
        guard let window, window.isKeyWindow, let screen = window.windowScene?.screen,
              (note.object as? UIScreen).map({ $0 === screen }) ?? true,
              (note.userInfo?[UIResponder.keyboardIsLocalUserInfoKey] as? Bool) != false
        else { return }
        if note.name == UIResponder.keyboardWillHideNotification {
            // UIKit's guide may still contain the old keyboard until dismissal lays out.
            evidence = .hidden(dockedGuide(in: window)?.minY, window.bounds)
        } else {
            guard let value = note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? NSValue else { return }
            let screenFrame = value.cgRectValue
            // A trailing non-docking notification cannot supersede a known hide.
            if case .hidden = evidence,
               note.name != UIResponder.keyboardWillShowNotification,
               note.name != UIResponder.keyboardDidShowNotification,
               Self.overlap(window.convert(screenFrame, from: screen.coordinateSpace), in: window.bounds) == nil
            {
                return
            }
            evidence = .screen(screenFrame)
        }
        changed?()
    }

    func frame(in expected: UIWindow) -> CGRect? {
        guard expected === window, expected.isKeyWindow else {
            diagnostics.observe("frame", "no-key-owner")
            return nil
        }
        let enabled = NavigationDockedKeyboardDiagnostics.enabled
        let guide = enabled ? dockedGuide(in: expected) : nil
        if enabled {
            diagnostics.observe("guide", guide == nil ? "not-docked" : "docked")
        }
        switch evidence {
        case let .hidden(top, bounds):
            let reopened = resolveHiddenGuide(in: expected, prior: top, bounds: bounds)
            diagnostics.observe("frame", reopened == nil ? "hidden" : "guide-overlap")
            return reopened
        case let .screen(screenFrame):
            guard let screen = expected.windowScene?.screen else { return nil }
            if let overlap = Self.overlap(expected.convert(screenFrame, from: screen.coordinateSpace), in: expected.bounds) {
                diagnostics.observe("frame", "notification-overlap")
                return overlap
            }
            // A screen frame can miss this window even when its local guide proves a dock.
            let fallback = enabled ? guide : dockedGuide(in: expected)
            diagnostics.observe("frame", fallback == nil ? "notification-miss" : "guide-overlap")
            return fallback
        case .unknown:
            let fallback = enabled ? guide : dockedGuide(in: expected)
            diagnostics.observe("frame", fallback == nil ? "unknown-no-dock" : "guide-overlap")
            return fallback
        }
    }

    /// Dismissal makes the dock retreat downward; a material upward reversal proves a renewed overlap.
    private func resolveHiddenGuide(in window: UIWindow, prior: CGFloat?, bounds: CGRect) -> CGRect? {
        guard fullRoot(in: window) != nil else { return nil }
        let guide = dockedGuide(in: window)
        // A coordinate-space change is not a keyboard reversal; establish a fresh baseline.
        let baseline = bounds == window.bounds ? prior : nil
        if let guide, guide.minY + 1 >= (baseline ?? guide.minY) {
            evidence = .hidden(max(baseline ?? guide.minY, guide.minY), window.bounds)
            return nil
        }
        evidence = .unknown
        return guide
    }

    private func dockedGuide(in expected: UIWindow) -> CGRect? {
        guard let root = fullRoot(in: expected), !root.keyboardLayoutGuide.followsUndockedKeyboard else { return nil }
        // UIKit reports just the home-indicator safe area when undocked or hidden.
        let frame = guideFrame(root, expected)
        guard frame.height > root.safeAreaInsets.bottom + 1 else { return nil }
        return Self.overlap(frame, in: expected.bounds)
    }

    private func fullRoot(in window: UIWindow) -> UIView? {
        guard let root = window.rootViewController?.viewIfLoaded, root.window === window,
              root.convert(root.bounds, to: window).equalTo(window.bounds)
        else { return nil }
        return root
    }

    static func overlap(_ frame: CGRect, in windowBounds: CGRect) -> CGRect? {
        guard [frame.minX, frame.minY, frame.width, frame.height].allSatisfy(\.isFinite),
              frame.maxY + 1 >= windowBounds.maxY, frame.minY > windowBounds.minY
        else { return nil }
        let result = frame.intersection(windowBounds)
        return result.isEmpty ? nil : result
    }

    private final class LayoutProbe: UIView {
        var changed: ((Bool) -> Void)?
        private var scheduled = false

        override func layoutSubviews() {
            super.layoutSubviews()
            changed?(false)
            guard !scheduled else { return }
            scheduled = true
            // Publish after the guide and viewport are laid out; never update React during UIKit layout.
            DispatchQueue.main.async { [weak self] in
                guard let self else { return }
                scheduled = false
                changed?(true)
            }
        }
    }
}
