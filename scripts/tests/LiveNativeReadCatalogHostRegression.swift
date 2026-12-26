import Foundation

/// The v4 conversation catalog: exact order, attestation, admission,
/// arguments and result shape. V3 never reaches a read.
@MainActor
extension LiveNativeToolRegistryHostRegression {
    static func checkReadCatalog() {
        let v4 = LiveCommonToolCatalog.v4
        precondition(LiveCommonToolCatalog.named("common-tools-v4") == v4, "v4 policy")
        precondition(LiveCommonToolCatalog.named("common-tools-v2") == nil, "unknown policy")
        precondition(LiveCommonToolCatalog.v3.names == ["local-health-context"], "v3 stays health only")
        let names = ["local-health-context", "local-personal-records", "local-reviewed-memory", "local-medical-documents",
                     "local-generated-artifacts", "local-conversation-artifacts", "local-research-artifacts",
                     "artifact-personal-source", "artifact-reviewed-memory-source", "local-saved-recording-transcript"] + saveNames
        precondition(v4.names == names, "generated v4 catalog order")
        precondition(v4.attests(v4.descriptors), "exact v4 descriptors attest")
        var changed = v4.descriptors
        changed[3]["description"] = "Read everything."
        precondition(!v4.attests(changed), "changed read description does not attest")
        precondition(!v4.attests(Array(v4.descriptors.dropLast())), "partial catalog does not attest")
        precondition(!LiveCommonToolCatalog.v3.attests(v4.descriptors), "v3 refuses the v4 catalog")

        guard let registry = LiveNativeToolRegistry(admission: admission(catalog: v4)) else {
            preconditionFailure("v4 admission registers its catalog")
        }
        precondition(registry.eligible.map(\.rawValue) == names, "v4 eligible table")
        precondition(registry.configuration(for: admission(catalog: v4)) != nil, "v4 configuration matches")
        precondition(registry.configuration(for: admission()) == nil, "v3 configuration is not the v4 snapshot")
        let v3 = LiveNativeToolRegistry(admission: admission())
        precondition(v3?.allows("local-personal-records") == false, "v3 refuses read tools")
        let call: [String: Any] = ["type": "function_call", "name": "local-personal-records", "call_id": "fc_2",
                                   "arguments": #"{"query":"blood pressure"}"#]
        let request = registry.request(call, owner: owner, delegationID: "d1", responseID: "r1")
        precondition(request?.name == "local-personal-records", "admitted read request")
        precondition(request?.canonicalArguments == call["arguments"] as? String, "read arguments keep exact bytes")
        var unknown = call
        unknown["arguments"] = #"{"query":"x","delete":true}"#
        precondition(registry.request(unknown, owner: owner, delegationID: "d1", responseID: "r1") == nil,
                     "unknown read argument")
        precondition(v3?.request(call, owner: owner, delegationID: "d1", responseID: "r1") == nil, "v3 refuses the read call")

        func read(_ tool: String, _ items: [[String: String]], _ complete: Any = true) -> String {
            let data = try! JSONSerialization.data(withJSONObject: ["tool": tool, "items": items, "complete": complete])
            return String(decoding: data, as: UTF8.self)
        }
        let item = ["evidenceId": "e1", "evidenceRevision": "v1", "content": "BP 120/80"]
        precondition(LiveCommonToolCatalog.validResult("local-personal-records", read("local-personal-records", [item])),
                     "valid read result")
        precondition(LiveCommonToolCatalog.validResult("local-reviewed-memory", read("local-reviewed-memory", [], false)),
                     "an empty incomplete read is a result")
        checkUnavailableResult(item)
        precondition(!LiveCommonToolCatalog.validResult("local-personal-records", read("local-reviewed-memory", [item])),
                     "result names another tool")
        precondition(!LiveCommonToolCatalog.validResult("local-personal-records", read("local-personal-records", [item], "yes")),
                     "completeness is a boolean")
        precondition(!LiveCommonToolCatalog.validResult("local-personal-records", read("local-personal-records",
                                                                                       Array(repeating: item, count: 9).enumerated().map {
                                                                                           var copy = $1; copy["evidenceId"] = "e\($0)"; return copy
                                                                                       })), "at most eight items")
        precondition(!LiveCommonToolCatalog.validResult("synthetic-unregistered-tool", read("synthetic-unregistered-tool", [item])),
                     "unregistered tool result")
        let kind = LiveNativeResultDispatchAuthority.ResultKind.canonicalRead("local-personal-records")
        precondition(kind.allows(read("local-personal-records", [item])), "read ticket kind")
        precondition(!LiveNativeResultDispatchAuthority.ResultKind.canonicalHealth.allows(read("local-personal-records", [item])),
                     "health ticket refuses a read result")
        checkSearchCatalog(v4)
        print("read catalog: v3 health, v4 exact reads, v5 and v6 optional search subsets")
    }

    /// A saved recording that is deleted or has no transcript is never an empty read.
    private static func checkUnavailableResult(_ item: [String: String]) {
        let tool = "local-saved-recording-transcript"
        func valid(_ items: [[String: String]], complete: Bool, unavailable: Any, extra: Bool = false) -> Bool {
            var body: [String: Any] = ["tool": tool, "items": items, "complete": complete, "unavailable": unavailable]
            if extra {
                body["reason"] = "x"
            }
            let data = try! JSONSerialization.data(withJSONObject: body)
            return LiveCommonToolCatalog.validResult(tool, String(decoding: data, as: UTF8.self))
        }
        precondition(valid([], complete: false, unavailable: true), "an unavailable source is a result")
        precondition(!valid([item], complete: false, unavailable: true), "an unavailable source carries no item")
        precondition(!valid([], complete: true, unavailable: true), "an unavailable source is never complete")
        precondition(!valid([], complete: false, unavailable: false), "availability is only stated when missing")
        precondition(!valid([], complete: false, unavailable: 1), "availability is a boolean")
        precondition(!valid([], complete: false, unavailable: true, extra: true), "no other result key")
    }

    private static func checkSearchCatalog(_ v4: LiveCommonToolCatalog) {
        let external = LiveStockHealthAttestation.searches
        let names = ["public-web-search", "europe-pmc-publication-search"]
        precondition(external.compactMap { $0["name"] as? String } == names)
        precondition(!v4.attests(v4.descriptors + external), "v4 never admits a search")
        for (version, subset) in ["v5", "v6"].flatMap({ version in
            [[], [external[0]], [external[1]], external].map { (version, $0) }
        }) {
            let tools = v4.descriptors + subset
            guard let catalog = LiveCommonToolCatalog.named("common-tools-" + version, requested: ["tools": tools]),
                  let registry = LiveNativeToolRegistry(admission: admission(catalog: catalog))
            else { preconditionFailure(version + " subset") }
            precondition(catalog.attests(tools))
            for name in names {
                let enabled = subset.contains { $0["name"] as? String == name }
                precondition(registry.allows(name) == enabled)
                precondition(catalog.boundedArguments(name, #"{"topics":["sleep"]}"#) == enabled)
                precondition(!catalog.boundedArguments(name, #"{"query":"synthetic transcript"}"#))
            }
            var forged = tools
            forged[0]["description"] = "Forged"
            precondition(!catalog.attests(forged))
            precondition(!catalog.attests(Array(tools.dropFirst())))
        }
    }
}
