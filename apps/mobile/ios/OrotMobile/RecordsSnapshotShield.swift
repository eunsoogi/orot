import UIKit

/// A local presentation guard, not authority to read a record. Production
/// Records must arm this from its exact mounted native root before exposing rows.
@MainActor
final class RecordsSnapshotShield {
    private let localOnly: Bool
    private weak var owner: UIView?
    private weak var window: UIWindow?
    private weak var scene: UIWindowScene?
    private var cover: UIView?
    private var previousAccessibilityHidden: Bool?
    private var generation = 0
    private var suspended = false
    private var locked = false
    private var parkedGeneration: Int?
    private var coverChanged: ((Int, Bool) -> Void)?

    init(localOnly: Bool = false) {
        self.localOnly = localOnly
    }

    /// Arms an exact attached owner. Replacing the owner cannot reveal an
    /// already covered surface; the new owner must acknowledge a fresh frame.
    func arm(owner: UIView, in window: UIWindow, scene: UIWindowScene, coverChanged: ((Int, Bool) -> Void)? = nil) -> Int? {
        guard window.windowScene === scene, owner.window === window,
              self.window == nil || self.window === window,
              self.scene == nil || self.scene === scene,
              cover == nil || self.owner === owner, !suspended, !locked,
              scene.activationState == .foregroundActive,
              UIApplication.shared.isProtectedDataAvailable
        else { return nil }
        if self.owner !== owner {
            restoreAccessibility()
            generation += 1
            self.owner = owner
        }
        self.window = window
        self.scene = scene
        self.coverChanged = coverChanged
        return generation
    }

    /// Parking preserves identity only; no pixel or accessibility authority is granted while detached.
    func parkUncoveredOwner(_ view: UIView, in window: UIWindow) -> Int? {
        guard localOnly, owner === view, self.window === window,
              let scene, window.windowScene === scene, view.window == nil,
              cover == nil, !locked, parkedGeneration == nil,
              UIApplication.shared.isProtectedDataAvailable
        else { return nil }
        parkedGeneration = generation
        return generation
    }

    enum ParkedResume { case waitingForActivation, resumed, retired }

    func resumeParkedOwner(_ view: UIView, generation stamp: Int) -> ParkedResume {
        guard parkedGeneration == stamp, generation == stamp,
              owner === view, let window, view.window === window,
              let scene, window.windowScene === scene,
              cover == nil, !locked, UIApplication.shared.isProtectedDataAvailable
        else { return .retired }
        guard !suspended, scene.activationState == .foregroundActive else { return .waitingForActivation }
        parkedGeneration = nil
        return .resumed
    }

    func conceal(in window: UIWindow, scene: UIWindowScene) {
        guard self.window === window, self.scene === scene,
              window.windowScene === scene,
              owner?.window === window || cover?.superview === window
        else { return }
        generation += 1
        hideAccessibility()
        let blanket = cover ?? makeCover()
        cover = blanket
        guard let target = localOnly ? owner : window else { return }
        blanket.frame = target.bounds
        if blanket.superview !== target {
            target.addSubview(blanket)
        }
        target.bringSubviewToFront(blanket)
        diagnoseCover(.installed)
        coverChanged?(generation, false)
    }

    func sceneSuspended(in window: UIWindow, scene: UIWindowScene) {
        guard self.window === window, self.scene === scene else { return }
        suspended = true
        // Ordinary multitasking should snapshot the same mounted screen. A real
        // or already-pending protection cover must still follow the window.
        if locked || !UIApplication.shared.isProtectedDataAvailable || cover != nil {
            conceal(in: window, scene: scene)
        }
    }

    func sceneResumed(in window: UIWindow, scene: UIWindowScene) {
        guard self.window === window, self.scene === scene else { return }
        suspended = false
        localizeOrRetire()
    }

    func protectionWillLock(in window: UIWindow, scene: UIWindowScene) {
        guard self.window === window, self.scene === scene else { return }
        locked = true
        if parkedGeneration != nil {
            generation += 1
        }
        conceal(in: window, scene: scene)
    }

    func protectionDidUnlock(in window: UIWindow, scene: UIWindowScene) {
        guard self.window === window, self.scene === scene else { return }
        locked = false
        localizeOrRetire()
    }

    /// UIKit activity alone does not acknowledge a safe React frame.
    func coveredGeneration(for owner: UIView) -> Int? {
        guard self.owner === owner, let window, owner.window === window,
              cover?.superview === window || cover?.superview === owner
        else { return nil }
        return generation
    }

