import CoreFoundation
import React
import UIKit

/// Native positive eligibility is derived from the actual attached host view,
/// not the projection of selected state exported to React.
@MainActor
final class ConversationPhotoRouteMountView: UIView {
    private weak var witnessWindow: UIWindow?
    private var witness: ConversationPhotoRouteOwner.Witness?
    private var notified: ConversationPhotoRouteOwner.SessionHint?

    @objc var logicalGeneration: NSString? {
        didSet {
            guard logicalGeneration != oldValue else { return }
            detachWitness()
            setNeedsLayout()
        }
    }

    @objc var durableSession: NSDictionary? {
        didSet { publishSessionHint() }
    }

    @objc var onDurableMount: RCTDirectEventBlock? {
        didSet { publishSessionHint() }
    }

    init() {
        super.init(frame: .zero)
        isUserInteractionEnabled = false
        isAccessibilityElement = false
        accessibilityElementsHidden = true
        NotificationCenter.default.addObserver(
            self, selector: #selector(activateLayout), name: UIWindow.didBecomeKeyNotification, object: nil,
        )
        NotificationCenter.default.addObserver(
            self, selector: #selector(activateLayout), name: UIScene.didActivateNotification, object: nil,
        )
    }

    required init?(coder _: NSCoder) {
        nil
    }

    static func retire(in scene: UIScene, window: UIWindow?) {
        guard let window, window.windowScene === scene,
              (UIApplication.shared.delegate as? AppDelegate)?.window === window else { return }
        ConversationPhotoRouteOwner.shared.retireLogicalRoute()
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        if witnessWindow !== window {
            detachWitness()
        }
        if window != nil {
            setNeedsLayout()
        }
    }

    @objc private func activateLayout(_ note: Notification) {
        let activation = note.object as AnyObject?
        guard activation === window || activation === window?.windowScene else { return }
        setNeedsLayout()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        guard let window = currentWindow() else { detachWitness(); return }
        guard witness == nil, let logicalGeneration,
              let expected = UUID(uuidString: logicalGeneration as String) else { return }
        witness = ConversationPhotoRouteOwner.shared.claimAttachedView(generation: expected) { [weak self] in
            self?.currentWitness != nil
        }
        if witness != nil {
            witnessWindow = window
            publishSessionHint()
        }
        #if OROT_TESTS
            if let currentWitness {
                ConversationPhotoRouteOwner.shared.observeProvenNativeMount(currentWitness)
            }
        #endif
    }

    private func publishSessionHint() {
        guard let witness else { return }
        let hint: ConversationPhotoRouteOwner.SessionHint? = if let data = durableSession, data.count == 2, let id = data["id"] as? String,
                                                                (1 ... 512).contains(id.utf8.count), !id.contains("\0"),
                                                                let version = data["version"] as? NSNumber, CFGetTypeID(version) != CFBooleanGetTypeID(),
                                                                (0 ... 9_007_199_254_740_991).contains(version.doubleValue),
                                                                Double(version.int64Value) == version.doubleValue
        {
            .init(id: id, version: version.int64Value)
        } else {
            nil
        }
        ConversationPhotoRouteOwner.shared.updateAttachedSession(hint, attachment: witness)
        if hint == nil {
            notified = nil
        }
        guard let hint, let event = onDurableMount, let logicalGeneration, currentWitness != nil,
              notified != hint else { return }
        notified = hint
        event(["generation": logicalGeneration, "id": hint.id, "version": hint.version])
    }

    /// Rechecked by the same native mount probe when the photo terminal is bound, offered or echoed.
    var currentWitness: ConversationPhotoRouteOwner.Witness? {
        guard let witness, let window = currentWindow(),
              witnessWindow === window,
              ConversationPhotoRouteOwner.shared.isCurrent(witness) else { return nil }
        return witness
    }

    private func detachWitness() {
        if let witness {
            ConversationPhotoRouteOwner.shared.detach(witness)
        }
        witnessWindow = nil
        witness = nil
        notified = nil
    }

    private func currentWindow() -> UIWindow? {
        let app = UIApplication.shared
        guard let window, let delegate = app.delegate as? AppDelegate,
              delegate.window === window,
              delegate.currentEncounterProtectionGeneration(in: app) != nil,
              window.isKeyWindow, !window.isHidden,
              window.windowScene?.activationState == .foregroundActive,
              let root = window.rootViewController?.viewIfLoaded, isDescendant(of: root),
              let region = superview?.convert(frame, to: window),
              !region.isEmpty, region.intersects(window.bounds) else { return nil }
        var ancestor: UIView? = self
        while let view = ancestor {
            guard !view.isHidden, view.alpha > 0 else { return nil }
            if view === window {
                return window
            }
            ancestor = view.superview
        }
        return nil
    }
}

@objc(ConversationPhotoRouteMountViewManager)
final class ConversationPhotoRouteMountViewManager: RCTViewManager {
    override static func requiresMainQueueSetup() -> Bool {
        true
    }

    override func view() -> UIView! {
        MainActor.assumeIsolated { ConversationPhotoRouteMountView() }
    }
}

extension ConversationExecutionModule {
    /// Both blocking methods are lock-only. Calling UIKit here could deadlock
    /// React's synchronous native bridge while it waits for this return.
    @objc func capturePhotoRouteGeneration() -> NSString {
        ConversationPhotoRouteOwner.shared.captureLogicalGeneration().uuidString as NSString
    }

    @objc func retirePhotoRouteGeneration() -> NSNumber {
        ConversationPhotoRouteOwner.shared.retireLogicalRoute()
        return true
    }
}
