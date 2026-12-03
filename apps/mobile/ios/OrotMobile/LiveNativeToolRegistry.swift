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
    private let manifest: LiveNativeToolManifest
    private let admissionCanonicalID: String

    init?(admission: LiveResponsesAdmission) {
        let catalog = [LiveCanonicalContextV3Transport.stock]
        // The active admission only issues canonical health result tickets.
        guard let admitted = Name(rawValue: admission.functionName),
              admission.canonicalConfiguration != nil, admission.dispatchTicket != nil,
              let manifest = LiveNativeToolManifest(requested: catalog, authorized: catalog),
              manifest.canonicalID(for: admitted.rawValue) == admitted.rawValue
        else { return nil }
        self.manifest = manifest
        admissionCanonicalID = admitted.rawValue
        eligible = [admitted]
    }

    func allows(_ raw: String) -> Bool {
        manifest.canonicalID(for: raw) == admissionCanonicalID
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

    /// Use the same snapshot for provider registration and incoming calls.
    func configuration(for admission: LiveResponsesAdmission) -> [String: Any]? {
        guard let configuration = admission.configuration(),
              manifest.matches(configuration, model: admission.backendModel)
        else { return nil }
        return configuration
    }
}

/// A snapshot of an already-authorized app catalog. The bridge must compare
/// it with the native owner's expected catalog before advertising any tools.
struct LiveNativeToolManifest {
    let declarations: [[String: Any]]
    private let canonicalIDs: [String: String]

    init?(requested: [[String: Any]], authorized: [[String: Any]]) {
        guard !authorized.isEmpty, let expected = Self.canonical(["tools": authorized]),
              Self.canonical(["tools": requested]) == expected,
              let snapshot = (try? JSONSerialization.jsonObject(with: expected)) as? [String: Any],
              let declarations = snapshot["tools"] as? [[String: Any]]
        else { return nil }
        var ids: [String: String] = [:]
        var usedCanonical = Set<String>()
        for entry in declarations {
            guard let name = entry["name"] as? String, (1 ... 64).contains(name.utf8.count),
                  name.utf8.allSatisfy({ (65 ... 90).contains($0) || (97 ... 122).contains($0) ||
                          (48 ... 57).contains($0) || $0 == 45 || $0 == 95 }),
                  let description = entry["description"] as? String, !description.isEmpty,
                  let parameters = entry["parameters"] as? [String: Any],
                  parameters["type"] as? String == "object", ids[name] == nil
            else { return nil }
            let id: String
            switch Set(entry.keys) {
            case ["name", "description", "parameters"]:
                id = name
            case ["name", "description", "parameters", "canonicalId"]:
                guard let canonical = entry["canonicalId"] as? String, !canonical.isEmpty else { return nil }
                id = canonical
            default:
                return nil
            }
            guard usedCanonical.insert(id).inserted else { return nil }
            ids[name] = id
        }
        // An alias must not hide another app tool's canonical identity.
        guard ids.allSatisfy({ $0.key == $0.value || !usedCanonical.contains($0.key) }) else { return nil }
        self.declarations = declarations
        canonicalIDs = ids
    }

    /// The app reports IDs explicitly, even when V3 uses identity wire names.
    func attestsPreparedTurn(_ tools: [[String: Any]]) -> Bool {
        let expected = declarations.map { declaration in
            var entry = declaration
            if let name = declaration["name"] as? String {
                entry["canonicalId"] = canonicalIDs[name]
            }
            return entry
        }
        guard let actual = Self.canonical(["tools": tools]),
              let exact = Self.canonical(["tools": expected]) else { return false }
        return actual == exact
    }

    func canonicalID(for name: String) -> String? {
        canonicalIDs[name]
    }

    func configuration(model: String) -> [String: Any] {
        let tools = declarations.map { entry in
            var tool = entry
            tool.removeValue(forKey: "canonicalId")
            tool["type"] = "function"
            tool["strict"] = false
            return tool
        }
        return ["type": "responses", "responses": ["model": model, "tools": tools]]
    }

    func matches(_ configuration: [String: Any], model: String) -> Bool {
        guard let actual = Self.canonical(configuration),
              let expected = Self.canonical(self.configuration(model: model))
        else { return false }
        return actual == expected
    }

    private static func canonical(_ value: [String: Any]) -> Data? {
        guard JSONSerialization.isValidJSONObject(value) else { return nil }
        return try? JSONSerialization.data(withJSONObject: value, options: [.sortedKeys])
    }
}
