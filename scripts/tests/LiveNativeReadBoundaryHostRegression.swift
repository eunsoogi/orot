import Foundation

/// Negative boundaries of the Live read tools: each consent version resolves to its
/// own catalog and witness scope, and a malformed read result never passes a read ticket.
@MainActor
extension LiveNativeToolRegistryHostRegression {
    /// V3 lists every read, but only the health result can leave the device.
    private static func checkOutsideConsent() {
        for name in LiveCommonToolCatalog.v4.names {
            let refused = LiveCommonToolCatalog.outsideConsentResult(name)
            let read = !saveNames.contains(name) && name != "local-health-context"
            precondition(LiveCommonToolCatalog.validResult(name, refused) == read, "only a record read is outside consent")
            precondition(LiveCommonToolCatalog.v3.admitsResult(name, refused) == read, "v3 returns the closed code")
            let item = ["evidenceId": "e1", "evidenceRevision": "v1", "content": "BP 120/80"]
            let data = try! JSONSerialization.data(withJSONObject: ["tool": name, "items": [item], "complete": true])
            let record = String(decoding: data, as: UTF8.self)
            precondition(!LiveCommonToolCatalog.v3.admitsResult(name, record), "v3 never returns another record")
            precondition(LiveCommonToolCatalog.v4.admitsResult(name, record) == read, "v4 returns the read")
            precondition(!LiveCommonToolCatalog.validResult(name, refused.dropLast() + ",\"items\":[]}"), "the code is exact")
        }
        let health = result([["evidenceId": "e1", "evidenceRevision": "v1", "content": "synthetic"]])
        precondition(LiveCommonToolCatalog.v3.admitsResult("local-health-context", health), "v3 returns health")
        let save = "{\"tool\":\"\(saveNames[0])\",\"status\":\"saved\"}"
        precondition(LiveCommonToolCatalog.v3.admitsResult(saveNames[0], save), "v3 returns a save outcome")
    }

    static func checkReadBoundary() {
        precondition(LiveCommonToolCatalog.named("common-tools-v3") == .v3, "named v3 keeps its policy")
        checkOutsideConsent()
        precondition(LiveCommonToolCatalog.named("common-tools-v4") != .v3, "named v4 is not v3")
        precondition(LiveCommonToolCatalog.named("common-tools-v5")?.policy == "common-tools-v5", "named v5 keeps its policy")
        precondition(LiveCommonToolCatalog.named("common-tools-v6")?.policy == "common-tools-v6", "named v6 keeps its policy")
        precondition(LiveCommonToolCatalog.named("common-tools-v7") == nil, "an unknown version has no catalog")

        let tool = "local-personal-records"
        let item = ["evidenceId": "e1", "evidenceRevision": "v1", "content": "BP 120/80"]
        func read(_ items: [[String: String]], name: String = tool, complete: Any? = true, extra: Bool = false) -> String {
            var object: [String: Any] = ["tool": name, "items": items]
            if let complete {
                object["complete"] = complete
            }
            if extra {
                object["raw"] = "synthetic"
            }
            let data = try! JSONSerialization.data(withJSONObject: object)
            return String(decoding: data, as: UTF8.self)
        }
        var fourthKey = item
        fourthKey["raw"] = "synthetic"
        var emptyContent = item
        emptyContent["content"] = ""
        var duplicate = item
        duplicate["evidenceRevision"] = "v2"
        let nine = (0 ..< 9).map { index -> [String: String] in
            var copy = item; copy["evidenceId"] = "e\(index)"; return copy
        }
        let malformed: [(String, String)] = [
            ("fourth item key", read([fourthKey])),
            ("fourth result key", read([item], extra: true)),
            ("missing completeness", read([item], complete: nil)),
            ("string completeness", read([item], complete: "yes")),
            ("numeric completeness", read([item], complete: 1)),
            ("empty content", read([emptyContent])),
            ("duplicate evidence", read([item, duplicate])),
            ("nine items", read(nine)),
            ("another tool", read([item], name: "local-reviewed-memory")),
            ("plain text", "BP 120/80"),
            ("empty output", ""),
        ]

        let authority = LiveNativeResultDispatchAuthority()
        guard let ticket = authority.beginV3Canonical(call: "c9", challenge: "k9", delegation: "d1",
                                                      resultKind: .canonicalRead(tool), current: { true })
        else { preconditionFailure("current owner mints a read ticket") }
        precondition(ticket.resultKind == .canonicalRead(tool) && ticket.requiresWireReceipt, "read ticket kind")
        precondition(ticket.resultKind.allows(read([item])), "read ticket admits an exact result")
        precondition(ticket.resultKind.allows(read([], complete: false)), "read ticket admits an empty partial result")
        for (label, output) in malformed {
            precondition(!LiveCommonToolCatalog.validResult(tool, output), "catalog refuses \(label)")
            precondition(!ticket.resultKind.allows(output), "read ticket refuses \(label)")
        }

        let recipient = LiveNativeResultBatch.Recipient(provider: "openai", model: "gpt-6-luna",
                                                        accountEpoch: "epoch", grantGeneration: "grant")
        let owner = LiveNativeResultBatch.Owner(call: "c9", session: "s9", epoch: UUID(), delegation: "d1",
                                                response: "r1", recipient: recipient)
        func batch(_ second: String) -> LiveNativeResultBatch? {
            let outputs = [("fc_1", read([item])), ("fc_2", second)].map { function, text in
                LiveNativeResultBatch.Proof(owner: owner, function: function, text: text, kind: .canonicalRead(tool),
                                            sourceCurrent: { _, _, _ in true }, release: {})
            }
            return LiveNativeResultBatch(owner: owner, functions: ["fc_1", "fc_2"], outputs: outputs, owns: { $0 == owner })
        }
        precondition(batch(read([], complete: false)) != nil, "exact read batch")
        for (label, output) in malformed {
            precondition(batch(output) == nil, "read batch refuses \(label)")
        }
        print("read boundary: v3 returns health only, malformed read results refused")
    }

