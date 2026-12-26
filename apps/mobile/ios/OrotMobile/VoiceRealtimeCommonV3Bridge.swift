import Foundation
import React

extension VoiceRealtimeModule {
    @MainActor
    func prepareCommonV3(_ callId: String, model: String, key: String, options: NSDictionary) -> LiveResponsesAdmission? {
        guard model == "gpt-live-1.1", commonV3 == nil,
              let registration = options["commonToolsRegistration"] as? [String: Any],
              let backend = registration["backendModel"] as? String,
              let generation = registration["generation"] as? String,
              let grantID = registration["grantID"] as? String,
              let base = LiveResponsesSettingsGrant(["backendModel": backend, "generation": generation, "grantID": grantID])
        else { return nil }
        guard options["responsesGrant"] == nil else { return nil }
        let pins = commonSourcePins
        guard let transport = LiveCanonicalContextV3Transport(
            call: callId, requested: registration,
            witness: {
                #if OROT_TESTS && targetEnvironment(simulator)
                    if ComposedCanonicalOpenFixture.requested {
                        return ComposedCanonicalOpenFixture.witness(base: base, key: key)
                    }
                #endif
                return LiveConversationToolsSettingsWitness.readCurrent(base: base, key: key)
            },
            startupCurrent: { [weak self] callId in
                guard let self, call.foreground() else { return false }
                return (active == nil && call.id == nil) || (active == callId && call.id == callId && call.token != nil)
            },
            owns: { [weak self] owner in self?.ownsCommonV3(owner) == true },
            ownsRequest: { [weak self] request in self?.call.managedResponses?.ownsCompleted(request) == true },
            sourceTicketCurrent: pins.matches,
        ) else { return nil }
        commonV3 = transport
        return transport.bridge(pins: pins) { [weak self] event, body in self?.emitCanonicalReviewEvent(event, body) }
    }

    @MainActor
    private func ownsCommonV3(_ owner: LiveResponsesAdmission.Owner) -> Bool {
        active == owner.callID && call.ownsManagedV3(owner)
    }

    /// The existing open completes only after the exact Live session.started and audio admission.
    @MainActor
    func acknowledgeCommonV3(_ identifier: String) -> Bool {
        guard let commonV3 else { return true }
        guard call.foreground(), let session = call.liveSessionID, let epoch = call.liveSocketEpoch
        else { retireCommonV3(identifier); return false }
        let owner = LiveResponsesAdmission.Owner(callID: identifier, sessionID: session, epoch: epoch)
        guard let ack = commonV3.acknowledge(owner) else { retireCommonV3(identifier); return false }
        call.acknowledgeManagedBackgroundOwner(owner)
        sendEvent(withName: "VoiceRealtimeCommonToolsReady", body: ack)
        return true
    }

    @MainActor
    func retireCommonV3(_ identifier: String) {
        guard active == identifier else { return }
        commonSourcePins.retire(call: identifier)
        commonV3?.retire()
        commonV3 = nil
    }

    @MainActor
    func revokeCommonV3(grantID: String, generation: String) {
        guard let identifier = active, commonV3?.usesGrant(grantID, generation: generation) == true else { return }
        call.retireManagedResponses()
        retireCommonV3(identifier)
    }

    @objc(readLiveCommonConversationToolsWitness:rejecter:)
    func readLiveCommonConversationToolsWitness(_ resolve: @escaping RCTPromiseResolveBlock, rejecter _: @escaping RCTPromiseRejectBlock) {
        DispatchQueue.main.async { resolve(LiveConversationToolsSettingsWitness.readSelected()?.bridgeFields) }
    }

    @objc(attestLiveCommonConversationTurn:sessionId:delegationId:responseId:challengeId:toolCallId:catalog:)
    func attestLiveCommonConversationTurn(_ call: String, sessionId: String, delegationId: String, responseId: String,
                                          challengeId: String, toolCallId: String, catalog: String) -> NSNumber
    {
        NSNumber(value: commonSourcePins.attest(call: call, session: sessionId, delegation: delegationId,
                                                response: responseId, challenge: challengeId, function: toolCallId, catalog: catalog))
    }

    @objc(claimLiveCommonConversationResult:challengeId:exactOutput:)
    func claimLiveCommonConversationResult(_ call: String, challengeId: String, exactOutput: String) -> NSNumber {
        NSNumber(value: commonSourcePins.claim(call, challengeId, exactOutput))
    }

