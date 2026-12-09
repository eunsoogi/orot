import Foundation

/// The v4 conversation read catalog: exact order, attestation, admission,
/// arguments and result shape. V3 never reaches a read.
extension LiveNativeToolRegistryHostRegression {
    static func checkReadCatalog() {
        let v4 = LiveCommonToolCatalog.v4
        precondition(LiveCommonToolCatalog.named("common-tools-v4") == v4, "v4 policy")
        precondition(LiveCommonToolCatalog.named("common-tools-v2") == nil, "unknown policy")
        precondition(LiveCommonToolCatalog.v3.names == ["local-health-context"], "v3 stays health only")
        let names = ["local-health-context", "local-personal-records", "local-reviewed-memory", "local-medical-documents",
                     "local-generated-artifacts", "local-conversation-artifacts", "local-research-artifacts",
                     "artifact-personal-source", "artifact-reviewed-memory-source"]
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
        precondition(!LiveCommonToolCatalog.validResult("local-personal-records", read("local-reviewed-memory", [item])),
                     "result names another tool")
        precondition(!LiveCommonToolCatalog.validResult("local-personal-records", read("local-personal-records", [item], "yes")),
                     "completeness is a boolean")
        precondition(!LiveCommonToolCatalog.validResult("local-personal-records", read("local-personal-records",
                                                                                         Array(repeating: item, count: 9).enumerated().map {
                                                                                             var copy = $1; copy["evidenceId"] = "e\($0)"; return copy
                                                                                         })), "at most eight items")
        precondition(!LiveCommonToolCatalog.validResult("save-past-health-history", read("save-past-health-history", [item])),
                     "unregistered tool result")
        let kind = LiveNativeResultDispatchAuthority.ResultKind.canonicalRead("local-personal-records")
        precondition(kind.allows(read("local-personal-records", [item])), "read ticket kind")
        precondition(!LiveNativeResultDispatchAuthority.ResultKind.canonicalHealth.allows(read("local-personal-records", [item])),
                     "health ticket refuses a read result")
        print("read catalog: v4 only, exact reads")
    }
}
