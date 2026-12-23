import Foundation

/// Canonical V3 transport for one existing Context read; neither registers a bridge nor acquires source access.
/// The static manifest and captured Settings witness gate startup and already-owned responses without new approval.
@MainActor
final class LiveCanonicalContextV3Transport {
    typealias Owner = LiveResponsesAdmission.Owner
    typealias Request = LiveResponsesAdmission.Request
    typealias Ticket = LiveNativeResultDispatchAuthority.Ticket
    static let revision = "canonical-health-context-v3"
    static let name = "local-health-context"
    private let call: String
    private let registration: [String: Any]
    private let manifest: LiveNativeToolManifest
    private let catalog: LiveCommonToolCatalog // Selected by the consent version, never by the bridge.
    private let witness: () -> LiveConversationToolsSettingsWitness?
    private let initial: LiveConversationToolsSettingsWitness
    private let startupCurrent: (String) -> Bool
    private let owns: (Owner) -> Bool
    private let ownsRequest: (Request) -> Bool
    private let sourceTicketCurrent: (Request, String) -> Bool
    private let authority = LiveNativeResultDispatchAuthority()
    private var acknowledged: Owner?
    private(set) var pending: (request: Request, ticket: Ticket)?
    private var used = false, settling = false
    private let receipt = LiveSerialReceipt()
    let interruptedSaves = LiveInterruptedSaves()
    private var bridgeDelivery: ((String?) -> Void)?
    private weak var bridgePins: LiveCommonV3SourcePins?
    private var retired = false
    init?(call: String, requested: [String: Any], witness: @escaping () -> LiveConversationToolsSettingsWitness?,
          startupCurrent: @escaping (String) -> Bool, owns: @escaping (Owner) -> Bool,
          ownsRequest: @escaping (Request) -> Bool, sourceTicketCurrent: @escaping (Request, String) -> Bool)
    {
        guard RealtimeVoiceToolLease.validID(call), startupCurrent(call), let selected = witness(),
              let catalog = LiveCommonToolCatalog.named(selected.policy, requested: requested),
              let descriptors = catalog.admits(requested, Self.registration(selected, catalog: catalog)),
              let manifest = LiveNativeToolManifest(requested: descriptors, authorized: catalog.descriptors),
              witness() == selected, startupCurrent(call)
        else { return nil }
        registration = Self.registration(selected, catalog: catalog)
        self.manifest = manifest
        self.catalog = catalog
        self.call = call
        initial = selected
        self.witness = witness
        self.startupCurrent = startupCurrent
        self.owns = owns
        self.ownsRequest = ownsRequest
        self.sourceTicketCurrent = sourceTicketCurrent
    }

    private func isCurrent(_ owner: Owner) -> Bool {
        !retired && owner.callID == call && owns(owner) && witness() == initial && owns(owner) && !retired
    }

    private func isCurrentRequest(_ request: Request) -> Bool {
        acknowledged == request.owner && isCurrent(request.owner) && ownsRequest(request) && isCurrent(request.owner)
    }

    func acknowledge(_ owner: Owner) -> [String: Any]? {
        guard acknowledged == nil, RealtimeVoiceToolLease.validID(owner.sessionID), isCurrent(owner), acknowledged == nil
        else { return nil }
        acknowledged = owner
        return ["callId": owner.callID, "sessionId": owner.sessionID, "socketEpoch": owner.epoch.uuidString, "registration": registration]
    }

    func configurationForStartup() -> [String: Any]? {
        guard acknowledged == nil, !retired, startupCurrent(call), witness() == initial, startupCurrent(call),
              acknowledged == nil, !retired
        else { return nil }
        return manifest.configuration(model: initial.backendModel)
    }