    /// Diagnostic observation of the same owner after layout, independent of JS cover delivery.
    func isUncoveredPresentation(owner: UIView) -> Bool {
        guard let window, let scene else { return false }
        return self.owner === owner && owner.window === window && window.windowScene === scene &&
            !suspended && !locked && cover == nil && parkedGeneration == nil &&
            scene.activationState == .foregroundActive && UIApplication.shared.isProtectedDataAvailable
    }

    /// Call only from the exact native owner after a newly admitted commit.
    /// A generic JS foreground flag is never sufficient.
    func acknowledgePresented(owner: UIView, generation: Int) -> Bool {
        guard let window, let scene, self.owner === owner, owner.window === window,
              generation == self.generation, window.windowScene === scene,
              !suspended, !locked,
              scene.activationState == .foregroundActive,
              UIApplication.shared.isProtectedDataAvailable,
              cover?.superview === window || cover?.superview === owner
        else { return false }
        cover?.removeFromSuperview()
        cover = nil
        restoreAccessibility()
        diagnoseCover(.released)
        return true
    }

    /// The exact window is being disconnected, so no future owner can reuse its ticket.
    func disconnect(_ scene: UIWindowScene) {
        guard self.scene === scene else { return }
        generation += 1
        let hadCover = cover != nil
        cover?.removeFromSuperview()
        cover = nil
        restoreAccessibility()
        owner = nil
        window = nil
        self.scene = nil
        coverChanged = nil
        suspended = false
        locked = false
        parkedGeneration = nil
        if hadCover {
            diagnoseCover(.released)
        }
    }

    func ownerDetached(_ view: UIView) {
        guard owner === view, view.window !== window else { return }
        retireDetachedOwnerIfSafe()
    }

    private func localizeOrRetire() {
        // A parked tab has no pixels; real protection loss advances its generation.
        guard let window, let scene, !suspended, !locked, parkedGeneration == nil,
              window.windowScene === scene, scene.activationState == .foregroundActive,
              UIApplication.shared.isProtectedDataAvailable
        else { return }
        guard let owner, owner.window === window else {
            retireDetachedOwnerIfSafe()
            return
        }
        guard let cover else { return }
        if cover.superview === window {
            cover.frame = owner.bounds
            owner.addSubview(cover)
            owner.bringSubviewToFront(cover)
            diagnoseCover(.localized)
        }
        if cover.superview === owner {
            coverChanged?(generation, true)
        }
    }

    func hasLocalCover(for owner: UIView) -> Bool {
        self.owner === owner && cover?.superview === owner
    }

    func mayPresentLocalCover(for owner: UIView) -> Bool {
        !suspended && !locked && scene?.activationState == .foregroundActive
            && UIApplication.shared.isProtectedDataAvailable && hasLocalCover(for: owner)
    }

    func keepLocalCoverInFront(of owner: UIView) {
        guard self.owner === owner, let cover, cover.superview === owner else { return }
        cover.frame = owner.bounds
        owner.bringSubviewToFront(cover)
    }

    private func retireDetachedOwnerIfSafe() {
        guard let window, let scene, owner?.window !== window, !suspended, !locked,
              window.windowScene === scene, scene.activationState == .foregroundActive,
              UIApplication.shared.isProtectedDataAvailable
        else { return }
        disconnect(scene)
    }

    func diagnoseCover(_ event: NativeForegroundDiagnostics.Event) {
        guard NativeForegroundDiagnostics.enabled else { return }
        NativeForegroundDiagnostics.cover(event, localOnly: localOnly, state: diagnosticCoverState)
    }

    /// Reports UIKit view state, not a readback of the composited screen.
    var diagnosticCoverState: NativeForegroundDiagnostics.CoverState {
        guard let cover, let window, cover.window === window else { return .absent }
        return NativeForegroundDiagnostics.isAttachedAndShown(cover, in: window)
            ? (cover.superview === window ? .shownInWindow : .shownInOwner)
            : .attachedNotShown
    }

    private func hideAccessibility() {
        guard let owner, previousAccessibilityHidden == nil else { return }
        previousAccessibilityHidden = owner.accessibilityElementsHidden
        owner.accessibilityElementsHidden = true
    }

    private func restoreAccessibility() {
        if let previousAccessibilityHidden {
            owner?.accessibilityElementsHidden = previousAccessibilityHidden
        }
        previousAccessibilityHidden = nil
    }

    private func makeCover() -> UIView {
        let result = UIView()
        result.backgroundColor = .systemBackground
        result.isOpaque = true
        result.layer.zPosition = 1024
        result.isUserInteractionEnabled = true
        result.accessibilityViewIsModal = true
        result.isAccessibilityElement = false
        result.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        return result
    }
}
