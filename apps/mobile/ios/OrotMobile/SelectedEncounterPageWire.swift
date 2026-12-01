import CryptoKit
import Foundation

/// The native route accepts only the exact closed stock task. It rebuilds
/// every variable byte from the selected canonical rows and retains no prompt
/// or citation fields that could carry unrelated text from React.
enum SelectedEncounterPageWire {
    private static let planningPrefix = "\nResearch planning capacity for this response: "
    // Digests cover only the fixed stock scaffold, never a recording.
    private static let instructionDigest = "7161cffc43c7081d3416f3718bed488abb14c67a2c20799350bbf49e1b22f394"
    private static let schemaDigest = "1832875781a771e67ae4f258cdda4622112a9cb6eeedcae004b8fb7b7bebeb3c"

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
        guard raws.count == claim.revisions.count,
              let instruction = String(data: claim.roles.instruction, encoding: .utf8),
              let marker = instruction.range(of: planningPrefix),
              digest(Data(instruction[..<marker.lowerBound].utf8)) == instructionDigest,
              digest(claim.roles.schema) == schemaDigest
        else { return false }

        let decoder = JSONDecoder()
        guard let segments = try? raws.map({ try decoder.decode(Segment.self, from: Data($0.utf8)) }),
              zip(segments, claim.revisions).allSatisfy({ $0.0.isValid(source: claim.source, revision: $0.1) })
        else { return false }
        let scope = "{\"canRequestEvidence\":false,\"allowedScope\":{\"sourceKinds\":[\"personal_record\"],\"sourceIds\":[\(quote(source))]},\"candidateTools\":[],\"remainingModelCalls\":null,\"remainingToolCalls\":null,\"remainingResearchCycles\":null}"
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