    @objc(retireLiveCommonConversationResult:challengeId:)
    func retireLiveCommonConversationResult(_ call: String, challengeId: String) -> NSNumber {
        commonSourcePins.retire(call: call, challenge: challengeId)
        return NSNumber(value: true)
    }

    @objc(isLiveCommonConversationToolCurrent:sessionId:delegationId:responseId:challengeId:toolCallId:)
    func isLiveCommonConversationToolCurrent(_ call: String, sessionId: String, delegationId: String, responseId: String, challengeId: String, toolCallId: String) -> NSNumber {
        NSNumber(value: commonSourcePins.isCurrent(call: call, session: sessionId, delegation: delegationId, response: responseId, challenge: challengeId, function: toolCallId))
    }

    @objc(settleLiveCommonConversationResult:challengeId:output:resolver:rejecter:)
    func settleLiveCommonConversationResult(_ call: String, challengeId: String, output: String?,
                                            resolver resolve: @escaping RCTPromiseResolveBlock, rejecter _: @escaping RCTPromiseRejectBlock)
    {
        DispatchQueue.main.async {
            guard self.active == call, let transport = self.commonV3 else { resolve(false); return }
            transport.settleBridge(callId: call, challenge: challengeId, exact: output) { resolve($0) }
        }
    }

    /// JavaScript knows whether an interrupted save was stored; only its closed status crosses.
    @objc(reportLiveCommonConversationSave:challengeId:status:)
    func reportLiveCommonConversationSave(_ call: String, challengeId: String, status: String) {
        DispatchQueue.main.async {
            guard self.active == call else { return }
            self.commonV3?.reportSave(challenge: challengeId, status: status)
        }
    }
}

extension RealtimeVoiceCall {
    func ownsManagedV3(_ owner: LiveResponsesAdmission.Owner) -> Bool {
        guard id == owner.callID, liveSessionID == owner.sessionID,
              liveSocketEpoch == owner.epoch, liveIsCurrent() else { return false }
        // A suspended owner needs the existing socket for mute and unmute controls.
        // Tool execution and result handoff still require a call that is not muted and the exact challenge.
        if managedResponses?.isSuspendedForMute == true {
            return foreground() || keepsMutedConnection()
        }
        return ready && !paused && token != nil && managedExecutionAllowed()
    }
}

extension VoiceRealtimeModule {
    /// JavaScript owns per-payload approval; this boundary only accepts the still-owned pending request.
    @objc(resolveRealtimeToolCall:toolCallId:responseId:output:resolver:rejecter:)
    func resolveRealtimeToolCall(_ identifier: String, toolCallId: String, responseId: String, output: String,
                                 resolver resolve: @escaping RCTPromiseResolveBlock, rejecter _: @escaping RCTPromiseRejectBlock)
    {
        DispatchQueue.main.async {
            resolve(self.call.resolveTool(identifier, toolCallID: toolCallId, responseID: responseId, output: output))
        }
    }
}

extension LiveResponsesToolBridge {
    static func foreignResponseCreated(_ envelope: [String: Any], _ delegation: String) -> Bool {
        envelope["type"] as? String == "response.event" && envelope["delegation_id"] as? String != delegation && (envelope["event"] as? [String: Any])?["type"] as? String == "response.created"
    }

    /// The identity a spoken request opens with; anything incomplete opens nothing.
    static func openedDelegation(_ envelope: [String: Any]) -> (id: String, response: String, offset: Int)? {
        guard let item = envelope["delegation"] as? [String: Any], item["type"] as? String == "delegation",
              item["target"] as? String == "responses", let id = item["id"] as? String, let response = item["response_id"] as? String,
              RealtimeVoiceToolLease.validID(id), RealtimeVoiceToolLease.validID(response),
              let offset = envelope["offset_ms"] as? Int, offset >= 0 else { return nil }
        return (id, response, offset)
    }

    static func successorResponse(_ envelope: [String: Any], _ delegation: String, _ previous: String) -> String? {
        guard envelope["type"] as? String == "response.event", envelope["delegation_id"] as? String == delegation,
              let event = envelope["event"] as? [String: Any], event["type"] as? String == "response.created",
              let response = (event["response"] as? [String: Any])?["id"] as? String, response != previous
        else { return nil }
        return response
    }