    func begin(_ request: Request) -> [String: Any]? {
        guard acknowledged == request.owner, !used, pending == nil, manifest.canonicalID(for: request.name) == request.name,
              catalog.names.contains(request.name),
              [request.delegationID, request.responseID, request.functionID].allSatisfy(RealtimeVoiceToolLease.validID),
              let args = request.canonicalArguments, catalog.boundedArguments(request.name, args),
              isCurrentRequest(request), !used, pending == nil
        else { return nil }
        used = true
        let kind: LiveNativeResultDispatchAuthority.ResultKind = request.name == Self.name ? .canonicalHealth : .canonicalRead(request.name)
        guard let ticket = authority.beginV3Canonical(call: call, challenge: UUID().uuidString, delegation: request.delegationID, resultKind: kind, current: { isCurrentRequest(request) })
        else { retire(); return nil }
        pending = (request, ticket)
        let owner = ["callId": call, "sessionId": request.owner.sessionID,
                     "delegationId": request.delegationID, "responseId": request.responseID, "socketEpoch": request.owner.epoch.uuidString]
        var entry = owner
        entry["challengeId"] = ticket.challenge
        entry["toolCallId"] = request.functionID
        entry["name"] = request.name
        entry["args"] = args
        return ["owner": owner, "manifestRevision": catalog.revision, "calls": [entry]]
    }

    func claim(callId: String, challenge: String) -> Bool {
        guard let pending, callId == call, pending.ticket.challenge == challenge, isCurrentRequest(pending.request)
        else { return false }
        return authority.claim(call: call, challenge: challenge)
    }

    func settle(callId: String, challenge: String, exact: String?, socket: RealtimeVoiceSocket,
                completion: @escaping (Bool) -> Void)
    {
        guard !settling, let owned = pending, callId == call, owned.ticket.challenge == challenge
        else { completion(false); return }
        settling = true
        let request = owned.request
        guard let exact, LiveCommonToolCatalog.validResult(request.name, exact) else { retire(); completion(false); return }
        let current = { [weak self] in
            guard let self, pending?.ticket === owned.ticket, isCurrentRequest(request),
                  sourceTicketCurrent(request, exact), isCurrentRequest(request), pending?.ticket === owned.ticket
            else { return false }
            return true
        }
        guard current(), owned.ticket.bind(completion) else { retire(); completion(false); return }
        let frames: [[String: Any]] = [
            ["type": "response.item.create", "event_id": UUID().uuidString,
             "item": ["type": "function_call_output", "call_id": request.functionID, "output": exact]],
            ["type": "response.create", "event_id": UUID().uuidString],
        ]
        if !socket.sendTicketedToolFrames(frames, current: current, ticket: owned.ticket) {
            retire()
        }
    }

    func retire(callId: String, challenge: String) {
        guard callId == call, pending?.ticket.challenge == challenge else { return }
        retire()
    }

    func retire() {
        retired = true
        let old = pending?.ticket
        if let challenge = old?.challenge {
            bridgePins?.retire(call: call, challenge: challenge)
        }
        pending = nil
        bridgeDelivery = nil
        old?.retire()
    }

    func usesGrant(_ grant: String, generation: String) -> Bool {
        initial.grantID == grant && initial.generation == generation
    }

