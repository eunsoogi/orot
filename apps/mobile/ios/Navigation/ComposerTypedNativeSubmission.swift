#if OROT_LITERT_TYPED_PRODUCT_ADMISSION && os(iOS) && !targetEnvironment(simulator) && !targetEnvironment(macCatalyst)
    import UIKit

    /// An exact native sender owned by the private same-runtime conversation
    /// peer. This has no React setter, event payload, or request identifier.
    @MainActor
    final class ComposerTypedSubmitBinding {
        typealias Receive = @MainActor (ComposerTypedNativeSubmission?) -> Void

        private weak var execution: ConversationExecutionModule?
        private let peerIsCurrent: @MainActor (UIView) -> Bool
        private let receive: Receive
        private var turn: ComposerTypedNativeSubmission?

        init(execution: ConversationExecutionModule,
             peerIsCurrent: @escaping @MainActor (UIView) -> Bool,
             receive: @escaping Receive)
        {
            self.execution = execution
            self.peerIsCurrent = peerIsCurrent
            self.receive = receive
        }

        /// False means the real mounted route has no native choice. A selected
        /// operation that loses admission never falls through to another model.
        func press(from source: UIView, button: UIButton, draft: String) -> Bool {
            guard let window = source.window,
                  let owner = LocalMedGemmaOrdinarySceneSelection.current(in: window)
            else { receive(nil); return true }
            guard owner.hadChoice else { return false }
            guard !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
                  draft.utf16.count <= 1000
            else { receive(nil); return true }
            guard turn?.isCurrent != true else { return true }
            retireTurn()
            guard let execution, peerIsCurrent(source),
                  button.isEnabled, button.isDescendant(of: source),
                  let anchor = WindowPresentationAnchor.resolve(from: button),
                  anchor.window === window,
                  let scene = window.windowScene,
                  owner.committedOwner(in: window) != nil
            else { receive(nil); return true }

            let revision = owner.choiceRevision
            let current: @MainActor (UIViewController?) -> Bool = { [weak source, weak button, weak scene, weak owner, peerIsCurrent] confirmation in
                guard let source, let button, let scene, let owner,
                      button.isDescendant(of: source),
                      source.window === anchor.window, anchor.window.windowScene === scene,
                      peerIsCurrent(source),
                      LocalMedGemmaOrdinarySceneSelection.current(in: anchor.window) === owner,
                      owner.choiceRevision == revision,
                      owner.committedOwner(in: anchor.window) != nil
                else { return false }
                // Only the original submission's confirmation may cover the submit button.
                if let confirmation {
                    return anchor.presentationIsFrontmost(confirmation)
                }
                guard button.isEnabled, anchor.isCurrent else { return false }
                let point = button.convert(CGPoint(x: button.bounds.midX, y: button.bounds.midY), to: anchor.window)
                let hit = anchor.window.hitTest(point, with: nil)
                return hit === button || hit?.isDescendant(of: button) == true
            }

            // Identity is private to the existing native execution registry;
            // no observer/Graph request ID is used to recover an owner.
            guard current(nil) else { receive(nil); return true }
            let id = "typed-local-submit:" + UUID().uuidString
            execution.begin(id, resolve: { [weak self, weak execution] admitted in
                guard let self, let execution else { return }
                guard (admitted as? Bool) == true else { receive(nil); return }
                guard current(nil), execution.nativeOwnership.ordinaryModelWindow === anchor.window,
                      let original = execution.nativeOwnership.shortLeaseWitness(id, original: true),
                      execution.nativeOwnership.shortLeaseWitness(id) === original
                else { execution.end(id); receive(nil); return }
                let exact = ComposerTypedNativeSubmission(
                    execution: execution, id: id, window: anchor.window, original: original, draft: draft, anchor: anchor, sourceIsCurrent: current,
                )
                turn = exact
                receive(exact)
            }, reject: { [weak self, weak execution] _, _, _ in
                execution?.end(id)
                self?.receive(nil)
            })
            return true
        }

        func updateDraft(_ draft: String, graphBusy: Bool) {
            guard let turn else { return }
            if !turn.observeDraft(draft, graphBusy: graphBusy) {
                retireTurn()
            }
        }

        func retireTurn() {
            turn?.retire()
            turn = nil
        }
    }

    @MainActor
    @objc(OrotComposerTypedNativeSubmission)
    final class ComposerTypedNativeSubmission: NSObject {
        private weak var execution: ConversationExecutionModule?
        private let id: String
        private weak var window: UIWindow?
        private let original: ConversationShortLeaseWitness
        private let presentationAnchor: WindowPresentationAnchor
        private let sourceIsCurrent: @MainActor (UIViewController?) -> Bool
        @objc let pressedDraft: String
        private var claimed = false
        private var selectionIssued = false
        private var graphAccepted = false
        private var sawGraphBusy = false
        private var retired = false
        private var expiry: Task<Void, Never>?
        private var localHealthReview: ComposerLocalHeartRateConfirmation?

        fileprivate init(execution: ConversationExecutionModule, id: String, window: UIWindow,
                         original: ConversationShortLeaseWitness, draft: String,
                         anchor: WindowPresentationAnchor,
                         sourceIsCurrent: @escaping @MainActor (UIViewController?) -> Bool)
        {
            self.execution = execution
            self.id = id
            self.window = window
            self.original = original
            pressedDraft = draft
            presentationAnchor = anchor
            self.sourceIsCurrent = sourceIsCurrent
            super.init()
            expiry = Task { @MainActor [weak self] in
                try? await Task.sleep(for: .seconds(120))
                if !Task.isCancelled {
                    self?.retire()
                }
            }
        }

        var isCurrent: Bool {
            !retired && window != nil && execution?.nativeOwnership.ordinaryModelWindow === window &&
                original.isCurrent() && sourceIsCurrent(localHealthReview?.ownedController) &&
                execution?.nativeOwnership.shortLeaseWitness(id, original: true) === original &&
                execution?.nativeOwnership.shortLeaseWitness(id) === original
        }

        /// The same-runtime private peer has already selected the explicit
        /// public-literature graph before claiming. This does not start model
        /// work, read source records, or grant Europe PMC access.
        func claimTypedSelection() async -> OrotLocalMedGemmaTypedSelectionWitness? {
            guard !claimed, isCurrent, let execution else { return nil }
            claimed = true
            let witness = await execution.claimTypedLocalMedGemmaSelection(id, originalLease: original)
            guard let witness, isCurrent, !Task.isCancelled else {
                witness?.retire()
                retire()
                return nil
            }
            selectionIssued = true
            return witness
        }

        /// Called only by the private receiver on the main actor, before it
        /// publishes this exact accepted submission into the stock Graph.
        /// This does not authorize tools or start a model.
        @objc func beginGraphOwnership() -> Bool {
            guard selectionIssued, !graphAccepted, isCurrent else { return false }
            graphAccepted = true
            return true
        }

        /// Swift-only entry for a distinct signed app-local request. The public
        /// literature peer cannot derive or forward this offer from JS.
        func reviewLocalHeartRate(
            _ offer: ComposerLocalHeartRateOffer,
            completion: @escaping @MainActor (ComposerApprovedHeartRateRead?) -> Void,
        ) {
            guard graphAccepted, isCurrent, localHealthReview == nil, offer.isCurrent()
            else { completion(nil); return }
            let review = ComposerLocalHeartRateConfirmation(
                offer: offer,
                anchor: presentationAnchor,
                originalIsCurrent: { [weak self] in self?.isCurrent == true },
                completion: completion,
            )
            localHealthReview = review
            review.present()
        }

        fileprivate func observeDraft(_ draft: String, graphBusy: Bool) -> Bool {
            guard isCurrent else { return false }
            if graphBusy {
                guard graphAccepted, draft.isEmpty || draft == pressedDraft else { return false }
                sawGraphBusy = true
                return true
            }
            return !sawGraphBusy && draft == pressedDraft
        }

        /// Objective-C++ transport callback. The private peer must enqueue this
        /// on UIKit's MainActor instead of calling it from the RuntimeExecutor.
        @objc(claimTypedSelectionWithCompletion:)
        func claimTypedSelection(completion: @escaping (OrotLocalMedGemmaTypedSelectionWitness?) -> Void) {
            Task { @MainActor in
                await completion(claimTypedSelection())
            }
        }

        @objc func retire() {
            guard !retired else { return }
            retired = true
            expiry?.cancel()
            expiry = nil
            localHealthReview?.retire()
            execution?.end(id)
        }
    }
#endif
