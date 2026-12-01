import Foundation

@main
@MainActor
struct ConversationPhotoLocalAdmissionHost {
    typealias Issuer = ConversationPhotoSettingsEnrollmentIssuer

    static func main() async {
        routeReplacement()
        await review(mode: .current)
        await review(mode: .accountReplaced)
        await review(mode: .modelSelectionAdvanced)
        await review(mode: .revoked)
        print("PASS: mounted lease replacement and local consent retirement")
    }

    static func routeReplacement() {
        let routes = ConversationPhotoRouteOwner()
        let logical = routes.captureLogicalGeneration()
        precondition(routes.captureMountedSession(for: logical) == nil)
        guard let view = routes.claimAttachedView(generation: logical, liveView: { true }) else {
            preconditionFailure("Missing synthetic mounted owner")
        }
        let first = ConversationPhotoRouteOwner.SessionHint(id: "generated-first", version: 0)
        let second = ConversationPhotoRouteOwner.SessionHint(id: "generated-second", version: 0)
        routes.updateAttachedSession(first, attachment: view)
        guard let initial = routes.captureMountedSession(for: logical) else {
            preconditionFailure("Missing exact attached hint")
        }
        precondition(initial.hint == first)
        routes.updateAttachedSession(second, attachment: view)
        routes.updateAttachedSession(first, attachment: view)
        precondition(!routes.isCurrent(initial))
        precondition(routes.captureMountedSession(for: logical)?.hint == first)
        routes.retireLogicalRoute()
        routes.updateAttachedSession(first, attachment: view)
        precondition(routes.captureMountedSession(for: logical) == nil)
    }

    enum Mode { case current, accountReplaced, modelSelectionAdvanced, revoked }

    static func review(mode: Mode) async {
        let exact = Issuer.Primary(connection: UUID(), runtime: UUID(), protectionEpoch: UUID(), selectionEpoch: 1)
        var primary = exact
        var reviewCurrent = true
        var writes = 0
        let generation = String(repeating: "a", count: 64)
        let target = Issuer.Target(issuedClientID: "generated-account", modelID: "gpt-6.2-sol", recipient: "Synthetic")
        let selection = Issuer.Selection(providerID: target.providerID, modelID: target.modelID,
                                         authorityGeneration: generation, credentialEpoch: generation)
        var selected = selection
        let issuer = Issuer(ports: .init(
            currentPrimary: { primary }, readSelected: { selected },
            suspendDeviceGeneration: { $0 == generation }, confirmsSuspended: { $0 == generation },
            consumeReviewedMarker: { _ in .denied }, mintDeviceGeneration: { generation },
        ))
        let owner = Issuer.ReviewOwner(isCurrent: { reviewCurrent }, observeLoss: { _ in {} })
        let activation = generation + "-conversation-model"
        guard let legacy = issuer.prepare(target: target, owner: owner) else { preconditionFailure() }
        let wrongPath = await issuer.consumeLocalOptIn(legacy, currentSendActivation: { activation },
                                                       persistLocalApproval: { _ in preconditionFailure("Wrong review kind") })
        precondition(wrongPath == nil)
        let unchangedLegacy = await issuer.consume(legacy, settledActivationID: activation)
        precondition(unchangedLegacy == nil)
        guard let local = issuer.prepare(target: target, owner: owner, kind: .localPhotoRetention) else {
            preconditionFailure()
        }
        let approved = await issuer.consumeLocalOptIn(local, currentSendActivation: { activation },
                                                      persistLocalApproval: { candidate in
                                                          precondition(candidate.primary == exact && candidate.activationID == activation)
                                                          writes += 1
                                                          if mode == .accountReplaced {
                                                              selected = .init(providerID: "chatgpt-plan:replacement:gpt-6.2-sol", modelID: target.modelID,
                                                                               authorityGeneration: generation, credentialEpoch: String(repeating: "b", count: 64))
                                                          }
                                                          if mode == .modelSelectionAdvanced {
                                                              primary = .init(connection: exact.connection, runtime: exact.runtime,
                                                                              protectionEpoch: exact.protectionEpoch, selectionEpoch: 2)
                                                          }
                                                          if mode == .revoked {
                                                              reviewCurrent = false
                                                          }
                                                          return .committed
                                                      })
        precondition((approved != nil) == (mode == .current) && writes == 1)
        let replay = await issuer.consumeLocalOptIn(local, currentSendActivation: { activation },
                                                    persistLocalApproval: { _ in preconditionFailure("Replayed local review") })
        precondition(replay == nil)
    }
}
