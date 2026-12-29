import Foundation

@main
enum AppleTranscriptProjectionTest {
    static func main() {
        let raw = Data(#"{"id":"synthetic/r1","transcriptId":"synthetic","recordingSourceId":"recording","revision":1,"text":"한글\npage \"quote\"","effectiveAt":"2026-12-01","audioRange":{"startMs":12,"endMs":23}}"#.utf8)
        let prompt = #"""
        user: {"request":"Extract reviewable medication and follow-up plan candidates.","segments":[{"id":"synthetic/r1","transcriptId":"synthetic","revision":1,"text":"한글\npage \"quote\"","effectiveAt":"2026-12-01","audioRange":{"startMs":12,"endMs":23}}]}
        user: Allowed citation references (return citations as their evidenceId strings; do not invent IDs):
        ["synthetic/r1"]
        """#
        func matches(_ text: String, _ rows: [Data] = [raw], _ source: String = "recording") -> Bool {
            AppleTranscriptPageProjection.matches(prompt: text, rows: rows, source: source)
        }
        func accepts(_ excerpt: String) -> Bool {
            AppleTranscriptPageProjection.matches(prompt: prompt, rows: [raw], source: "recording",
                                                  results: [["result": ["excerpts": [excerpt]]]])
        }
        precondition(accepts("page"))
        precondition(!accepts("foreign"))
        let refused = ["status": "outside_consent"], empty = ["status": "nothing_to_act_on", "reason": "no_answer_to_save_yet"]
        for code in [refused, empty] {
            precondition(AppleTranscriptPageProjection.matches(prompt: prompt, rows: [raw], source: "recording",
                                                               results: [["result": code]]))
            precondition(AppleTranscriptPageProjection.admits(tool: "local-reviewed-memory", result: code))
            precondition(!AppleTranscriptPageProjection.admits(tool: "local-saved-recording-transcript", result: code))
        }
        let transcriptRead = "local-saved-recording-transcript"
        for usable in [[transcriptRead], []] as [[String]] {
            let named: [String: Any] = ["status": "outside_consent", "usableTools": usable]
            precondition(AppleTranscriptPageProjection.admits(tool: "local-reviewed-memory", result: named))
            precondition(!AppleTranscriptPageProjection.admits(tool: transcriptRead, result: named))
            precondition(AppleTranscriptPageProjection.matches(prompt: prompt, rows: [raw], source: "recording",
                                                               results: [["result": named]]))
        }
        let leaks: [[String: Any]] = [
            ["status": "outside_consent", "reason": "page"], ["status": "nothing_to_act_on", "reason": "Foreign text"],
            ["status": "outside_consent", "usableTools": ["Foreign text"]], ["status": "outside_consent", "usableTools": "page"],
            ["status": "outside_consent", "usableTools": [transcriptRead, transcriptRead]], ["usableTools": [transcriptRead]],
        ]
        for leak in leaks {
            precondition(!AppleTranscriptPageProjection.admits(tool: "local-reviewed-memory", result: leak))
            precondition(!AppleTranscriptPageProjection.matches(prompt: prompt, rows: [raw], source: "recording",
                                                                results: [["result": leak]]))
        }
        precondition(AppleTranscriptPageProjection.admits(tool: "local-saved-recording-transcript", result: ["excerpts": ["page"]]))
        precondition(matches(prompt))
        precondition(!matches(prompt, []))
        precondition(!matches(prompt, [raw], "other"))
        precondition(!matches(prompt + "\nuser: another recording"))
        precondition(!matches(prompt.replacingOccurrences(of: "page", with: "edited")))
        precondition(!matches(prompt.replacingOccurrences(of: #"["synthetic/r1"]"#, with: #"["other/r1"]"#)))
        precondition(!matches(prompt.replacingOccurrences(of: #""revision":1"#, with: #""revision":2"#)))
        precondition(!matches(prompt.replacingOccurrences(of: #""id":"synthetic/r1""#,
                                                          with: #""id":"other/r1","id":"synthetic/r1""#)))
        checkTurns()
        print("PASS: canonical Apple prompt projection and same-page read and rejection cases")
    }

    /// The second request for a page has the content of the first one, and nothing else has.
    static func checkTurns() {
        let first: [String: Any] = ["mode": "mixed", "prompt": "page", "instructions": "read", "maxOutputTokens": 100]
        let link: [String: Any] = [
            "nativeToolCalls": [["id": "call", "name": "local-saved-recording-transcript", "arguments": ["query": "dose"]]],
            "nativeToolResults": [["toolCallId": "call", "result": ["excerpts": ["dose"]]]],
        ]
        let none: [String: Any] = ["nativeToolCalls": [], "nativeToolResults": []]
        func turn(_ changes: [String: Any]) -> AppleTranscriptPageTurn? {
            AppleTranscriptPageTurn(first.merging(changes) { $1 })
        }
        let sent = turn([:])!, again = turn(["pageRepeat": none])!
        precondition(sent.use == .first && again.use == .again && again.content == sent.content)
        precondition(again.payload["pageRepeat"] == nil)
        let read = turn(link)!, readAgain = turn(["pageRepeat": link])!
        precondition(read.use == .continuation && readAgain.use == .again && readAgain.content == read.content)
        precondition(read.content != sent.content && read.prompt == "page" && readAgain.results.count == 1)
        // The repeated read keeps its result in the prompt and links to no waiting native call.
        precondition(readAgain.payload["prompt"] as? String == read.payload["prompt"] as? String)
        precondition(readAgain.payload["nativeToolResults"] == nil)
        for change in [["prompt": "other"], ["instructions": "other"], ["maxOutputTokens": 200], ["mode": "structured"]] as [[String: Any]] {
            precondition(turn(change.merging(["pageRepeat": none]) { $1 })!.content != sent.content)
        }
        precondition(turn(link.merging(["pageRepeat": link]) { $1 }) == nil)
        precondition(turn(["pageRepeat": true]) == nil)
        precondition(turn(["profile": "recap-transformation"]) == nil && turn(["mode": "text"]) == nil)
    }
}
