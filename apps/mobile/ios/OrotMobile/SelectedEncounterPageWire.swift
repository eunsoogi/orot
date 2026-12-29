import CryptoKit
import Foundation
import OpenAIProvider

/// The native route accepts only the exact closed stock task. It rebuilds
/// every variable byte from the selected canonical rows and retains no prompt
/// or citation fields that could carry unrelated text from React.
enum SelectedEncounterPageWire {
    private static let planningPrefix = "\nResearch planning capacity for this response: "
    // Digests cover only the fixed stock scaffold, never a recording.
    private static let legacyInstructionDigest = "7161cffc43c7081d3416f3718bed488abb14c67a2c20799350bbf49e1b22f394"
    private static let legacySchemaDigest = "1832875781a771e67ae4f258cdda4622112a9cb6eeedcae004b8fb7b7bebeb3c"

    private static let instructionDigest = "bf38073a2bda293b7555850e9620dfe3a16e6cff2d19a4731907c13f93cf9395"
    private static let schemaDigest = "515788328a3c5862ef5485fed5329cdc7905dc016ad0e2d938d7c08737929d48"
    private static let policyDigest = "0486e8b53bca2dcd91d850828f3443ec4133f1f00501d6dc3ff4933590fca965"
    /// The policy of the final step: the read exchange stays and no tool is listed.
    private static let closingPolicyDigest = "70ea42987d531817d21f61c4d15ab2113da4223d14300fc564fff9063600f239"
    /// Only the exact shared definitions can enter the native transport.
    private static let definitions = [
        "local-saved-recording-transcript": "bb4806f10120e0eeb1da5d492c2554c2715122577df103a3444af3590c98f75e",
        "local-health-context": "b8215eaf75c74ea56178f54ac8ee4305a813525c626cbd10b1741431dca6207e",
        "local-personal-records": "ae6cf282eadc657c8490a85cdebcc964c38919523cfdd735ffe3877fe9a84a3f",
        "local-reviewed-memory": "f0051203b4d596f7729728d4a6953e6e59f98d80523b7b50b7ceabed183ab7f7",
        "local-medical-documents": "ecc8a228c865fb4184d265bbba9bb14323313eec5344b757714da8c9276c6bf2",
        "local-generated-artifacts": "c8f900f40eb8bcb395c93bb96de497b6cd0e7a16f6bfcb20fcd7ae459f35686b",
        "local-conversation-artifacts": "c245d91866e2854cdedccda7c173e70672c6120a91b09ad38f699583706046b3",
        "local-research-artifacts": "57048443a6c1c4600a48039812d7ca9bb1b058309928867cecad6eb6bcafbd93",
        "artifact-personal-source": "7c96fa0715478a8b541d1e8189b66dd8dfdf62078b0eb775ac76428554eaa724",
        "artifact-reviewed-memory-source": "28e3feea1a7c77a03bd9c1f0f4c1617005c33f39fcd1533808f9065d7ab8d756",
        "save-ordinary-conversation-memory": "4906ef60f63613da346c2d93de0ddf77ebb45136259da9e69e7c61cdaf431e54",
        "save-past-health-history": "d064eafcaffe6ba978658e5a042ff51753bc43d20d330d469bc39a1a91a3aa02",
        "remember-prior-user-statement": "8c57a3c566208b965711f7431141cca34b5c415cb3676509ca96926b7ecf236d",
        "remember-current-user-statement": "850de19bddcf6a482a2985b8ef95a89b2539adf15f4ff562753b189eba4720c4",
        "remember-conversation-answer": "7dc046943daacb81df5786b9571607528890cbdfd2582bce0082ad795a2dcac3",
        "remember-daily-report": "e21a274b2f8f321305af4996ebb97c27fdcbbb2b5b983a39d46b6fb61b412d7a",
        "remember-possibilities-report": "dffcf0a8e0f4c025cb99e3d201934226b1d1cdcf89139287cb8d36c18ac6b8ee",
        "remember-health-summary": "b3d6dccc52858eedeb13a8be03ef30f0648f7e2f7403b17faced0b0f4c762e7c",
        "remember-visit-questions": "1ae6c7a2850b5b2a1ddf722fbddf61239e63266b770399282b894cef60e83219",
    ]

    static func lists(_ name: String) -> Bool {
        definitions[name] != nil
    }

    static func tools(_ roles: ProtectedPlanPageOwner.Binding.Roles) -> [ChatGPTResponsesToolDefinition]? {
        guard let bytes = roles.tools else {
            return roles.policy.map(digest) == (roles.isClosing ? closingPolicyDigest : nil) ? [] : nil
        }
        guard let policy = roles.policy, digest(policy) == policyDigest,
              let raw = try? JSONDecoder().decode([String].self, from: bytes), !raw.isEmpty
        else { return nil }
        var tools: [ChatGPTResponsesToolDefinition] = []
        for item in raw {
            let data = Data(item.utf8)
            guard let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let name = object["name"] as? String, definitions[name] == digest(data),
                  !tools.contains(where: { $0.name == name }),
                  let schema = object["inputSchema"] as? [String: Any],
                  let parameters = try? JSONSerialization.data(withJSONObject: schema, options: .sortedKeys)
            else { return nil }
            tools.append(.init(name: name, description: object["description"] as? String, parametersJSON: String(decoding: parameters, as: UTF8.self)))
        }
        return tools.contains { $0.name == "local-saved-recording-transcript" } ? tools : nil
    }

    struct Read: Decodable {
        /// Transcript excerpts, or the closed code of a listed tool that ran nothing.
        struct Output: Decodable {
            let excerpts: [String]?
            let status: String?
            let reason: String?
            let usableTools: [String]?

