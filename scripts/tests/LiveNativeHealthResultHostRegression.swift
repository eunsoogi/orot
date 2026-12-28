import Foundation

/// What native accepts as the result of a health read. The app always sends one: the material, or
/// what is missing from it. Synthetic values only.
@MainActor
extension LiveNativeToolRegistryHostRegression {
    static let sizeGap = "period_detail_exceeds_payload_limit_choose_fewer_topics_or_summary"

    static func health(_ items: [[String: String]] = [], complete: Any? = true, gaps: Any? = [String](),
                       unavailable: Any? = nil, extra: [String: Any] = [:]) -> String
    {
        var body = extra
        body["tool"] = "local-health-context"
        body["items"] = items
        body["complete"] = complete
        body["gaps"] = gaps
        body["unavailable"] = unavailable
        return String(decoding: try! JSONSerialization.data(withJSONObject: body), as: UTF8.self)
    }

    static func checkHealthResults() {
        let item = ["evidenceId": "e1", "evidenceRevision": "v1", "content": "Slept 7h"]
        let topics = (1 ... 6).map { index -> [String: String] in
            var copy = item; copy["evidenceId"] = "e\(index)"; return copy
        }
        /// One result of exactly this many bytes.
        func sized(_ bytes: Int) -> String {
            var filled = item
            filled["content"] = String(repeating: "x", count: bytes - health([item]).utf8.count + 8)
            return health([filled])
        }
        let limit = LiveCommonToolCatalog.resultLimit
        precondition(limit == 32768 && sized(limit).utf8.count == limit, "one common limit")
        let accepted: [(String, String)] = [
            ("whole material", health(Array(topics.prefix(5)))),
            ("no records", health()),
            ("some topics and the size gap", health([item], complete: false, gaps: [sizeGap])),
            ("a heart-rate read with nothing to give", health(complete: false, gaps: ["typed_heart_rate_proof_unavailable"])),
            ("a gap without a name", health([item], complete: false)),
            ("a failed read", health(complete: false, unavailable: true)),
            ("a result of exactly the limit", sized(limit)),
        ]
        let refused: [(String, String)] = [
            ("free text in gaps", health(complete: false, gaps: ["Free text"])),
            ("one word in gaps", health(complete: false, gaps: ["diabetes"])),
            ("a gap in Korean", health(complete: false, gaps: ["\u{C790}\u{C720}_\u{AE00}"])),
            ("a gap with a line break", health(complete: false, gaps: [sizeGap + "\n"])),
            ("a gap that is not text", health(complete: false, gaps: [1])),
            ("missing gaps", health([item], gaps: nil)),
            ("missing completeness", health([item], complete: nil)),
            ("numeric completeness", health([item], complete: 1)),
            ("a complete read with a gap", health([item], gaps: [sizeGap])),
            ("numeric completeness with a gap", health([item], complete: 0, gaps: [sizeGap])),
            ("a failed read with material", health([item], complete: false, unavailable: true)),
            ("a complete failed read", health(unavailable: true)),
            ("six topics", health(topics)),
            ("another field", health([item], extra: ["reason": "synthetic"])),
            ("one byte over the limit", sized(limit + 1)),
        ]
        let ticket = LiveNativeResultDispatchAuthority.ResultKind.canonicalHealth
        for (label, output) in accepted {
            precondition(RealtimeVoiceCanonicalHealthAdmission.validResult(output) && ticket.allows(output), "accepts \(label)")
        }
        for (label, output) in refused {
            precondition(!RealtimeVoiceCanonicalHealthAdmission.validResult(output) && !ticket.allows(output), "refuses \(label)")
        }
        let read = "local-personal-records"
        func other(_ bytes: Int) -> String {
            let empty = #"{"tool":"\#(read)","items":[{"evidenceId":"e","evidenceRevision":"r","content":""}],"complete":true}"#
            return empty.replacingOccurrences(of: #""content":"""#, with: #""content":"\#(String(repeating: "x", count: bytes - empty.utf8.count))""#)
        }
        precondition(LiveCommonToolCatalog.validResult(read, other(limit)), "another read has the same limit")
        precondition(!LiveCommonToolCatalog.validResult(read, other(limit + 1)), "and not one byte more")
        print("health results: whole, partial, empty and failed reads, code names only")
    }
}