    static func resultFrames(_ results: [(Request, String)], _ continuation: String) -> [[String: Any]] {
        results.map { request, value in
            ["type": "response.item.create", "event_id": UUID().uuidString,
             "item": ["type": "function_call_output", "call_id": request.functionID, "output": value]]
        } + [["type": "response.create", "event_id": continuation]]
    }

    static func matchesContinuation(_ envelope: [String: Any], _ delegation: String, _ continuation: String) -> Bool {
        guard envelope["type"] as? String == "response.event",
              let type = (envelope["event"] as? [String: Any])?["type"] as? String,
              ["response.created", "response.output_item.done", "response.completed", "response.failed", "response.incomplete"].contains(type)
        else { return true }
        return envelope["delegation_id"] as? String == delegation && envelope["client_event_id"] as? String == continuation
    }
}

extension LiveResponsesAdmission {
    var canQueueProofBatch: Bool {
        batchProof != nil && batchRecipient != nil
    }

    func queueProofBatch(_ results: [(Request, String)], expected: [Request], continuation: String? = nil, current: @escaping () -> Bool,
                         send: (@MainActor (LiveNativeResultBatch) -> Bool)?) -> Bool
    {
        guard results.map(\.0) == expected else { return false }
        return queuePreparedProofBatch(results.map { .init(id: $0.0.functionID, output: $0.1) },
                                       expected: expected, continuation: continuation, current: current, send: send)
    }

    /// The native response owns the expected order; prepared output cannot choose its scope.
    func queuePreparedProofBatch(_ results: [LiveNativeResultBatch.PreparedOutput], expected: [Request],
                                 continuation: String? = nil, current: @escaping () -> Bool, send: (@MainActor (LiveNativeResultBatch) -> Bool)?) -> Bool
    {
        guard let send, canQueueProofBatch, Thread.isMainThread,
              serialV3 == nil || continuation.flatMap(UUID.init(uuidString:)) != nil else { return false }
        return MainActor.assumeIsolated {
            guard let batch = makeProofBatch(results, expected: expected, continuation: continuation, current: current) else { return false }
            guard send(batch) else { batch.retire(); return false }
            return true
        }
    }

    @MainActor
    private func makeProofBatch(_ results: [LiveNativeResultBatch.PreparedOutput], expected: [Request],
                                continuation: String?, current: @escaping () -> Bool) -> LiveNativeResultBatch?
    {
        let functions = expected.map(\.functionID)
        guard let batchProof, let batchRecipient, let first = expected.first,
              (2 ... 8).contains(expected.count), results.map(\.id) == functions,
              functions.allSatisfy(RealtimeVoiceToolLease.validID), Set(functions).count == functions.count,
              expected.allSatisfy({ $0.owner == first.owner && $0.delegationID == first.delegationID && $0.responseID == first.responseID }),
              current(), let recipient = batchRecipient(), recipient.matches(backendModel)
        else { return nil }
        let owner = LiveNativeResultBatch.Owner(call: first.owner.callID, session: first.owner.sessionID, epoch: first.owner.epoch,
                                                delegation: first.delegationID, response: first.responseID, recipient: recipient)
        // Check every app-approved result before acquiring any source proof.
        let owned = {
            current() && batchRecipient() == recipient &&
                zip(expected, results).allSatisfy { self.mayDisclose($0.0, $0.1.output) } &&
                current() && batchRecipient() == recipient
        }
        guard owned() else { return nil }
        var proofs: [LiveNativeResultBatch.Proof] = []
        var prepared: LiveNativeResultBatch?
        defer {
            if prepared == nil {
                proofs.forEach { $0.retire(reservedByBatch: false) }
            }
        }
        for (request, result) in zip(expected, results) {
            guard owned(), let proof = batchProof(request, result.output) else { return nil }
            proofs.append(proof)
            guard proof.owner == owner, proof.function == result.id,
                  Data(proof.text.utf8) == Data(result.output.utf8)
            else { return nil }
        }
        prepared = LiveNativeResultBatch(owner: owner, functions: functions, outputs: proofs, continuation: continuation,
                                         acknowledgesContinuation: { serialV3?.acknowledgeBatch(expected) },
                                         owns: { $0 == owner && owned() })
        return prepared
    }
}
