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
        "local-saved-recording-transcript": "fd5b954f5ee6c5b896c7ac57da2e5fe1f7a788045bce91b85981575801242730",
        "local-health-context": "aba3ec8c906b04853e0e48c5fe28a0682a083c7c4f57f742ce7de59c6212eb39",
        "local-personal-records": "d5fc83fb369e10d003c2becdd885c55a0743569f9837c811332eb408948e1cb0",
        "local-reviewed-memory": "03f84c9655571e877c76b1401981ba192a0c7d4efb51bb62b82f110fa797dd41",
        "local-medical-documents": "b33abbeb37badd319c80ba59a663c25a88cf78f1157ed639809d36dc6e51bf31",
        "local-generated-artifacts": "5be663778e56655f0a85fe2e1eda9dca5b8838e6dddc7c8b742a2aff69833bb7",
        "local-conversation-artifacts": "ab94f88235c6db4c1c922ce08245a523392bf19fc63e33178b77198e914f9e87",
        "local-research-artifacts": "9884090d027b28670694d2ff7726295459e0674387cb68ce66d6443f988e54a8",
        "artifact-personal-source": "1e366abf655e2747acf89ac1c2fa07f7e0cb352fac5617b776b6051e1c795e90",
        "artifact-reviewed-memory-source": "eab90194c27e2d52c36ab9a6eff7f94239d9a78bf4421728b6ff4e9e8e2125f3",
        "save-ordinary-conversation-memory": "8690e30552e93ab38a1882de0eec0a481445c3627cf5232078912c9e1569a5dd",
        "save-past-health-history": "e903c549a9475245cb5a6095bec52528dfcae6ce22a9cef65717ad32b8ded785",
        "remember-prior-user-statement": "5abdd6e0ad6b34238171e74ed37beada40cadd0698c1764cacb6f29550ee0266",
        "remember-current-user-statement": "3852480223eab378bad54aa9dd8ae3a61ee8ba547cb510dd716bed83df4cf2af",
        "remember-conversation-answer": "37afdfd106c21094e980ac3c49f8cdb6385a03680dcfc969d7098059b29b4bb3",
        "remember-daily-report": "796d753eeebc9f02aae7661384359f128861759857dc3047ccbe1599228e6538",
        "remember-possibilities-report": "44668790422df0ff65d4a5ee54191a1e0c02051641daa5f61f86ffe8b3cac2d3",
        "remember-health-summary": "0acc0292cb3f7f6298c8bb1b132d1311b551af3f19e60e40a1b18f611d99419a",
        "remember-visit-questions": "e219e85796456398f9c10b4081f81b1b22242167402550d3255c53de62d6a337",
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

            func object(for tool: String) -> [String: Any]? {
                var value: [String: Any] = [:]
                value["excerpts"] = excerpts
                value["status"] = status
                value["reason"] = reason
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
