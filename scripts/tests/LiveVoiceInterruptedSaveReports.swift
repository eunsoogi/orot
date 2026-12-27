import Foundation

/// The app may answer an interrupted save as unknown after five seconds without a report. What it
/// can tell is judged when the answer leaves, so an answer that a mute still holds uses the report
/// that arrived since. All cases share one real wait for that limit.
@MainActor
enum LiveVoiceInterruptedSaveReports {
    private struct Case {
        let name: String
        let expected: String
        let voice: HostVoiceCall
        let afterLimit: (HostVoiceCall) -> Void
    }

    private static let reports = [("saved", "saved"), ("not_saved", "not_run"), ("nothing_to_save", "not_run"), ("unknown", "unknown")]

    static func failures() -> Int {
        var cases: [Case] = []
        for (status, expected) in reports {
            cases.append(.init(name: "\(status) while muted", expected: expected, voice: working { $0.mute() }) {
                $0.report(status, call: "f1")
            })
            cases.append(.init(name: "\(status) after a mute took the queued answer back", expected: expected, voice: working(queued)) {
                $0.mute()
                $0.report(status, call: "f1")
                release($0)
            })
            cases.append(.init(name: "\(status) before a mute takes the queued answer back", expected: expected, voice: working(queued)) {
                $0.report(status, call: "f1")
                $0.mute()
                release($0)
            })
        }
        cases.append(.init(name: "only the first report counts", expected: "saved", voice: working { $0.mute() }) {
            $0.report("saved", call: "f1")
            $0.report("not_saved", call: "f1")
        })
        cases.append(.init(name: "no report while muted", expected: "unknown", voice: working { $0.mute() }) { _ in })
        // Accepted limit: without a mute an answer keeps its place and status in the send queue.
        cases.append(.init(name: "a queued answer without a mute", expected: "unknown", voice: working(queued)) {
            $0.report("saved", call: "f1")
            release($0)
        })
        cases.append(.init(name: "an answer that left", expected: "unknown", voice: working { $0.speak() }) {
            $0.report("saved", call: "f1")
            $0.mute()
        })
        RunLoop.main.run(until: Date(timeIntervalSinceNow: 5.5))
        HostVoiceWire.drain()
        let failed = cases.filter { !passes($0) }.count
        print("\(failed == 0 ? "PASSED" : "FAILED") a late save report decides an answer that has not left: \(cases.count - failed) of \(cases.count)")
        return failed
    }

    private static func passes(_ item: Case) -> Bool {
        let voice = item.voice, answer = #"f1: {"reason":"interrupted","status":"\#(item.expected)"}"#
        let early = voice.toolFrames
        item.afterLimit(voice)
        let quiet = !voice.call.paused || voice.toolFrames == early
        if voice.call.paused {
            voice.unmute()
        }
        let answered = voice.toolFrames == [answer]
        // Nothing corrects the answer or adds a second one, and the next question works.
        voice.report("saved", call: "f1")
        voice.report("not_saved", call: "f1")
        voice.ask("d2", response: "q1")
        voice.toolCall("d2", "k1")
        voice.complete("d2", response: "q1")
        let found = LiveVoiceInterruptedToolsHostRegression.found
        let next = voice.settle(found) && voice.isConnected && voice.toolFrames == [answer, "k1: " + found, "continue"]
        if !(quiet && answered && next) {
            print("  \(item.name): expected \(answer); quiet \(quiet) sent \(voice.toolFrames) endings \(voice.endings)")
        }
        voice.stop()
        return quiet && answered && next
    }

    /// The app works on one confirmed save when the interruption arrives.
    private static func working(_ interrupt: (HostVoiceCall) -> Void) -> HostVoiceCall {
        let voice = HostVoiceCall()
        voice.ask("d1", response: "r1")
        voice.toolCall("d1", "f1", HostVoiceCall.save)
        voice.complete("d1", response: "r1")
        interrupt(voice)
        return voice
    }

    /// Speech interrupts the save while earlier audio blocks the wire, so the answer queues at the limit.
    private static func queued(_ voice: HostVoiceCall) {
        voice.speak()
        voice.holdWrites()
    }

    private static func release(_ voice: HostVoiceCall) {
        voice.wire.releaseWrites()
        HostVoiceWire.drain()
    }
}
