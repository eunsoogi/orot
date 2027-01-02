import Foundation

/// The saves: listed for every consent version, one closed outcome. A save of a stored original
/// carries one opaque target; a change of a memory or record carries only its declared fields.
@MainActor
extension LiveNativeToolRegistryHostRegression {
    static let changeName = "change-memories-and-records"
    static func change(_ words: String) -> String {
        #"{"action":"save","item":"memory","target":"","from":"\#(words)","text":"\#(words)"}"#
    }

    static let originalNames = ["remember-conversation-answer", "remember-daily-report", "remember-possibilities-report",
                                "remember-health-summary", "remember-visit-questions"]
    static let saveNames = [changeName] + originalNames

    static func checkSaveCatalog() {
        let v4 = LiveCommonToolCatalog.v4
        precondition(LiveCommonToolCatalog.saves.compactMap { $0["name"] as? String } == saveNames, "generated save order")
        guard let registry = LiveNativeToolRegistry(admission: admission(catalog: v4)),
              let v3 = LiveNativeToolRegistry(admission: admission())
        else { preconditionFailure("save registry") }
        let targets = ["previous_completed_answer", "preceding_daily_report", "preceding_possibilities_report",
                       "preceding_health_summary", "preceding_visit_questions"]
        let calls = [(changeName, change(String(repeating: "\u{AC00}", count: 500)))] +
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
        let long = change(String(repeating: "\u{AC00}", count: 6000))
        precondition(!v4.boundedArguments(changeName, long), "a change stays bounded")
        print("save catalog: the user's words and stored originals")
    }
}
