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
        precondition(matches(prompt))
        precondition(!matches(prompt, []))
        precondition(!matches(prompt, [raw], "other"))
        precondition(!matches(prompt + "\nuser: another recording"))
        precondition(!matches(prompt.replacingOccurrences(of: "page", with: "edited")))
        precondition(!matches(prompt.replacingOccurrences(of: #"["synthetic/r1"]"#, with: #"["other/r1"]"#)))
        precondition(!matches(prompt.replacingOccurrences(of: #""revision":1"#, with: #""revision":2"#)))
        precondition(!matches(prompt.replacingOccurrences(of: #""id":"synthetic/r1""#,
                                                          with: #""id":"other/r1","id":"synthetic/r1""#)))
        print("PASS: canonical Apple prompt projection and same-page read and rejection cases")
    }
}
