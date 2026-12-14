#if OROT_LITERT_TYPED_PRODUCT_ADMISSION && os(iOS) && !targetEnvironment(simulator) && !targetEnvironment(macCatalyst)
    import UIKit

    /// A validated ordinary-average offer issued by the app-local native peer.
    /// Identity is this exact native object, not a model call label or JS Boolean.
    @MainActor
    final class ComposerLocalHeartRateOffer {
        let period: DateInterval
        let timeZone: TimeZone
        private let current: @MainActor () -> Bool

        init?(period: DateInterval, timeZone: TimeZone, current: @escaping @MainActor () -> Bool) {
            guard period.duration.isFinite, period.duration > 0,
                  period.start.timeIntervalSince1970.isFinite,
                  period.end.timeIntervalSince1970.isFinite
            else { return nil }
            self.period = period
            self.timeZone = timeZone
            self.current = current
        }

        func isCurrent() -> Bool { current() }
    }

    /// Created only by the owned UIKit approval action. This is permission
    /// to begin one exact lookup, not permission to publish a source result.
    @MainActor
    final class ComposerApprovedHeartRateRead {
        private let offer: ComposerLocalHeartRateOffer
        private let originalIsCurrent: @MainActor () -> Bool
        private let deadline = ContinuousClock.now.advanced(by: .seconds(30))
        private var consumed = false

        fileprivate init(offer: ComposerLocalHeartRateOffer, originalIsCurrent: @escaping @MainActor () -> Bool) {
            self.offer = offer
            self.originalIsCurrent = originalIsCurrent
        }

        func consume(for exactOffer: ComposerLocalHeartRateOffer) -> Bool {
            guard !consumed, exactOffer === offer, ContinuousClock.now < deadline,
                  UIApplication.shared.isProtectedDataAvailable,
                  originalIsCurrent(), offer.isCurrent()
            else { return false }
            consumed = true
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

        init(offer: ComposerLocalHeartRateOffer, anchor: WindowPresentationAnchor,
             originalIsCurrent: @escaping @MainActor () -> Bool,
             completion: @escaping @MainActor (ComposerApprovedHeartRateRead?) -> Void)
        {
            self.offer = offer
            self.anchor = anchor
            self.originalIsCurrent = originalIsCurrent
            self.completion = completion
        }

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

            let formatter = DateIntervalFormatter()
            formatter.dateStyle = .medium
            formatter.timeStyle = .short
            formatter.timeZone = offer.timeZone
            let period = formatter.string(from: offer.period.start, to: offer.period.end)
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
                let approved = ComposerApprovedHeartRateRead(offer: self.offer, originalIsCurrent: self.originalIsCurrent)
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

        func retire() { finish(nil, dismiss: true) }

        private func finish(_ outcome: ComposerApprovedHeartRateRead?, dismiss: Bool) {
            guard let complete = completion else { return }
            completion = nil
            expiry?.cancel()
            expiry = nil
            observers.forEach { NotificationCenter.default.removeObserver($0) }
            observers.removeAll()
            if dismiss, let alert, anchor.presentationRelationshipMatches(alert) {
                alert.dismiss(animated: false)
            }
            complete(outcome)
        }
    }
#endif