            func object(for tool: String) -> [String: Any]? {
                var value: [String: Any] = [:]
                value["excerpts"] = excerpts
                value["status"] = status
                value["reason"] = reason
                value["usableTools"] = usableTools
                guard AppleTranscriptPageProjection.admits(tool: tool, result: value) else { return nil }
                return excerpts == nil || value.count == 1 ? value : nil
            }
        }

        let id: String
        let output: Output
    }

    struct Segment: Decodable {
        struct AudioRange: Decodable {
            let startMs: Int
            let endMs: Int

            var jsonFields: String {
                "\"startMs\":\(startMs),\"endMs\":\(endMs)"
            }
        }

        let id: String
        let transcriptId: String
        let recordingSourceId: String
        let recordingDurationMs: Int
        let revision: Int
        let text: String
        let effectiveAt: String
        let audioRange: AudioRange

        var transcript: String {
            "{\"id\":\(quote(id)),\"transcriptId\":\(quote(transcriptId)),\"revision\":\(revision),\"text\":\(quote(text)),\"effectiveAt\":\(quote(effectiveAt)),\"audioRange\":{\(audioRange.jsonFields)}}"
        }

        func citation(source: String) -> String {
            "{\"sourceKind\":\"personal_record\",\"sourceId\":\(quote(source)),\"sourceRevision\":\(quote(id)),\"evidenceId\":\(quote(id)),\"evidenceRevision\":\"\(revision)\",\"locator\":{\"kind\":\"audio_time_range\",\(audioRange.jsonFields)},\"effectiveTime\":\(quote(effectiveAt)),\"reviewState\":\"unreviewed\"}"
        }

        func isValid(source: Data, revision expected: ProtectedPlanPageOwner.Binding.Revision) -> Bool {
            Data(recordingSourceId.utf8) == source && Data(id.utf8) == expected.id &&
                revision > 0 && UInt64(revision) == expected.revision &&
                id.utf8.elementsEqual("\(transcriptId):r\(revision)".utf8) &&
                !text.isEmpty && audioRange.startMs >= 0 &&
                audioRange.endMs > audioRange.startMs &&
                audioRange.endMs <= recordingDurationMs &&
                recordingDurationMs <= 9_007_199_254_740_991
        }
    }

    static func matches(_ claim: SelectedEncounterPageClaim, source: String, raws: [String]) -> Bool {
        let legacy = claim.roles.tools == nil && !claim.roles.isClosing
        guard tools(claim.roles) != nil, raws.count == claim.revisions.count,
              let instruction = String(data: claim.roles.instruction, encoding: .utf8),
              let marker = instruction.range(of: planningPrefix),
              digest(Data(instruction[..<marker.lowerBound].utf8)) == (legacy ? legacyInstructionDigest : instructionDigest),
              digest(claim.roles.schema) == (legacy ? legacySchemaDigest : schemaDigest)
        else { return false }

        let decoder = JSONDecoder()
        guard let segments = try? raws.map({ try decoder.decode(Segment.self, from: Data($0.utf8)) }),
              zip(segments, claim.revisions).allSatisfy({ $0.0.isValid(source: claim.source, revision: $0.1) })
        else { return false }
        if let bytes = claim.roles.continuation {
            guard let read = try? decoder.decode(Read.self, from: bytes),
                  (read.output.excerpts ?? []).allSatisfy({ excerpt in
                      !excerpt.isEmpty && segments.contains { $0.text.utf8.firstRange(of: excerpt.utf8) != nil }
                  })
            else { return false }
        }
        // Only the transcript read can bring evidence; the other tools answer a code.
        let candidates = legacy ? "" : "{\"id\":\"local-saved-recording-transcript\",\"sourceKind\":\"personal_record\",\"execution\":\"local_read_only\"}"
        let scope = "{\"canRequestEvidence\":\(!legacy),\"allowedScope\":{\"sourceKinds\":[\"personal_record\"],\"sourceIds\":[\(quote(source))]},\"candidateTools\":[\(candidates)],\"remainingModelCalls\":null,\"remainingToolCalls\":null,\"remainingResearchCycles\":null}"
        let transcript = "{\"request\":\"Extract reviewable medication and follow-up plan candidates.\",\"segments\":[\(segments.map(\.transcript).joined(separator: ","))]}"
        let citations = "Allowed citation references (return citations as their evidenceId strings; do not invent IDs):\n" +
            "[\(segments.map { $0.citation(source: source) }.joined(separator: ","))]"
        return instruction[marker.upperBound...].utf8.elementsEqual(scope.utf8) &&
            claim.roles.transcript == Data(transcript.utf8) && claim.roles.citations == Data(citations.utf8)
    }

    private static func digest(_ bytes: Data) -> String {
        SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined()
    }
}

/// JSON.stringify's string encoding, with field order supplied by the closed
/// template. Semantic JSON equality would admit duplicate keys or added bytes.
private func quote(_ raw: String) -> String {
    var encoded = "\""
    for scalar in raw.unicodeScalars {
        switch scalar.value {
        case 0x22: encoded += "\\\""
        case 0x5C: encoded += "\\\\"
        case 8: encoded += "\\b"
        case 9: encoded += "\\t"
        case 10: encoded += "\\n"
        case 12: encoded += "\\f"
        case 13: encoded += "\\r"
        case 0 ... 31: encoded += String(format: "\\u%04x", scalar.value)
        default: encoded.unicodeScalars.append(scalar)
        }
    }
    return encoded + "\""
}
