import React
import UIKit

/// React supplies a route correlation key. Only an attached UIKit Settings
/// view can claim it and present the native consent action.
@MainActor
@objc(OwnedPhotoSettingsAnchor)
final class OwnedPhotoSettingsAnchor: UIView {
    private weak static var mounted: OwnedPhotoSettingsAnchor?
    private nonisolated static let admission = Admission()
    private var issued: String?
    private var announced = false
    private var notices: [UUID: @MainActor () -> Void] = [:]
    @objc var routeToken: NSString? {
        didSet {
            if routeToken != oldValue {
                detach()
            }
            setNeedsLayout()
        }
    }

    @objc var onAnchorReady: RCTDirectEventBlock? {
        didSet { notifyIfReady() }
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        if window == nil {
            detach()
        } else {
            setNeedsLayout()
        }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        guard issued == nil, let raw = routeToken as String?,
              ConversationPhotoSettingsEnrollmentIssuer.Selection.isGeneration(raw), currentWindow() != nil
        else { return }
        guard Self.admission.claim(raw) else { return }
        let previous = Self.mounted
        Self.mounted = self
        previous?.detach()
        issued = raw
        notifyIfReady()
    }

    static func current(_ token: String) -> OwnedPhotoSettingsAnchor? {
        guard let view = mounted, view.issued == token, isCurrentToken(token),
              view.currentWindow() != nil else { return nil }
        return view
    }

    nonisolated static func isCurrentToken(_ token: String) -> Bool {
        admission.access { $0 == token }
    }

    nonisolated static func whileStable(_ finalize: () -> Bool) -> Bool {
        admission.access { _ in finalize() }
    }

    nonisolated static func retire(_ token: String) {
        admission.retire(token)
        Task { @MainActor in
            if mounted?.issued == token {
                mounted?.detach()
            }
        }
    }

    func reviewOwner(token: String) -> ConversationPhotoSettingsEnrollmentIssuer.ReviewOwner {
        .init(isCurrent: { [weak self] in
            guard let self else { return false }
            return Self.current(token) === self
        }, observeLoss: { [weak self] handler in
            guard let self, Self.current(token) === self else { handler(); return {} }
            let key = UUID()
            notices[key] = handler
            return { [weak self] in _ = self?.notices.removeValue(forKey: key) }
        })
    }

    func presenter() -> UIViewController? {
        guard let root = currentWindow()?.rootViewController else { return nil }
        var target = root
        while let presented = target.presentedViewController {
            target = presented
        }
        return target.viewIfLoaded?.window === window ? target : nil
    }

    private func detach() {
        if let issued {
            Self.admission.retire(issued)
        }
        issued = nil
        announced = false
        if Self.mounted === self {
            Self.mounted = nil
        }
        let callbacks = notices
        notices.removeAll()
        for callback in callbacks.values {
            callback()
        }
    }

    private func notifyIfReady() {
        guard !announced, let issued, let event = onAnchorReady else { return }
        announced = true
        event(["token": issued])
    }

    private func currentWindow() -> UIWindow? {
        guard let window, window.isKeyWindow, !window.isHidden,
              window.windowScene?.activationState == .foregroundActive,
              UIApplication.shared.applicationState == .active, UIApplication.shared.isProtectedDataAvailable,
              let root = window.rootViewController?.viewIfLoaded, isDescendant(of: root),
              !bounds.isEmpty else { return nil }
        var ancestor: UIView? = self
        while let view = ancestor {
            if view.isHidden || view.alpha == 0 {
                return nil
            }
            if view === window {
                return window
            }
            ancestor = view.superview
        }
        return nil
    }

    private final class Admission: @unchecked Sendable {
        private let lock = NSRecursiveLock()
        private var token: String?
        /// Route keys are random and never reissued in this process.
        private var retired = Set<String>()

        func access<T>(_ body: (String?) -> T) -> T {
            lock.withLock { body(token) }
        }

        func claim(_ candidate: String) -> Bool {
            lock.withLock {
                guard token == nil, !retired.contains(candidate) else { return false }
                token = candidate
                return true
            }
        }

        func retire(_ candidate: String) {
            lock.withLock {
                retired.insert(candidate)
                if token == candidate {
                    token = nil
                }
            }
        }
    }
}

@objc(OwnedPhotoSettingsAnchorManager)
final class OwnedPhotoSettingsAnchorManager: RCTViewManager {
    override static func requiresMainQueueSetup() -> Bool {
        true
    }

    override func view() -> UIView! {
        MainActor.assumeIsolated { OwnedPhotoSettingsAnchor(frame: .zero) }
    }
}
