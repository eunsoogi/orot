import Foundation

/// The saves of a stored original: v4 and v5 only, one opaque target, one
/// closed outcome. No content reaches or leaves the native transport.
@MainActor
extension LiveNativeToolRegistryHostRegression {
    static let saveNames = ["remember-conversation-answer", "remember-daily-report", "remember-possibilities-report",
                            "remember-health-summary", "remember-visit-questions"]

    static func checkSaveCatalog() {
        let v4 = LiveCommonToolCatalog.v4
        precondition(LiveCommonToolCatalog.saves.compactMap { $0["name"] as? String } == saveNames, "generated save order")
        guard let registry = LiveNativeToolRegistry(admission: admission(catalog: v4)),
              let v3 = LiveNativeToolRegistry(admission: admission())
        else { preconditionFailure("save registry") }
        let targets = ["previous_completed_answer", "preceding_daily_report", "preceding_possibilities_report",
                       "preceding_health_summary", "preceding_visit_questions"]
        for (name, target) in zip(saveNames, targets) {
            let call: [String: Any] = ["type": "function_call", "name": name, "call_id": "fc_save",
                                       "arguments": "{\"target\":\"\(target)\"}"]
            precondition(registry.request(call, owner: owner, delegationID: "d1", responseID: "r1")?.name == name, "save request")
            precondition(v3.request(call, owner: owner, delegationID: "d1", responseID: "r1") == nil, "v3 has no save")
            var content = call
            content["arguments"] = "{\"target\":\"\(target)\",\"content\":\"model text\"}"
            precondition(registry.request(content, owner: owner, delegationID: "d1", responseID: "r1") == nil,
                         "a save never carries content")
            for status in ["saved", "not_saved", "nothing_to_save", "unknown"] {
                let result = "{\"tool\":\"\(name)\",\"status\":\"\(status)\"}"
                precondition(LiveCommonToolCatalog.validResult(name, result), "closed outcome")
                precondition(LiveNativeResultDispatchAuthority.ResultKind.canonicalRead(name).allows(result), "save ticket kind")
                precondition(!LiveCommonToolCatalog.validResult("local-personal-records", result), "a read is not a save")
            }
            for refused in ["{\"tool\":\"\(name)\",\"status\":\"done\"}", "{\"tool\":\"\(name)\"}",
                            "{\"tool\":\"other\",\"status\":\"saved\"}",
                            "{\"tool\":\"\(name)\",\"status\":\"saved\",\"title\":\"private\"}",
                            "{\"tool\":\"\(name)\",\"items\":[],\"complete\":true}"]
            {
                precondition(!LiveCommonToolCatalog.validResult(name, refused), "other save result")
            }
        }
        print("save catalog: stored originals only")
    }
}
