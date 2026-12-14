#if OROT_LITERT_TYPED_PRODUCT_ADMISSION || (OROT_LITERT_PRODUCT_SETUP && OROT_LITERT_PAIRED_CPU_V2_LINKED && OROT_LITERT_ORDINARY_TURN_OWNER) || (OROT_LITERT_SIGNED_ORDINARY_OWNER && OROT_LITERT_SIGNED_PRODUCT_SETUP && OROT_LITERT_LLGUIDANCE_SIGNED_ATTESTATION)
    import UIKit

    /// Dedicated native Settings selection registration. This is not the download
    /// confirmation and does not read or change the shared app provider settings.
    @MainActor
    final class LocalMedGemmaOrdinarySettingsSelection: NSObject {
        struct Copy {
            let title: String
            let explanation: String
            let cancel: String
            let confirm: String
            let actionTitle: String
            let selectedTitle: String
        }

        private weak var host: UIView?
        private weak var button: UIButton?
        private var pending: UUID?
        private var verificationTask: Task<Void, Never>?
        private weak var reviewedWindow: UIWindow?
        private let copy: Copy
        private let onPreparedUnavailable: () -> Void
        private let onPresentedSelection: (Bool) -> Void
        private let onChoiceReadbackFailed: () -> Void

        /// The native Settings owner passes only a dedicated local-model choice
        /// button. Never pass the download/preparation action or a React command.
        init(
            host: UIView, ordinarySelectionButton: UIButton, copy: Copy,
            onPreparedUnavailable: @escaping () -> Void,
            onPresentedSelection: @escaping (Bool) -> Void,
            onChoiceReadbackFailed: @escaping () -> Void,
        ) {
            self.host = host
            button = ordinarySelectionButton
            self.copy = copy
            self.onPreparedUnavailable = onPreparedUnavailable
            self.onPresentedSelection = onPresentedSelection
            self.onChoiceReadbackFailed = onChoiceReadbackFailed
            super.init()
            ordinarySelectionButton.addTarget(self, action: #selector(reviewSelection), for: .primaryActionTriggered)
            let center = NotificationCenter.default
            center.addObserver(self, selector: #selector(retireProtection(_:)),
                               name: UIApplication.protectedDataWillBecomeUnavailableNotification, object: nil)
            center.addObserver(self, selector: #selector(retireScene(_:)),
                               name: UIScene.willDeactivateNotification, object: nil)
            center.addObserver(self, selector: #selector(retireWindow(_:)),
                               name: UIWindow.didResignKeyNotification, object: nil)
            center.addObserver(self, selector: #selector(selectionPresentationChanged(_:)),
                               name: LocalMedGemmaOrdinarySceneSelection.presentationChanged, object: nil)
            center.addObserver(self, selector: #selector(selectionWindowChanged(_:)),
                               name: UIWindow.didBecomeKeyNotification, object: nil)
        }

        @objc private func retireProtection(_: Notification) {
            retire()
        }

        @objc private func retireScene(_ notification: Notification) {
            guard let scene = notification.object as? UIWindowScene,
                  scene === reviewedWindow?.windowScene
            else { return }
            retire()
        }

        @objc private func retireWindow(_ notification: Notification) {
            guard let window = notification.object as? UIWindow else { return }
            if window === reviewedWindow {
                retire()
            }
            selectionWindowChanged(notification)
        }

        @objc private func selectionWindowChanged(_ notification: Notification) {
            guard let window = notification.object as? UIWindow, window === button?.window else { return }
            refreshSelection()
        }

        @objc private func selectionPresentationChanged(_ notification: Notification) {
            // Do not use a notification payload as a selected state or read another scene.
            guard let sceneOwner = notification.object as? LocalMedGemmaOrdinarySceneSelection,
                  let window = button?.window, let delegate = window.windowScene?.delegate as? SceneDelegate,
                  delegate.window === window, delegate.localMedGemmaOrdinarySelection === sceneOwner
            else { return }
            refreshSelection()
        }

        /// Settings disappearing only cancels this outstanding review. The
        /// committed choice belongs to the independently retained app scene.
        func retire() {
            pending = nil
            reviewedWindow = nil
            verificationTask?.cancel()
            verificationTask = nil
        }

        func refreshSelection() {
            guard let button, !button.isHidden else { return }
            let selected = if let window = button.window, let owner = LocalMedGemmaOrdinarySceneSelection.current(in: window) {
                owner.committedOwner(in: window) != nil
            } else {
                false
            }
            let title = selected ? copy.selectedTitle : copy.actionTitle
            button.isSelected = selected
            #if OROT_LITERT_TYPED_PRODUCT_ADMISSION && os(iOS) && !targetEnvironment(simulator) && !targetEnvironment(macCatalyst)
                button.isEnabled = !selected && selectionLinkageAvailable
            #else
                button.isEnabled = !selected
            #endif
            button.configuration?.title = title
            button.accessibilityLabel = title
            onPresentedSelection(selected)
        }

        private var selectionLinkageAvailable: Bool {
            guard LocalMedGemmaOrdinaryRuntime.explicitSelectionLinkageVerified else { return false }
            #if OROT_LITERT_TYPED_PRODUCT_ADMISSION && os(iOS) && !targetEnvironment(simulator) && !targetEnvironment(macCatalyst)
                guard let host, let app = UIApplication.shared.delegate as? AppDelegate,
                      let factory = app.reactNativeFactory
                else { return false }
                return OrotTypedGraphCanSelect(factory, host)
            #else
                return true
            #endif
        }

        @objc private func reviewSelection(_ sender: UIButton) {
            guard sender === button, sender.isEnabled, !sender.isHidden, pending == nil,
                  selectionLinkageAvailable,
                  let host, sender.isDescendant(of: host),
                  let anchor = WindowPresentationAnchor.resolve(from: sender),
                  let scene = anchor.window.windowScene,
                  let root = anchor.window.rootViewController,
                  let coordinator = LocalMedGemmaOrdinarySceneSelection.current(in: anchor.window),
                  LocalMedGemmaSettingsVisibleOwner.current(
                      host, action: sender, window: anchor.window, scene: scene, root: root,
                  )
            else { return }

            let review = UUID()
            let revision = coordinator.choiceRevision
            pending = review
            reviewedWindow = anchor.window
            let alert = UIAlertController(title: copy.title, message: copy.explanation, preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: copy.cancel, style: .cancel) { [weak self] _ in
                self?.cancel(review)
            })
            alert.addAction(UIAlertAction(title: copy.confirm, style: .default) { [weak self, weak alert] _ in
                guard let self, let alert, pending == review else { return }
                guard sender.isEnabled, !sender.isHidden, sender.isDescendant(of: host),
                      LocalMedGemmaSettingsVisibleOwner.current(
                          host, action: sender, window: anchor.window, scene: scene, root: root,
                      ), anchor.presentationRelationshipMatches(alert),
                      selectionLinkageAvailable
                else { cancel(review); return }
                verifyPreparedChoice(
                    review: review, revision: revision, sender: sender, host: host,
                    window: anchor.window, scene: scene, root: root, coordinator: coordinator,
                )
            })
            anchor.present(alert) { [weak self] presented in
                if !presented {
                    self?.cancel(review)
                }
            }
        }

        private func verifyPreparedChoice(
            review: UUID, revision: UUID, sender: UIButton, host: UIView,
            window: UIWindow, scene: UIWindowScene, root: UIViewController,
            coordinator: LocalMedGemmaOrdinarySceneSelection,
        ) {
            // A rendered status is not an install witness. Recheck the actual
            // local published identity without hashing model bytes on UIKit.
            guard verificationTask == nil else { return }
            let probe = Task.detached(priority: .utility) {
                !Task.isCancelled && OrotLocalMedGemmaHasPreparedIdentity()
            }
            verificationTask = Task { @MainActor [weak self] in
                let prepared = await withTaskCancellationHandler {
                    await probe.value
                } onCancel: {
                    probe.cancel()
                }
                guard let self, !Task.isCancelled, pending == review else { return }
                verificationTask = nil
                pending = nil
                reviewedWindow = nil
                guard sender.isEnabled, !sender.isHidden, sender.isDescendant(of: host),
                      LocalMedGemmaSettingsVisibleOwner.current(
                          host, action: sender, window: window, scene: scene, root: root,
                      ),
                      LocalMedGemmaOrdinarySceneSelection.current(in: window) === coordinator,
                      coordinator.choiceRevision == revision,
                      selectionLinkageAvailable
                else { return }
                guard prepared else { onPreparedUnavailable(); return }
                switch coordinator.commitExplicitChoice(in: window, expectedRevision: revision) {
                case .committed:
                    refreshSelection()
                case .retired:
                    break
                case let .readbackFailed(attempt):
                    // A failure is a presentation result only, never authority or a new selection.
                    guard coordinator.choiceRevision == attempt,
                          LocalMedGemmaOrdinarySceneSelection.current(in: window) === coordinator,
                          LocalMedGemmaSettingsVisibleOwner.current(
                              host, action: sender, window: window, scene: scene, root: root,
                          )
                    else { return }
                    onChoiceReadbackFailed()
                }
            }
        }

        private func cancel(_ review: UUID) {
            if pending == review {
                retire()
            }
        }
    }
#endif