    /// Each reviewed marker scope must name its own consent version.
    static func checkSettingsWitness() {
        let response = String(repeating: "a", count: 64)
        let voice = String(repeating: "b", count: 64)
        let epoch = String(repeating: "c", count: 64)
        guard let base = LiveResponsesSettingsGrant(["backendModel": "gpt-6-luna", "generation": response,
                                                     "grantID": response + "-model"])
        else { preconditionFailure("synthetic settings grant") }
        let pair: [String: Any] = ["version": 1, "credentialEpoch": epoch, "backendModel": base.backendModel,
                                   "speechModel": "gpt-live-1.1", "voiceGeneration": voice, "responsesGeneration": response]
        let rows: [String: [String: Any]] = [
            "com.orot.mobile.voice-settings.v1": ["apiKey": "synthetic-account", "credentialEpoch": epoch,
                                                  "effectiveResponsesGeneration": response, "pairCandidates": [["pair": pair]]],
            "com.orot.mobile.settings-consent-authority.v1.voice": ["version": 1, "status": "active", "generation": voice],
            "com.orot.mobile.settings-consent-authority.v1.voice-responses": ["version": 1, "status": "active",
                                                                              "generation": response],
        ]
        func marker(_ suffix: String) -> [String: String] {
            ["scope": "selected-live-conversation-local-tools-" + suffix, "providerId": "openai-live-responses",
             "recipient": "OpenAI Responses (Live)", "backendModel": base.backendModel, "credentialEpoch": epoch,
             "generation": response, "grantID": base.grantID, "voiceGeneration": voice]
        }
        func resolve(_ version: String, _ row: [String: String]) -> LiveConversationToolsSettingsWitness? {
            let service = "com.orot.mobile.live-conversation-tools-policy.\(version)." + response
            return LiveConversationToolsSettingsWitness.resolve(
                base: base, key: "synthetic-account", protected: { true },
                read: { service, _ in rows[service] },
                policy: { requested, account in
                    requested == service && account == "live-conversation-tools-policy" ? row : nil
                },
            )
        }
        for version in ["v3", "v4", "v5", "v6"] {
            precondition(resolve(version, marker(version))?.policy == "common-tools-" + version, "exact \(version) witness")
            for other in ["v3", "v4", "v5", "v6"] where other != version {
                precondition(resolve(version, marker(other)) == nil, "\(version) refuses a \(other) scope")
            }
            var wrongGrant = marker(version)
            wrongGrant["grantID"] = "other-model"
            precondition(resolve(version, wrongGrant) == nil, "\(version) refuses another grant")
            var extra = marker(version)
            extra["extra"] = "synthetic"
            precondition(resolve(version, extra) == nil, "\(version) refuses an extra marker field")
        }
        print("settings witness: each marker scope names its own version")
    }
}
