#if (OROT_LITERT_PRODUCT_SETUP && OROT_LITERT_PAIRED_CPU_V2_LINKED && OROT_LITERT_ORDINARY_TURN_OWNER) || (OROT_LITERT_SIGNED_ORDINARY_OWNER && OROT_LITERT_SIGNED_PRODUCT_SETUP && OROT_LITERT_LLGUIDANCE_SIGNED_ATTESTATION)
    import React
    import UIKit

    extension ConversationExecutionModule {
        @MainActor
        func ordinarySceneSelection() -> (UIWindow, LocalMedGemmaOrdinarySceneSelection)? {
            guard let window = (UIApplication.shared.delegate as? AppDelegate)?.window,
                  let scene = window.windowScene,
                  let delegate = scene.delegate as? SceneDelegate, delegate.window === window
            else { return nil }
            return (window, delegate.localMedGemmaOrdinarySelection)
        }

        /// No prompt is accepted until the actual native choice owned this
        /// fresh request. JS gets an opaque reference, never an owner or lease.
        @MainActor
        @objc(openOrdinaryLocalText:resolver:rejecter:)
        func openOrdinaryLocalText(
            _ correlation: String, resolve: @escaping RCTPromiseResolveBlock,
            reject _: RCTPromiseRejectBlock,
        ) {
            guard let (window, sceneSelection) = ordinarySceneSelection() else {
                resolve(["status": "unavailable"]); return
            }
            guard sceneSelection.hadChoice else {
                let current = LocalMedGemmaOrdinarySceneSelection.current(in: window) === sceneSelection
                resolve(["status": current && Self.ordinaryStockFallbackIsAvailable ? "not-selected" : "unavailable"]); return
            }
            guard sceneSelection.committedOwner(in: window) != nil,
                  LocalMedGemmaOrdinaryRuntime.ordinaryLinkageVerified,
                  !correlation.isEmpty, correlation.utf8.count <= 80
            else { resolve(["status": "unavailable"]); return }

            let leaseID = "ordinary-medgemma:" + UUID().uuidString
            guard sceneSelection.beginOrdinaryDispatch(id: correlation, leaseID: leaseID) else {
                resolve(["status": "unavailable"]); return
            }
            begin(leaseID, resolve: { [weak self] admitted in
                func unavailable() {
                    sceneSelection.releaseOrdinaryDispatch(id: correlation, matching: leaseID) { self?.end($0) }
                    resolve(["status": "unavailable"])
                }
                guard let self, (admitted as? Bool) == true,
                      let original = nativeOwnership.shortLeaseWitness(leaseID, original: true),
                      let owned = claimOfficialMedGemmaOrdinaryRequest(leaseID, originalLease: original)
                else { unavailable(); return }
                guard let token = sceneSelection.prepareOrdinaryDispatch(
                    id: correlation, leaseID: leaseID, owner: owned.owner, request: owned.request, original: original,
                ) else {
                    // A pending slot can retire after the native request is claimed.
                    owned.owner.retire(owned.request)
                    unavailable()
                    return
                }
                resolve([
                    "status": "selected", "token": token,
                    "providerId": "medgemma-on-device", "modelId": "medgemma-2-e4b-it-litert-lm",
                    "ordinaryToolCalls": Self.ordinaryToolCallsVerified,
                ] as [String: Any])
            }, reject: { _, _, _ in
                sceneSelection.releaseOrdinaryDispatch(id: correlation, matching: leaseID, end: self.end)
                resolve(["status": "unavailable"])
            })
        }

        @MainActor
        @objc(runOrdinaryLocalText:token:text:resolver:rejecter:)
        func runOrdinaryLocalText(
            _ correlation: String, token: String, text: Any,
            resolve: @escaping RCTPromiseResolveBlock, reject _: RCTPromiseRejectBlock,
        ) {
            guard let (window, sceneSelection) = ordinarySceneSelection(),
                  let input = LocalMedGemmaOrdinaryRuntime.Input(text),
                  let prepared = sceneSelection.takeOrdinaryDispatch(id: correlation, token: token)
            else { resolve(["status": "unavailable"]); return }
            guard sceneSelection.committedOwner(in: window) === prepared.owner, prepared.original.isCurrent()
            else {
                // Taking the token removed it from the scene's pending slot.
                // Retire the claimed request before releasing its original lease.
                prepared.owner.retire(prepared.request)
                sceneSelection.releaseOrdinaryDispatch(id: correlation, matching: prepared.leaseID, end: end)
                resolve(["status": "unavailable"]); return
            }
            Task { @MainActor in
                var response: [String: Any]?
                defer {
                    sceneSelection.releaseOrdinaryDispatch(id: correlation, matching: prepared.leaseID, end: end)
                }
                let outcome = await runOfficialMedGemmaOrdinaryText(
                    input, owned: .init(owner: prepared.owner, request: prepared.request),
                ) { verifiedJSON in
                    response = try? JSONSerialization.jsonObject(with: Data(verifiedJSON.utf8)) as? [String: Any]
                }
                guard sceneSelection.ownsOrdinaryDispatch(id: correlation, leaseID: prepared.leaseID),
                      sceneSelection.committedOwner(in: window) === prepared.owner,
                      prepared.original.isCurrent()
                else { resolve(["status": "cancelled"]); return }
                switch outcome {
                case .delivered: resolve(response ?? ["status": "unavailable"])
                case .cancelled: resolve(["status": "cancelled"])
                case .unavailable: resolve(["status": "unavailable"])
                }
            }
        }

        @MainActor
        @objc(cancelOrdinaryLocalText:)
        func cancelOrdinaryLocalText(_ correlation: String) {
            guard let (_, sceneSelection) = ordinarySceneSelection(),
                  let exact = sceneSelection.finishOrdinaryDispatch(id: correlation)
            else { return }
            end(exact)
        }

        @MainActor
        @objc(retireOrdinaryLocalModel:resolver:rejecter:)
        func retireOrdinaryLocalModel(_ overrideCommitted: Bool, resolve: RCTPromiseResolveBlock, reject: RCTPromiseRejectBlock) {
            if let (window, sceneSelection) = ordinarySceneSelection() {
                if overrideCommitted {
                    guard LocalMedGemmaOrdinarySceneSelection.current(in: window) === sceneSelection,
                          sceneSelection.clearForExplicitOrdinaryModelChange()
                    else { reject("ordinary-selection-unavailable", "Model selection could not be updated", nil); return }
                } else {
                    sceneSelection.retire()
                }
            } else if overrideCommitted {
                reject("ordinary-selection-unavailable", "Model selection could not be updated", nil); return
            }
            resolve(nil)
        }

        fileprivate struct BoundOrdinaryRequest: Sendable {
            let owner: LocalMedGemmaOrdinarySelectionOwner
            let request: LocalMedGemmaOrdinarySelectionOwner.Request
        }

        /// Native-only ordinary-text acceptance. The ordinary request owner must
        /// already hold the original UIKit lease captured at request admission.
        /// Neither a request string nor a replaced UIKit lease can grant a run.
        @MainActor
        fileprivate func claimOfficialMedGemmaOrdinaryRequest(
            _ requestId: String,
            originalLease captured: ConversationShortLeaseWitness,
        ) -> BoundOrdinaryRequest? {
            guard LocalMedGemmaOrdinaryRuntime.ordinaryLinkageVerified,
                  ownsContinuedWork(requestId, requiresGrant: false),
                  let window = nativeOwnership.ordinaryModelWindow,
                  let coordinator = LocalMedGemmaOrdinarySceneSelection.current(in: window),
                  let committedSelection = coordinator.committedOwner(in: window),
                  let original = nativeOwnership.shortLeaseWitness(requestId, original: true),
                  let active = nativeOwnership.shortLeaseWitness(requestId, original: false),
                  original === captured, active === captured,
                  let request = committedSelection.claim(original)
            else { return nil }
            return .init(owner: committedSelection, request: request)
        }

        enum LocalOrdinaryDelivery { case delivered, cancelled, unavailable }

        /// Called by the native user-selected ordinary text route only. The
        /// synchronous receiver stages a verified reply only. It never runs tools or persists.
        @MainActor
        private func runOfficialMedGemmaOrdinaryText(
            _ input: LocalMedGemmaOrdinaryRuntime.Input, owned: BoundOrdinaryRequest,
            receiveVerifiedJSON: (String) -> Void,
        ) async -> LocalOrdinaryDelivery {
            guard !Task.isCancelled, owned.owner.isCurrent(owned.request) else { return .cancelled }
            defer { owned.owner.retire(owned.request) }

            let result = await withTaskCancellationHandler {
                await LocalMedGemmaOrdinaryRuntime.runVerifiedWorker(input) {
                    owned.owner.isCurrent(owned.request)
                }
            } onCancel: {
                owned.owner.retire(owned.request)
            }
            guard !Task.isCancelled, owned.owner.isCurrent(owned.request) else { return .cancelled }
            switch result {
            case .cancelled: return .cancelled
            case .unavailable: return .unavailable
            case let .complete(verified):
                return owned.owner.deliver(owned.request) { receiveVerifiedJSON(verified) } ? .delivered : .cancelled
            }
        }
    }