    func bridge(pins: LiveCommonV3SourcePins, emit: @escaping (String, [String: Any]) -> Void) -> LiveResponsesAdmission {
        bridgePins = pins
        let ledger = LiveV3SerialLedger()
        let allowed = { [weak self] in
            guard let self else { return false }
            return acknowledged.map(isCurrent) ?? (configurationForStartup() != nil)
        }
        return LiveResponsesAdmission(
            backendModel: initial.backendModel, functionName: Self.name, backendAllowed: allowed,
            mayRun: { [weak self] in self?.isCurrentRequest($0) == true },
            approve: { [weak self] requests, finish in
                finish(requests.count == 1 && self?.isCurrentRequest(requests[0]) == true)
                return {}
            },
            execute: { [weak self] request, finish in
                guard let self, let body = begin(request), let ticket = pending?.ticket, pins.arm(request, ticket, manifest: manifest)
                else { finish(nil); return {} }
                bridgeDelivery = finish
                emit("VoiceRealtimeCommonToolBatch", body)
                return {}
            },
            mayDisclose: { [weak self] in self?.bridgeTicket($0, $1) != nil },
            dispatchTicket: { [weak self] in self?.bridgeTicket($0, $1) },
            retireDispatch: { [weak self] in
                if self?.receipt.isConfirmed == false, let challenge = self?.pending?.ticket.challenge {
                    pins.retire(call: self?.call ?? "", challenge: challenge)
                    emit("VoiceRealtimeCommonToolCancelled", ["callId": self?.call ?? "", "challengeId": challenge])
                }
                self?.retire()
            },
            supersedeUnsentRound: { [weak self] request in
                guard let self, let challenge = pending?.ticket.challenge, supersedeUnsentRound(request) else { return false }
                interruptedSaves.cancel(request, challenge: challenge)
                emit("VoiceRealtimeCommonToolCancelled", ["callId": call, "challengeId": challenge])
                return true
            },
            canonicalConfiguration: { [weak self] in self?.configurationForStartup() },
            serialV3: LiveV3SerialTransitions(
                reserve: { [weak self] owner, id, response, offset, empty in
                    guard let self, acknowledged == owner, isCurrent(owner) else { return .deny }
                    return ledger.reserve(id, response: response, offset: offset) { self.advance(empty: empty) }
                },
                resume: { [weak self] owner, id, response in
                    guard let self, acknowledged == owner, isCurrent(owner) else { return false }
                    return ledger.resume(id, response: response) { self.advance(empty: false) }
                },
                stale: ledger.stale, allowsFreshSpeech: { [weak self] in self?.canAdvance(empty: $0) == true },
                rememberFunction: ledger.rememberFunction, acknowledgeBatch: { [weak self] requests in
                    guard let self, pending == nil, !receipt.isConfirmed, !requests.isEmpty, requests.allSatisfy(isCurrentRequest) else { return }
                    receipt.isConfirmed = true
                },
                receipt: receipt, interruptedSaves: interruptedSaves,
            ),
            commonCatalog: catalog,
        )
    }

    func settleBridge(callId: String, challenge: String, exact: String?, completion: @escaping (Bool) -> Void) {
        guard !settling, let pending, callId == call, pending.ticket.challenge == challenge, let deliver = bridgeDelivery
        else { completion(false); return }
        settling = true
        bridgeDelivery = nil
        guard let exact, LiveCommonToolCatalog.validResult(pending.request.name, exact), bridgeTicket(pending.request, exact) != nil,
              pending.ticket.bind({ [weak self, weak pins = bridgePins] accepted in
                  if accepted, let self, self.pending?.ticket.challenge == challenge {
                      receipt.isConfirmed = true
                  }
                  pins?.retire(call: callId, challenge: challenge)
                  completion(accepted)
              })
        else { retire(); deliver(nil); completion(false); return }
        deliver(exact)
    }

    private func canAdvance(empty: Bool) -> Bool {
        receipt.isConfirmed || (empty && !used && pending == nil)
    }

    private func supersedeUnsentRound(_ request: Request) -> Bool {
        // A result that is still queued has not left either; its ticket's retirement empties the queue.
        guard let old = pending, old.request == request, !old.ticket.hasHandedFrame,
              isCurrentRequest(request), pending?.ticket === old.ticket else { return false }
        bridgeDelivery = nil
        pending = nil; used = false; settling = false
        bridgePins?.retire(call: call, challenge: old.ticket.challenge)
        old.ticket.retire()
        return true
    }

    private func advance(empty: Bool) -> Bool {
        guard canAdvance(empty: empty) else { return false }
        pending = nil; used = false; settling = false
        receipt.isConfirmed = false
        return true
    }

    private func bridgeTicket(_ request: Request, _ exact: String) -> Ticket? {
        guard let owned = pending, owned.request == request, isCurrentRequest(request),
              sourceTicketCurrent(request, exact), pending?.ticket === owned.ticket, isCurrentRequest(request)
        else { return nil }
        return owned.ticket
    }
}
