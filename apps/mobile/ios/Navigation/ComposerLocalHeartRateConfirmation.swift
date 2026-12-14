#if OROT_LITERT_TYPED_PRODUCT_ADMISSION && os(iOS) && !targetEnvironment(simulator) && !targetEnvironment(macCatalyst)
    import UIKit

    /// A validated ordinary-average offer issued by the app-local native peer.
    /// Identity is this exact native object, not a model call label or JS Boolean.
    @MainActor
    final class ComposerLocalHeartRateOffer {
        struct LocalQueryBound {
            let key: String
            let offsetSeconds: Int64
            let fraction: String

            init?(_ key: String) {
                let bytes = Array(key.utf8)
                // The storage format sorts exact decimal fractions without
                // rounding them through Foundation Date or floating point.
                guard (14 ... 38).contains(bytes.count), bytes[12] == 46, bytes.last == 33,
                      bytes.prefix(12).allSatisfy({ (48 ... 57).contains($0) }),
                      let seconds = Int64(String(decoding: bytes.prefix(12), as: UTF8.self))
                else { return nil }
                let fraction = bytes[13 ..< (bytes.count - 1)]
                guard fraction.allSatisfy({ (48 ... 57).contains($0) }), fraction.last != 48
                else { return nil }
                self.key = key
                offsetSeconds = seconds
                self.fraction = String(decoding: fraction, as: UTF8.self)
            }

            var displaySecond: Date {
                Date(timeIntervalSince1970: TimeInterval(offsetSeconds - 100_000_000_000))
            }
        }

        let lower: LocalQueryBound
        let upper: LocalQueryBound
        let timeZone: TimeZone
        private let current: @MainActor () -> Bool

        init?(lowerKey: String, upperKey: String, timeZone: TimeZone, current: @escaping @MainActor () -> Bool) {
            guard let lower = LocalQueryBound(lowerKey), let upper = LocalQueryBound(upperKey),
                  lower.key < upper.key,
                  upper.offsetSeconds - lower.offsetSeconds <= 31 * 86400,
                  upper.offsetSeconds - lower.offsetSeconds != 31 * 86400 ||
                  upper.fraction <= lower.fraction
            else { return nil }
            self.lower = lower
            self.upper = upper
            self.timeZone = timeZone
            self.current = current
        }

        func isCurrent() -> Bool { current() }

        func displayRange() -> String {
            let formatter = DateFormatter()
            formatter.dateStyle = .medium
            formatter.timeStyle = .medium
            formatter.timeZone = timeZone
            func render(_ bound: LocalQueryBound) -> String {
                let date = bound.displaySecond
                let whole = formatter.string(from: date)
                let offset = timeZone.secondsFromGMT(for: date)
                let magnitude = abs(offset)
                let zone = String(format: "UTC%@%02d:%02d:%02d",
                                  offset < 0 ? "-" : "+", magnitude / 3600,
                                  magnitude / 60 % 60, magnitude % 60)
                let fraction = bound.fraction.isEmpty ? "" : " (+0." + bound.fraction + " s)"
                return whole + fraction + " " + zone
            }
            return render(lower) + " → " + render(upper) + " (" + timeZone.identifier + ")"
        }
    }

    /// Created only by the owned UIKit approval action. This is permission
    /// to begin one exact lookup, not permission to publish a source result.
    @MainActor
    final class ComposerApprovedHeartRateRead {
        private let offer: ComposerLocalHeartRateOffer
        private let originalIsCurrent: @MainActor () -> Bool
        private let deadline = ContinuousClock.now.advanced(by: .seconds(30))
        private var consumed = false
        private var revoked = false
        private let didConsume: @MainActor () -> Void

        fileprivate init(offer: ComposerLocalHeartRateOffer,
                         originalIsCurrent: @escaping @MainActor () -> Bool,
                         didConsume: @escaping @MainActor () -> Void)
        {
            self.offer = offer
            self.originalIsCurrent = originalIsCurrent
            self.didConsume = didConsume
        }

        fileprivate func revoke() { revoked = true }

        func consume(for exactOffer: ComposerLocalHeartRateOffer) -> Bool {
            guard !consumed, !revoked, exactOffer === offer, ContinuousClock.now < deadline,
                  UIApplication.shared.isProtectedDataAvailable,
                  originalIsCurrent(), offer.isCurrent()
            else { return false }
            consumed = true
            didConsume()
            return true
        }
    }

    /// Hosts only the original submission's confirmation. A different window
    /// or covering modal cannot accept the pending read on its behalf.
    @MainActor
    final class ComposerLocalHeartRateConfirmation {
        private let offer: ComposerLocalHeartRateOffer
        private let anchor: WindowPresentationAnchor
        private let originalIsCurrent: @MainActor () -> Bool
        private var completion: (@MainActor (ComposerApprovedHeartRateRead?) -> Void)?
        private var observers: [NSObjectProtocol] = []
        private var expiry: Task<Void, Never>?
        private weak var alert: UIAlertController?
        private weak var issued: ComposerApprovedHeartRateRead?

        init(offer: ComposerLocalHeartRateOffer, anchor: WindowPresentationAnchor,
             originalIsCurrent: @escaping @MainActor () -> Bool,
             completion: @escaping @MainActor (ComposerApprovedHeartRateRead?) -> Void)
        {
            self.offer = offer
            self.anchor = anchor
            self.originalIsCurrent = originalIsCurrent
            self.completion = completion
        }

        deinit { observers.forEach { NotificationCenter.default.removeObserver($0) } }

        var ownedController: UIViewController? {
            guard let alert,
                  alert.presentingViewController != nil || alert.viewIfLoaded?.window != nil
            else { return nil }
            return alert
        }

        func present() {
            guard alert == nil, completion != nil, anchor.isCurrent, originalIsCurrent(),
                  UIApplication.shared.isProtectedDataAvailable, offer.isCurrent()
            else { retire(); return }

            let period = offer.displayRange()
            let controller = UIAlertController(
                title: String(localized: "Allow this heart rate lookup?"),
                message: String(localized: "MedGemma will read your average heart rate on this device for this request.") + "\n\n" + period,
                preferredStyle: .alert,
            )
            alert = controller
            controller.addAction(UIAlertAction(title: String(localized: "Cancel"), style: .cancel) { [weak self] _ in
                self?.finish(nil, dismiss: false)
            })
            controller.addAction(UIAlertAction(title: String(localized: "Allow once"), style: .default) { [weak self, weak controller] _ in
                guard let self, let controller, self.alert === controller,
                      self.anchor.presentationIsFrontmost(controller),
                      UIApplication.shared.isProtectedDataAvailable,
                      self.originalIsCurrent(), self.offer.isCurrent()
                else { self?.retire(); return }
                let approved = ComposerApprovedHeartRateRead(
                    offer: self.offer,
                    originalIsCurrent: self.originalIsCurrent,
                    didConsume: { [weak self] in self?.stopObserving() },
                )
                self.issued = approved
                self.finish(approved, dismiss: false)
            })
            for name in [UIApplication.willResignActiveNotification,
                         UIApplication.protectedDataWillBecomeUnavailableNotification]
            {
                observers.append(NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
                    MainActor.assumeIsolated { self?.retire() }
                })
            }
            expiry = Task { @MainActor [weak self] in
                try? await Task.sleep(for: .seconds(30))
                if !Task.isCancelled { self?.retire() }
            }
            anchor.present(controller) { [weak self] shown in
                if !shown { self?.retire() }
            }
        }

        func retire() {
            // Approval can precede the native read. A lock or background/foreground
            // transition in that gap invalidates it, even when the scene returns.
            issued?.revoke()
            stopObserving()
            finish(nil, dismiss: true)
        }

        private func stopObserving() {
            expiry?.cancel()
            expiry = nil
            observers.forEach { NotificationCenter.default.removeObserver($0) }
            observers.removeAll()
        }

        private func finish(_ outcome: ComposerApprovedHeartRateRead?, dismiss: Bool) {
            guard let complete = completion else { return }
            completion = nil
            if outcome == nil { stopObserving() }
            if dismiss, let alert, anchor.presentationRelationshipMatches(alert) {
                alert.dismiss(animated: false)
            }
            complete(outcome)
        }
    }
#endif
