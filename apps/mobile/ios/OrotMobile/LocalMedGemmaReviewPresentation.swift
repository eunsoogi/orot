import UIKit

typealias LocalMedGemmaLiteratureConsentSender =
    (@escaping () -> Bool, @escaping () -> Void) -> Void

/// Copy and layout only. The review controller still owns actions and authorization.
@MainActor
enum LocalMedGemmaReviewPresentation {
    static func title(isPreparing: Bool) -> String {
        isPreparing
            ? String(localized: "Prepare the downloaded MedGemma 2")
            : String(localized: "Review MedGemma 2 download")
    }

    static func explanation(isPreparing: Bool) -> String {
        isPreparing
            ? String(localized: "This checks and copies the downloaded model into protected on-device storage. It needs about 4.8 GB of additional free space during preparation. It does not download again, select the model, or activate it.")
            : String(localized: "First request access on the official model page. Create a fine-grained read token for this model. When you return to Orot, open Review download again and paste the token to request the download. Orot sends the token only to Hugging Face and does not save it. The download uses about 4.7 GB of data. About 9.5 GB of free storage is needed for download and later preparation. Your selected provider does not change.")
    }

    static func nextAction(isPreparing: Bool) -> String {
        isPreparing ? String(localized: "Prepare model") : String(localized: "Download model")
    }

    static func installRows(_ rows: [UIView], in view: UIView) {
        let scroll = UIScrollView()
        let content = UIStackView(arrangedSubviews: rows)
        content.axis = .vertical
        content.spacing = 16
        scroll.translatesAutoresizingMaskIntoConstraints = false
        content.translatesAutoresizingMaskIntoConstraints = false
        scroll.addSubview(content)
        view.addSubview(scroll)
        let safeArea = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            scroll.topAnchor.constraint(equalTo: safeArea.topAnchor),
            scroll.bottomAnchor.constraint(equalTo: view.keyboardLayoutGuide.topAnchor),
            scroll.leadingAnchor.constraint(equalTo: safeArea.leadingAnchor),
            scroll.trailingAnchor.constraint(equalTo: safeArea.trailingAnchor),
            content.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor, constant: 24),
            content.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor, constant: -24),
            content.leadingAnchor.constraint(equalTo: scroll.contentLayoutGuide.leadingAnchor, constant: 24),
            content.trailingAnchor.constraint(equalTo: scroll.contentLayoutGuide.trailingAnchor, constant: -24),
            content.widthAnchor.constraint(equalTo: scroll.frameLayoutGuide.widthAnchor, constant: -48),
        ])
    }
}

#if OROT_LITERT_TYPED_PRODUCT_ADMISSION
    /// Permanent, thread-safe veto. Only the native admitted scene creates the
    /// lease that uses it; this flag is not selection or user approval.
    final class LocalMedGemmaLiteraturePublicationFence: @unchecked Sendable {
        private let lock = NSLock()
        private let deadline = ProcessInfo.processInfo.systemUptime + 120
        private var live = true

        func current() -> Bool {
            lock.withLock { live && ProcessInfo.processInfo.systemUptime < deadline }
        }

        func retire() {
            lock.withLock { live = false }
        }
    }

    /// Owned by the native Settings control, never a React view command.
    @MainActor
    final class LocalMedGemmaLiteratureReview {
        typealias SceneLease = LocalMedGemmaOrdinarySceneSelection.LiteratureReviewLease

        @MainActor
        final class Confirmed {
            private let lease: SceneLease
            private var claimed = false

            fileprivate init(_ lease: SceneLease) {
                self.lease = lease
            }

            /// The eventual protected writer has exactly one claim. The returned
            /// currentness check still needs to fence the durable publication.
            func claim() -> (@Sendable () -> Bool)? {
                guard !claimed, lease.isCurrent else { return nil }
                claimed = true
                return lease.publicationIsCurrent()
            }

            func finish() {
                lease.finish()
            }
        }

        private struct Pending {
            let id: UUID
            let anchor: WindowPresentationAnchor
            let lease: SceneLease
            let sheet: LocalMedGemmaReviewSheetHandle
            let receive: (Confirmed) -> Void
        }

        private let schedule = LocalMedGemmaReviewSchedule()
        private var pending: Pending?
        private var confirmed: Confirmed?

        /// Call only from the native Settings button after the protected writer
        /// has installed the receiver. A render cannot create an approval.
        func present(host: UIView, button: UIButton, receive: @escaping (Confirmed) -> Void) {
            guard pending == nil,
                  let anchor = WindowPresentationAnchor.resolve(from: button),
                  let scene = LocalMedGemmaOrdinarySceneSelection.current(in: anchor.window),
                  let lease = scene.beginLiteratureReview(host: host, action: button)
            else { return }
            confirmed?.finish()
            confirmed = nil
            let id = UUID()
            let sheet = LocalMedGemmaReviewSheetHandle.makeLiterature { [weak self] accepted in
                self?.finish(id, accepted: accepted)
            }
            pending = Pending(id: id, anchor: anchor, lease: lease, sheet: sheet, receive: receive)
            schedule.start(
                window: anchor.window, ttl: 120,
                onKeyLoss: { [weak self] in self?.finish(id, accepted: false) },
                onDeadline: { [weak self] in self?.finish(id, accepted: false) },
            )
            anchor.present(sheet.controller) { [weak self, closeIfOwned = sheet.closeIfOwned] presented in
                guard let self, pending?.id == id else { closeIfOwned(); return }
                if !presented {
                    finish(id, accepted: false)
                }
            }
        }

        func retire() {
            confirmed?.finish()
            confirmed = nil
            if let id = pending?.id {
                finish(id, accepted: false)
            }
        }

        private func finish(_ id: UUID, accepted: Bool) {
            guard let work = pending, work.id == id else { return }
            pending = nil
            schedule.cancelDeadline()
            schedule.removeWindowObserver()
            work.sheet.invalidateAuthorization()
            guard accepted, work.lease.isCurrent,
                  work.anchor.presentationIsFrontmost(work.sheet.controller)
            else {
                work.lease.finish()
                work.sheet.closeIfOwned()
                return
            }
            let receipt = Confirmed(work.lease)
            confirmed = receipt
            work.receive(receipt)
        }
    }
#endif
