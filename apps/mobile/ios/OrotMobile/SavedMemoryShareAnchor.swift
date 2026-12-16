import UIKit

/// A retained screen can keep its UIKit subtree when covered. Pin the actual
/// mounted row, its unique read container, browser and foreground window.
/// Detaching even temporarily retires this tap, never the displayed list.
@MainActor
final class SavedMemoryShareAnchor: UIView {
    private weak var entry: UIView?
    private weak var browser: UIView?
    private weak var host: UIView?
    private weak var scene: UIWindowScene?
    private var attached = false
    private var entryID = ""
    private var hostID = ""
    private var protection = ""
    private var windowGeneration: UUID?

    private static func containingBrowser(for host: UIView) -> UIView? {
        sequence(first: host, next: { $0.superview }).first { view in
            view.accessibilityIdentifier == "saved-memory-browser"
        }
    }

    static func capture(id: String, attachment: String) -> SavedMemoryShareAnchor? {
        let app = UIApplication.shared
        let entryID = "saved-memory-entry-manual-history:" + id
        let hostID = "saved-memory-share-host-" + attachment
        guard let delegate = app.delegate as? AppDelegate,
              let protection = delegate.currentEncounterProtectionGeneration(in: app),
              let host = WindowPresentationAnchor.strictlyVisibleView(hostID),
              let entry = WindowPresentationAnchor.strictlyVisibleView(entryID),
              let window = host.window, window === delegate.window,
              let browser = containingBrowser(for: host),
              entry.isDescendant(of: host)
        else { return nil }

        let owner = SavedMemoryShareAnchor(frame: .zero)
        owner.isUserInteractionEnabled = false
        owner.accessibilityElementsHidden = true
        owner.entry = entry
        owner.browser = browser
        owner.host = host
        owner.scene = window.windowScene
        owner.protection = protection
        owner.windowGeneration = delegate.dailyReportWindowGeneration
        owner.entryID = entryID
        owner.hostID = hostID
        host.addSubview(owner)
        owner.attached = true
        guard owner.visibleRect != nil else {
            owner.removeFromSuperview()
            return nil
        }
        return owner
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        if window == nil {
            attached = false
        }
    }

    /// Intersect every clipping ancestor, including the real scroll viewport.
    /// The activity itself covers the row at delivery, so hit-testing applies
    /// only before presentation.
    private var visibleRect: CGRect? {
        let app = UIApplication.shared
        guard attached, let host, let window, let scene, let entry, let browser,
              superview === host, host.window === window, window.windowScene === scene,
              let delegate = app.delegate as? AppDelegate, delegate.window === window,
              windowGeneration == delegate.dailyReportWindowGeneration,
              protection == delegate.currentEncounterProtectionGeneration(in: app),
              scene.activationState == .foregroundActive, window.isKeyWindow,
              host.accessibilityIdentifier == hostID, entry.accessibilityIdentifier == entryID,
              browser.accessibilityIdentifier == "saved-memory-browser",
              entry.isDescendant(of: host), host.isDescendant(of: browser)
        else { return nil }
        var visible = entry.convert(entry.bounds, to: window).intersection(window.bounds)
        var ancestor: UIView? = entry
        while let view = ancestor {
            guard !view.isHidden, view.alpha > 0.01, !view.accessibilityElementsHidden else { return nil }
            if view.clipsToBounds || view === host {
                visible = visible.intersection(view.convert(view.bounds, to: window))
            }
            ancestor = view.superview
        }
        return visible.isEmpty ? nil : visible
    }

    var isAttached: Bool {
        visibleRect != nil
    }

    func anchor() -> WindowPresentationAnchor? {
        guard let host, let window, let rect = visibleRect,
              let hit = window.hitTest(CGPoint(x: rect.midX, y: rect.midY), with: nil),
              hit.isDescendant(of: host)
        else { return nil }
        return WindowPresentationAnchor.resolve(from: host, sourceRect: host.convert(rect, from: window))
    }
}
