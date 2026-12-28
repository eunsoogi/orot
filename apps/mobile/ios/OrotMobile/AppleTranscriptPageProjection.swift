import CryptoKit
import Foundation

/// Exact closed projection of one canonical Apple transcript page. The stock
/// structured route adds only the request and guided citation-ID wrappers.
/// Model instructions and the schema retain their existing codec handling.
/// This comparison makes no claim about the byte identity of those fields.
enum AppleTranscriptPageProjection {
    private struct Segment: Decodable {
        struct AudioRange: Decodable {
            let startMs: Int
            let endMs: Int
        }

        let id: String
        let transcriptId: String
        let recordingSourceId: String
        let revision: Int
        let text: String
        let effectiveAt: String
        let audioRange: AudioRange

        var wire: String {
            "{\"id\":\(quote(id)),\"transcriptId\":\(quote(transcriptId)),\"revision\":\(revision),\"text\":\(quote(text)),\"effectiveAt\":\(quote(effectiveAt)),\"audioRange\":{\"startMs\":\(audioRange.startMs),\"endMs\":\(audioRange.endMs)}}"
        }
    }

    static func matches(prompt: String, rows: [Data], source: String, results: [[String: Any]] = []) -> Bool {
        guard (1 ... 8).contains(rows.count) else { return false }
        let decoder = JSONDecoder()
        guard let segments = try? rows.map({ try decoder.decode(Segment.self, from: $0) }),
              segments.allSatisfy({ $0.recordingSourceId.utf8.elementsEqual(source.utf8) })
        else { return false }
        for result in results where !isDeclaredResult(result["result"]) {
            guard let batch = result["result"] as? [String: [String]], batch.count == 1,
                  let excerpts = batch["excerpts"], !excerpts.isEmpty,
                  excerpts.allSatisfy({ excerpt in
                      !excerpt.isEmpty && segments.contains { $0.text.utf8.firstRange(of: excerpt.utf8) != nil }
                  })
            else { return false }
        }
        let head = "user: {\"request\":\"Extract reviewable medication and follow-up plan candidates.\",\"segments\":["
        let citations = "user: Allowed citation references (return citations as their evidenceId strings; do not invent IDs):\n"
        let transcript = segments.map(\.wire).joined(separator: ",")
        let ids = segments.map { quote($0.id) }.joined(separator: ",")
        let expected = head + transcript + "]}\n" + citations + "[" + ids + "]"
        return prompt.utf8.elementsEqual(expected.utf8)
    }

    private static let transcriptRead = "local-saved-recording-transcript"

    /// A listed tool that ran nothing answers one closed code, never record content. The first
    /// one of a page also names the tools that can act, which is the transcript read or none.
    static func isDeclaredResult(_ value: Any?) -> Bool {
        guard var fields = value as? [String: Any] else { return false }
        if let usable = fields.removeValue(forKey: "usableTools") {
            guard let names = usable as? [String], names.isEmpty || names == [transcriptRead] else { return false }
        }
        guard let result = fields as? [String: String] else { return false }
        if result == ["status": "outside_consent"] {
            return true
        }
        guard result.count == 2, result["status"] == "nothing_to_act_on", let reason = result["reason"] else { return false }
        return (1 ... 64).contains(reason.utf8.count) && reason.utf8.allSatisfy { (97 ... 122).contains($0) || $0 == 95 }
    }

    /// Only the transcript read returns excerpts; every other listed tool answers its code.
    static func admits(tool: String, result: Any?) -> Bool {
        (tool == transcriptRead) != isDeclaredResult(result)
    }

    /// JSON.stringify supplies both field order and string escaping to the
    /// stock prompt. Comparing UTF-8 avoids Unicode normalization equality.
    private static func quote(_ value: String) -> String {
        var encoded = "\""
        for scalar in value.unicodeScalars {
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
}

/// One request for a transcript page. A request that is sent again after a cut reply says so
/// and names the tool result it holds, because no native call waits for that result any more.
struct AppleTranscriptPageTurn {
    /// The values match PageUse in AppleTranscriptRevisionRead.h.
    enum Use: Int { case first, continuation, again, check }

    let use: Use
    /// The page alone, which the projection compares with the stored transcript.
    let prompt: String
    let results: [[String: Any]]
    /// What the model session receives.
    let payload: [String: Any]
    /// The digest of everything the model receives. Two requests are equal only when it is.
    let content: String

    init?(_ request: [String: Any]) {
        guard ["modelRoute", "profile", "dailyOwner", "dailyProtection"].allSatisfy({ request[$0] == nil }),
              let mode = request["mode"] as? String, ["structured", "mixed"].contains(mode),
              let prompt = request["prompt"] as? String
        else { return nil }
        let waiting = Self.link(request)
        let again = request["pageRepeat"] != nil
        guard let link = again ? (request["pageRepeat"] as? [String: Any]).flatMap(Self.link) : waiting,
              !again || waiting?.calls.isEmpty == true,
              link.calls.isEmpty || (mode == "mixed" && AppleTranscriptPageProjection.admits(
                  tool: link.calls[0]["name"] as? String ?? "", result: link.results.first?["result"],
              ))
        else { return nil }
        var payload = request
        payload["pageRepeat"] = nil
        if let output = link.results.first?["result"] {
            guard let bytes = try? JSONSerialization.data(withJSONObject: output, options: [.sortedKeys]) else { return nil }
            payload["prompt"] = prompt + "\nTool result: " + String(decoding: bytes, as: UTF8.self)
        }
        let sent = payload.filter { !["nativeToolCalls", "nativeToolResults"].contains($0.key) }
        guard JSONSerialization.isValidJSONObject(sent),
              let bytes = try? JSONSerialization.data(withJSONObject: sent, options: [.sortedKeys])
        else { return nil }
        use = again ? .again : link.calls.isEmpty ? .first : .continuation
        (self.prompt, results, self.payload) = (prompt, link.results, payload)
        content = SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined()
    }

    private static func link(_ fields: [String: Any]) -> (calls: [[String: Any]], results: [[String: Any]])? {
        let calls = fields["nativeToolCalls"] as? [[String: Any]] ?? []
        let results = fields["nativeToolResults"] as? [[String: Any]] ?? []
        return calls.count <= 1 && calls.count == results.count ? (calls, results) : nil
    }
}
