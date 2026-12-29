import Foundation

/// Every result of a health read reaches the voice service, for every model that can answer a
/// voice call, and the question can go on to another topic. Synthetic wire and values only.
@MainActor
extension LiveVoiceParallelCallsHostRegression {
    private static let start = #"{"tool":"local-health-context","items":["#

    private static func item(_ id: String, _ content: String) -> String {
        #"{"evidenceId":"\#(id)","evidenceRevision":"r","content":"\#(content)"}"#
    }

    /// As many bytes as the limit allows. Quotation marks take the most room on the wire.
    private static var largest: String {
        let end = #""}],"complete":true,"gaps":[]}"#
        let head = start + #"{"evidenceId":"e1","evidenceRevision":"r","content":""#
        let room = LiveCommonToolCatalog.resultLimit - (head + end).utf8.count
        return head + String(repeating: #"\""#, count: room / 2) + String(repeating: "x", count: room % 2) + end
    }

    static func checkHealthResults() {
        let gap = #"],"complete":false,"gaps":["#
        let results: [(String, String)] = [
            ("some topics", start + item("e1", "a") + "," + item("e2", "b") + gap +
                #""period_detail_exceeds_payload_limit_choose_fewer_topics_or_summary"]}"#),
            ("one shortened topic", start + item("e1", "a") + gap + #""topic_exceeds_payload_limit_left_out_lists_the_rest"]}"#),
            ("no records", start + #"],"complete":true,"gaps":[]}"#),
            ("a failed read", start + gap + #"],"unavailable":true}"#),
            ("nothing for a heart-rate category", start + gap + #""typed_heart_rate_proof_unavailable"]}"#),
            ("the largest result", largest),
        ]
        expect(largest.utf8.count == LiveCommonToolCatalog.resultLimit, "the largest result has the size of the limit")
        let next = start + item("e9", "c") + #"],"complete":true,"gaps":[]}"#
        for model in ["gpt-6-luna", "gpt-6-sol"] {
            for (name, output) in results {
                let voice = HostVoiceCall(model: model)
                voice.ask("d1", response: "r1")
                voice.toolCall("d1", "f1", health, arguments: "{}")
                voice.complete("d1", response: "r1")
                expect(voice.settle(output), "\(name): the result is sent")
                expect(voice.toolFrames == ["f1: " + output, "continue"], "\(name): its exact bytes and one continuation")
                voice.resume("d1", response: "r2")
                voice.toolCall("d1", "f2", health, arguments: #"{"topics":["sleep"]}"#, echo: true)
                voice.complete("d1", response: "r2", echo: true)
                expect(voice.requested.last?["toolCallId"] == "f2" && voice.settle(next), "\(name): another topic in the same question")
                expect(voice.toolFrames.suffix(2) == ["f2: " + next, "continue"], "\(name): is delivered")
                expect(voice.isConnected && voice.endings.isEmpty, "\(name): the call stays connected")
                voice.stop()
            }
        }
        // Another read whose first item was too large.
        let voice = HostVoiceCall()
        voice.ask("d1", response: "r1")
        voice.toolCall("d1", "f1")
        voice.complete("d1", response: "r1")
        let empty = #"{"tool":"local-personal-records","items":[],"complete":false}"#
        expect(voice.settle(empty) && voice.toolFrames == ["f1: " + empty, "continue"], "an empty partial read is sent")
        voice.stop()
        print("health results: every one is delivered, and the question goes on")
    }
}
