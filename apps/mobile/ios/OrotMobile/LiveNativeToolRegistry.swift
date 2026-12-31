import CoreFoundation
import CryptoKit
import Foundation

/// Only the shared app-owned Conversation declaration can enter this registry.
struct LiveNativeToolRegistry {
    let eligible: [Name]
    private let manifest: LiveNativeToolManifest
    private let admitted: Set<String>
    let catalog: LiveCommonToolCatalog

    init?(admission: LiveResponsesAdmission) {
        let catalog = admission.commonCatalog ?? .v3
        let descriptors = catalog.descriptors
        let names = catalog.names.compactMap(Name.init(rawValue:))
        // The admission issues canonical result tickets only for its own catalog.
        guard admission.functionName == Name.canonicalHealthContext.rawValue,
              admission.canonicalConfiguration != nil, admission.dispatchTicket != nil,
              !descriptors.isEmpty, names.count == descriptors.count,
              let manifest = LiveNativeToolManifest(requested: descriptors, authorized: descriptors),
              names.allSatisfy({ manifest.canonicalID(for: $0.rawValue) == $0.rawValue })
        else { return nil }
        self.manifest = manifest
        self.catalog = catalog
        admitted = Set(names.map(\.rawValue))
        eligible = names
    }

    func allows(_ raw: String) -> Bool {
        manifest.canonicalID(for: raw).map(admitted.contains) == true
    }

    typealias ReceiptScope = (id: String, response: String)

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
        if let admitted = request(item, owner: owner, delegationID: scope.id, responseID: scope.response) {
            return .identity(admitted)
        }
        // Keep replay identity for an unadmitted function call; its name and arguments never leave in the answer.
        guard kind == "function_call", let id = item["call_id"] as? String, RealtimeVoiceToolLease.validID(id),
              let bytes = try? JSONSerialization.data(withJSONObject: [scope.id, scope.response, item] as [Any], options: [.sortedKeys])
        else { return .malformed }
        return .tool(SHA256.hash(data: bytes))
    }

    func request(_ item: [String: Any], owner: LiveResponsesAdmission.Owner,
                 delegationID: String, responseID: String) -> LiveResponsesAdmission.Request?
    {
        guard item["type"] as? String == "function_call", let name = item["name"] as? String,
              allows(name), let functionID = item["call_id"] as? String,
              RealtimeVoiceToolLease.validID(functionID), let arguments = item["arguments"] as? String
        else { return nil }
        if name == Name.canonicalHealthContext.rawValue {
            return .canonicalHealth(owner, delegationID, responseID, functionID, arguments)
        }
        guard catalog.boundedArguments(name, arguments) else { return nil }
        return .init(owner: owner, delegationID: delegationID, responseID: responseID, functionID: functionID,
                     name: name, canonicalArguments: arguments)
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

    /// One response may ask for one tool: the call confirms and answers a single request at a time.
    func configuration(model: String) -> [String: Any] {
        let tools = declarations.map { entry in
            var tool = entry
            tool.removeValue(forKey: "canonicalId")
            tool["type"] = "function"
            tool["strict"] = false
            return tool
        }
        return ["type": "responses", "responses": ["model": model, "tools": tools, "parallel_tool_calls": false]]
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

/// Collect indexed output events for a single, already-owned response.
struct LiveCompletedFunctionSet {
    private struct Item: Equatable {
        let id: String
        let kind: String
        let function: String?
    }

    private var announced: [Int: Item] = [:]
    private var completed = Set<Int>()
    private var closedResponse: String?

    /// Bind replay detection to the event metadata as well as the call payload.
    func receipt(_ envelope: [String: Any]) -> ManagedToolEventReceipt? {
        guard let event = envelope["event"] as? [String: Any], let type = event["type"] as? String,
              ["response.output_item.added", "response.output_item.done", "response.completed"].contains(type)
        else { return nil }
        let item = event["item"] as? [String: Any]
        let response = event["response"] as? [String: Any]
        // A replay must also retain the command that authorized this continuation.
        let fields: [Any?] = [type, envelope["delegation_id"], envelope["client_event_id"],
                              envelope["response_id"], event["response_id"],
                              event["output_index"], item?["id"], item?["type"], item?["call_id"], item?["name"],
                              item?["arguments"], response?["id"], response?["status"]]
        guard let bytes = try? JSONSerialization.data(withJSONObject: fields.map { $0 ?? NSNull() }),
              bytes.count <= 8192 else { return .malformed }
        return .tool(SHA256.hash(data: bytes))
    }

    mutating func observe(_ envelope: [String: Any], event: [String: Any], type: String, response: String) -> Bool {
        guard ["response.output_item.added", "response.output_item.done", "response.completed"].contains(type)
        else { return true }
        let reported = [envelope["response_id"], event["response_id"]].compactMap(\.self)
        guard closedResponse == nil, reported.allSatisfy({ $0 as? String == response }) else { return false }
        if type == "response.completed" {
            // The Live terminal snapshot omits output. Close what was announced,
            // and fail closed when any observed slot lacks its completion. A
            // completely absent tail is indistinguishable from a shorter response.
            // This observation alone cannot authorize production batch proofs.
            guard let terminal = event["response"] as? [String: Any], terminal["id"] as? String == response,
                  terminal["status"] as? String == "completed" else { return false }
            guard announced.count == completed.count, Set(announced.keys) == Set(0 ..< announced.count) else { return false }
            closedResponse = response
            return true
        }
        guard let number = event["output_index"] as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID(),
              let index = Int(exactly: number.doubleValue), (0 ..< 64).contains(index),
              let item = event["item"] as? [String: Any], let id = item["id"] as? String,
              RealtimeVoiceToolLease.validID(id), let kind = item["type"] as? String
        else { return false }
        let function = kind == "function_call" ? item["call_id"] as? String : nil
        guard kind != "function_call" || function.map(RealtimeVoiceToolLease.validID) == true else { return false }
        let observed = Item(id: id, kind: kind, function: function)
        if type == "response.output_item.done" {
            return announced[index] == observed && completed.insert(index).inserted
        }
        guard announced[index] == nil, !announced.values.contains(where: {
            $0.id == id || (function != nil && $0.function == function)
        }) else { return false }
        announced[index] = observed
        return true
    }

    /// This app-owned receipt describes the observed slots, never unseen provider output.
    func completedRequests(_ requests: [LiveResponsesAdmission.Request]) -> [LiveResponsesAdmission.Request]? {
        let ids = (0 ..< announced.count).compactMap { announced[$0]?.function }
        guard let closedResponse, let first = requests.first, requests.count == ids.count,
              Set(requests.map(\.functionID)) == Set(ids),
              requests.allSatisfy({ $0.owner == first.owner && $0.delegationID == first.delegationID && $0.responseID == closedResponse })
        else { return nil }
        return ids.compactMap { id in requests.first { $0.functionID == id } }
    }
}
