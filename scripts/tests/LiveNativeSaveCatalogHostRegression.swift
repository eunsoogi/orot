import Foundation

/// The saves: listed for every consent version, one closed outcome. A save of a stored original
/// carries one opaque target; a save of the user's words carries only those.
@MainActor
extension LiveNativeToolRegistryHostRegression {
    static let statementFields = [("save-ordinary-conversation-memory", "statement"), ("save-past-health-history", "userMessage"),
                                  ("remember-prior-user-statement", "userMessage"),
                                  ("remember-current-user-statement", "statement")]
    static let originalNames = ["remember-conversation-answer", "remember-daily-report", "remember-possibilities-report",
                                "remember-health-summary", "remember-visit-questions"]
    static let saveNames = statementFields.map(\.0) + originalNames

    static func checkSaveCatalog() {
        let v4 = LiveCommonToolCatalog.v4
        precondition(LiveCommonToolCatalog.saves.compactMap { $0["name"] as? String } == saveNames, "generated save order")
        guard let registry = LiveNativeToolRegistry(admission: admission(catalog: v4)),
              let v3 = LiveNativeToolRegistry(admission: admission())
        else { preconditionFailure("save registry") }
        let targets = ["previous_completed_answer", "preceding_daily_report", "preceding_possibilities_report",
                       "preceding_health_summary", "preceding_visit_questions"]
        let calls = statementFields.map { ($0.0, "{\"\($0.1)\":\"\(String(repeating: "\u{AC00}", count: 1000))\"}") } +
            zip(originalNames, targets).map { ($0, "{\"target\":\"\($1)\"}") }
        for (name, arguments) in calls {
            let call: [String: Any] = ["type": "function_call", "name": name, "call_id": "fc_save",
                                       "arguments": arguments]
            precondition(registry.request(call, owner: owner, delegationID: "d1", responseID: "r1")?.name == name, "save request")
            precondition(v3.request(call, owner: owner, delegationID: "d1", responseID: "r1")?.name == name, "v3 lists the save")
            var content = call
            content["arguments"] = arguments.dropLast() + ",\"content\":\"model text\"}"
            precondition(registry.request(content, owner: owner, delegationID: "d1", responseID: "r1") == nil,
                         "a save carries only its declared field")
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
        let long = "{\"userMessage\":\"\(String(repeating: "\u{AC00}", count: 1400))\"}"
        precondition(!v4.boundedArguments("save-past-health-history", long), "a statement stays bounded")
        print("save catalog: the user's words and stored originals")
    }
}
