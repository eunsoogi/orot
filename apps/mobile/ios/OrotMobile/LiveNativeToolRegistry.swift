import Foundation

/// Only the shared app-owned Conversation declaration can enter this registry.
struct LiveNativeToolRegistry {
    enum Name: String {
        case canonicalHealthContext = "local-health-context"

        var instruction: String {
            switch self {
            case .canonicalHealthContext:
                "Request only the enabled local health context. Use only independently approved results."
            }
        }
    }

    let eligible: [Name]

    init?(admission: LiveResponsesAdmission) {
        guard let admitted = Name(rawValue: admission.functionName) else { return nil }
        // A name by itself cannot activate the companion path.
        guard admitted != .canonicalHealthContext ||
            (admission.canonicalConfiguration != nil && admission.dispatchTicket != nil)
        else { return nil }
        eligible = [admitted]
    }

    func allows(_ raw: String) -> Bool {
        guard let name = Name(rawValue: raw) else { return false }
        return eligible.contains(name)
    }

    typealias ReceiptScope = (id: String, response: String)

    struct InterruptedRounds {
        var mutedDelegationID: String?
        var retiredBySpeech: ReceiptScope?
    }

    /// A known tool-event ID can be compared after speech retires its round.
    /// An unseen event cannot borrow that round's scope or gain execution authority.
    func receipt(for envelope: [String: Any], owner: LiveResponsesAdmission.Owner,
                 delegation: ReceiptScope?, retiredSpeech: ReceiptScope?,
                 prior: ManagedToolEventReceipt?) -> ManagedToolEventReceipt
    {
        let retired: ReceiptScope? = if delegation == nil, case .tool? = prior {
            retiredSpeech
        } else {
            nil
        }
        let scope = delegation ?? retired
        let event = envelope["event"] as? [String: Any]
        let item = event?["item"] as? [String: Any]
        let kind = item?["type"] as? String
        guard envelope["type"] as? String == "response.event",
              let scope, envelope["delegation_id"] as? String == scope.id,
              event?["type"] as? String == "response.output_item.done",
              kind != "message", kind != "reasoning", let item
        else { return .other }
        // If an event names a response explicitly, it must agree with the retired identity.
        if let retired {
            let reported = [envelope["response_id"], event?["response_id"]].compactMap(\.self)
            guard reported.allSatisfy({ $0 as? String == retired.response }) else { return .malformed }
        }
        return .identity(request(item, owner: owner, delegationID: scope.id, responseID: scope.response))
    }

    func request(_ item: [String: Any], owner: LiveResponsesAdmission.Owner,
                 delegationID: String, responseID: String) -> LiveResponsesAdmission.Request?
    {
        guard item["type"] as? String == "function_call", let name = item["name"] as? String,
              allows(name), let functionID = item["call_id"] as? String,
              RealtimeVoiceToolLease.validID(functionID), let arguments = item["arguments"] as? String
        else { return nil }
        return .canonicalHealth(owner, delegationID, responseID, functionID, arguments)
    }

    /// Bind the advertised JSON to exactly the same typed allowlist used by
    /// the parser. The existing managed serializer still owns grant and schema.
    func configuration(for admission: LiveResponsesAdmission) -> [String: Any]? {
        guard let configuration = admission.configuration(),
              let responses = configuration["responses"] as? [String: Any],
              let tools = responses["tools"] as? [[String: Any]],
              tools.count == eligible.count,
              tools.compactMap({ $0["name"] as? String }) == eligible.map(\.rawValue) else { return nil }
        if eligible == [.canonicalHealthContext],
           !LiveNativeToolManifest.matchesCanonicalHealth(configuration, model: admission.backendModel)
        {
            return nil
        }
        return configuration
    }
}

/// Structural stock identity only. Settings, startup liveness, source proof,
/// and result transport remain with the original admission and ticket owners.
private enum LiveNativeToolManifest {
    static func matchesCanonicalHealth(_ configuration: [String: Any], model: String) -> Bool {
        // Reuse the exact app-owned descriptor; never attest a proposed schema
        // by round-tripping the same provider or companion value.
        var tool = LiveCanonicalContextV3Transport.stock
        tool["type"] = "function"
        tool["strict"] = false
        let expected: [String: Any] = [
            "type": "responses",
            "responses": ["model": model, "tools": [tool]],
        ]
        guard let actual = canonical(configuration), let expected = canonical(expected) else { return false }
        return actual == expected
    }

    private static func canonical(_ value: [String: Any]) -> Data? {
        guard JSONSerialization.isValidJSONObject(value) else { return nil }
        return try? JSONSerialization.data(withJSONObject: value, options: [.sortedKeys])
    }
}