#endif

#if OROT_LITERT_TYPED_PRODUCT_ADMISSION
    import UIKit

    extension ConversationExecutionModule {
        /// A native publisher only. The exact tool route must authorize its
        /// own scope and obtain its own native replay permit independently.
        struct BoundTypedLocalSelection: Sendable {
            let owner: LocalMedGemmaOrdinarySelectionOwner
            let request: LocalMedGemmaOrdinarySelectionOwner.Request

            func witness() -> OrotLocalMedGemmaTypedSelectionWitness? {
                let issued = OrotMakeLocalMedGemmaTypedSelectionWitness(
                    { owner.isCurrent(request) }, { owner.retire(request) },
                )
                if issued == nil {
                    owner.retire(request)
                }
                return issued
            }
        }

        /// The caller was admitted in this native session and retained its
        /// original UIKit lease. Neither JS identifiers nor a later restored
        /// lease can create or replace a selected provider.
        @MainActor
        func claimTypedLocalMedGemmaSelection(
            _ requestId: String,
            originalLease captured: ConversationShortLeaseWitness,
        ) async -> OrotLocalMedGemmaTypedSelectionWitness? {
            guard LocalMedGemmaOrdinaryRuntime.explicitSelectionLinkageVerified,
                  ownsContinuedWork(requestId, requiresGrant: false),
                  let window = nativeOwnership.ordinaryModelWindow,
                  let coordinator = LocalMedGemmaOrdinarySceneSelection.current(in: window),
                  let selection = coordinator.committedOwner(in: window),
                  let original = nativeOwnership.shortLeaseWitness(requestId, original: true),
                  let active = nativeOwnership.shortLeaseWitness(requestId, original: false),
                  original === captured, active === captured
            else { return nil }
            let revision = coordinator.choiceRevision
            let installed = Task.detached(priority: .utility) {
                !Task.isCancelled && OrotLocalMedGemmaHasPreparedIdentity()
            }
            let prepared = await withTaskCancellationHandler {
                await installed.value
            } onCancel: {
                installed.cancel()
            }
            guard prepared, !Task.isCancelled, captured.isCurrent(),
                  ownsContinuedWork(requestId, requiresGrant: false),
                  nativeOwnership.ordinaryModelWindow === window,
                  coordinator.choiceRevision == revision,
                  coordinator.committedOwner(in: window) === selection,
                  nativeOwnership.shortLeaseWitness(requestId, original: true) === captured,
                  nativeOwnership.shortLeaseWitness(requestId, original: false) === captured,
                  let request = selection.claim(captured)
            else { return nil }
            return BoundTypedLocalSelection(owner: selection, request: request).witness()
        }
    }
#endif
