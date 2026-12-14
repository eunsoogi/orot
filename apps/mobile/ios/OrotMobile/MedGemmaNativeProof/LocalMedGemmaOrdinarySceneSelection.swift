#if OROT_LITERT_TYPED_PRODUCT_ADMISSION || (OROT_LITERT_PRODUCT_SETUP && OROT_LITERT_PAIRED_CPU_V2_LINKED && OROT_LITERT_ORDINARY_TURN_OWNER) || (OROT_LITERT_SIGNED_ORDINARY_OWNER && OROT_LITERT_SIGNED_PRODUCT_SETUP && OROT_LITERT_LLGUIDANCE_SIGNED_ATTESTATION)
    import UIKit

    /// Owned by the app's actual UIWindowScene delegate, not a process global.
    @MainActor
    final class LocalMedGemmaOrdinarySceneSelection: NSObject {
        /// Local presentation only. Observers must re-read the actual window-bound owner.
        static let presentationChanged = Notification.Name("OrotMedGemmaOrdinaryPresentationChanged")

        private let selection = LocalMedGemmaOrdinarySelectionOwner()
        private weak var selectedWindow: UIWindow?
        private(set) var hadChoice = false
        private(set) var choiceRevision = UUID()
        private var activeOrdinary: (id: String, leaseID: String)?
        struct PreparedOrdinaryDispatch: Sendable {
            let token: String
            let leaseID: String
            let owner: LocalMedGemmaOrdinarySelectionOwner
            let request: LocalMedGemmaOrdinarySelectionOwner.Request
            let original: ConversationShortLeaseWitness
        }

        private var preparedOrdinary: PreparedOrdinaryDispatch?

        #if OROT_LITERT_TYPED_PRODUCT_ADMISSION
            private var literatureFence: LocalMedGemmaLiteraturePublicationFence?

            private func retireLiteratureFence() {
                literatureFence?.retire()
                literatureFence = nil
            }
        #endif

        func prepareOrdinaryDispatch(
            id: String, leaseID: String, owner: LocalMedGemmaOrdinarySelectionOwner,
            request: LocalMedGemmaOrdinarySelectionOwner.Request, original: ConversationShortLeaseWitness,
        ) -> String? {
            guard ownsOrdinaryDispatch(id: id, leaseID: leaseID), preparedOrdinary == nil,
                  owner.isCurrent(request)
            else { return nil }
            let token = UUID().uuidString
            preparedOrdinary = .init(token: token, leaseID: leaseID, owner: owner, request: request, original: original)
            return token
        }

        func takeOrdinaryDispatch(id: String, token: String) -> PreparedOrdinaryDispatch? {
            guard let prepared = preparedOrdinary, prepared.token == token,
                  ownsOrdinaryDispatch(id: id, leaseID: prepared.leaseID),
                  prepared.owner.isCurrent(prepared.request)
            else { return nil }
            preparedOrdinary = nil
            return prepared
        }

        func beginOrdinaryDispatch(id: String, leaseID: String) -> Bool {
            guard activeOrdinary == nil else { return false }
            activeOrdinary = (id, leaseID)
            return true
        }

        func ownsOrdinaryDispatch(id: String, leaseID: String) -> Bool {
            activeOrdinary?.id == id && activeOrdinary?.leaseID == leaseID
        }

        func finishOrdinaryDispatch(id: String, matching leaseID: String? = nil) -> String? {
            // An asynchronous result must never end a replacement request with the same correlation.
            guard let activeOrdinary, activeOrdinary.id == id,
                  leaseID == nil || activeOrdinary.leaseID == leaseID
            else { return nil }
            if let prepared = preparedOrdinary {
                prepared.owner.retire(prepared.request)
            }
            preparedOrdinary = nil
            defer { self.activeOrdinary = nil }
            return activeOrdinary.leaseID
        }

        func releaseOrdinaryDispatch(id: String, matching leaseID: String, end: (String) -> Void) {
            if let exact = finishOrdinaryDispatch(id: id, matching: leaseID) {
                end(exact)
            }
        }

        func clearForExplicitOrdinaryModelChange() -> Bool {
            retire()
            #if !OROT_LITERT_TYPED_PRODUCT_ADMISSION
                guard LocalMedGemmaOrdinaryIntentMarker.clear() else { return false }
            #endif
            hadChoice = false
            return true
        }

        override init() {
            super.init()
            let center = NotificationCenter.default
            center.addObserver(self, selector: #selector(retireProtection(_:)),
                               name: UIApplication.protectedDataWillBecomeUnavailableNotification, object: nil)
            center.addObserver(self, selector: #selector(retireScene(_:)),
                               name: UIScene.willDeactivateNotification, object: nil)
            center.addObserver(self, selector: #selector(retireScene(_:)),
                               name: UIScene.didDisconnectNotification, object: nil)
            center.addObserver(self, selector: #selector(retireWindow(_:)),
                               name: ConversationNativeSceneOwnership.windowReplaced, object: nil)
            #if OROT_LITERT_TYPED_PRODUCT_ADMISSION
                center.addObserver(self, selector: #selector(retireLiteratureReviewWindow(_:)),
                                   name: UIWindow.didResignKeyNotification, object: nil)
            #endif
        }

        deinit { selection.revokeSelection() }

        static func current(in window: UIWindow) -> LocalMedGemmaOrdinarySceneSelection? {
            guard let scene = window.windowScene, let delegate = scene.delegate as? SceneDelegate,
                  delegate.window === window, window.isKeyWindow, scene.activationState == .foregroundActive,
                  UIApplication.shared.isProtectedDataAvailable
            else { return nil }
            return delegate.localMedGemmaOrdinarySelection
        }

        func committedOwner(in window: UIWindow) -> LocalMedGemmaOrdinarySelectionOwner? {
            guard selectedWindow === window, Self.current(in: window) === self else { return nil }
            return selection
        }

        #if OROT_LITERT_TYPED_PRODUCT_ADMISSION
            /// A native Settings review owner, never a provider ID or React prop.
            @MainActor
            struct LiteratureReviewLease {
                fileprivate let fence: LocalMedGemmaLiteraturePublicationFence
                fileprivate let check: @MainActor () -> Bool
                let finish: @MainActor () -> Void

                var isCurrent: Bool {
                    check()
                }

                func publicationIsCurrent() -> @Sendable () -> Bool {
                    { [fence] in fence.current() }
                }
            }

            /// The native Settings action supplies its actual button; admission does not grant consent.
            func beginLiteratureReview(host: UIView, action: UIButton) -> LiteratureReviewLease? {
                guard action.isEnabled, action.isDescendant(of: host),
                      let window = action.window, let scene = window.windowScene,
                      let root = window.rootViewController,
                      committedOwner(in: window) != nil,
                      LocalMedGemmaOrdinaryRuntime.explicitSelectionLinkageVerified,
                      LocalMedGemmaSettingsVisibleOwner.current(
                          host, action: action, window: window, scene: scene, root: root,
                      )
                else { return nil }
                retireLiteratureFence()
                let fence = LocalMedGemmaLiteraturePublicationFence()
                literatureFence = fence
                return LiteratureReviewLease(
                    fence: fence,
                    check: { [weak self, weak host, weak action, weak window, weak scene, weak root] in
                        guard let self, let host, let action, let window, let scene, let root,
                              literatureFence === fence,
                              fence.current(),
                              action.isEnabled, action.isDescendant(of: host),
                              committedOwner(in: window) != nil
                        else { return false }
                        return LocalMedGemmaSettingsVisibleOwner.current(
                            host, action: action, window: window, scene: scene, root: root,
                        )
                    },
                    finish: { [weak self] in
                        guard let self, literatureFence === fence else { return }
                        retireLiteratureFence()
                    },
                )
            }

            @objc private func retireLiteratureReviewWindow(_ notification: Notification) {
                guard let window = notification.object as? UIWindow, window === selectedWindow else { return }
                retireLiteratureFence()
            }
        #endif

        func retire() {
            #if OROT_LITERT_TYPED_PRODUCT_ADMISSION
                retireLiteratureFence()
            #endif
            choiceRevision = UUID()
            selectedWindow = nil
            selection.revokeSelection()
            NotificationCenter.default.post(name: Self.presentationChanged, object: self)
        }

        @objc private func retireProtection(_: Notification) {
            retire()
        }

        @objc private func retireScene(_ notification: Notification) {
            guard let scene = notification.object as? UIWindowScene, scene === selectedWindow?.windowScene
            else { return }
            retire()
        }

        @objc private func retireWindow(_ notification: Notification) {
            guard let window = notification.object as? UIWindow, window === selectedWindow else { return }
            retire()
        }

        enum ChoiceCommitOutcome {
            case committed
            case retired
            case readbackFailed(UUID)
        }

        func commitExplicitChoice(in window: UIWindow, expectedRevision: UUID) -> ChoiceCommitOutcome {
            guard choiceRevision == expectedRevision, Self.current(in: window) === self else { return .retired }
            #if OROT_LITERT_TYPED_PRODUCT_ADMISSION
                retireLiteratureFence()
            #endif
            let attemptRevision = UUID()
            choiceRevision = attemptRevision
            let mutation = selection.beginOfficialLocalSelection()
            selectedWindow = nil
            #if OROT_LITERT_TYPED_PRODUCT_ADMISSION
                // The explicit typed choice is scene-local; it is not a persisted
                // default and does not select MedGemma for ordinary chat.
                let readBack = LocalMedGemmaOrdinaryRuntime.explicitSelectionLinkageVerified
            #else
                let readBack = LocalMedGemmaOrdinaryIntentMarker.persist()
            #endif
            let currentMutation = selection.finishOfficialLocalSelection(mutation, committed: readBack)
            if currentMutation, readBack {
                selectedWindow = window
                hadChoice = true
            }
            NotificationCenter.default.post(name: Self.presentationChanged, object: self)
            guard currentMutation, choiceRevision == attemptRevision, Self.current(in: window) === self
            else { return .retired }
            return readBack ? .committed : .readbackFailed(attemptRevision)
        }
    }
#endif
