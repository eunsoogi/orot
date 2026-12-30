import Foundation

/// Speech, the next question or mute before a response or its tool result is finished, through
/// the shipping call and socket queue with a synthetic wire. No network, microphone, stored key
/// or record is used. Every order runs with no call, one read, one save and two calls.
@main
@MainActor
struct LiveVoiceInterruptedToolsHostRegression {
    static let found = #"{"tool":"local-personal-records","items":[],"complete":true}"#
    static let unsaved = #"{"tool":"change-memories-and-records","status":"not_saved"}"#

    enum Calls: String, CaseIterable {
        case none = "no call", read = "one read", save = "one save", two = "two calls"
        var names: [String] {
            switch self {
            case .none: []
            case .read: [HostVoiceCall.read]
            case .save: [HostVoiceCall.save]
            case .two: [HostVoiceCall.read, HostVoiceCall.save]
            }
        }
    }

    /// One response of the first question, and what the person does around it.
    @MainActor
    struct Round {
        let voice = HostVoiceCall()
        let calls: Calls

        init(_ calls: Calls) {
            self.calls = calls
            voice.ask("d1", response: "r1")
        }

        func send(_ range: Range<Int>? = nil) {
            for index in range ?? 0 ..< calls.names.count where index < calls.names.count {
                voice.toolCall("d1", "f\(index + 1)", calls.names[index])
            }
        }

        func complete() {
            voice.complete("d1", response: "r1")
        }

        /// Hold the answer on the wire with this many of its writes confirmed.
        func answer(confirmed: Int) {
            send()
            if calls == .two {
                voice.wire.holdsWrites = true
            }
            complete()
            if calls != .two {
                voice.wire.holdsWrites = true
                _ = voice.settle(calls == .save ? unsaved : found)
            }
            voice.wire.confirmWrites(confirmed)
        }

        func release() {
            voice.wire.releaseWrites()
            HostVoiceWire.drain()
        }

        func nextQuestion() {
            voice.ask("d2", response: "q1")
        }

        /// The app gives up a cancelled save that it had not stored.
        func abandonSave() {
            if calls == .save {
                voice.report("not_saved", call: "f1")
            }
        }

        /// The interrupting question asks for its own tool and gets the result.
        func finishNextQuestion() -> Bool {
            voice.toolCall("d2", "k1")
            voice.complete("d2", response: "q1")
            return voice.requested.last?["toolCallId"] == "k1" && voice.settle(found)
        }
    }

    struct Order {
        let name: String
        var calls = Calls.allCases
        /// The app was already working, so its cancelled call did reach it.
        var cancelsApp = false
        /// Returns whether the question that interrupts, if there is one, got its tool result.
        let run: @MainActor (Round) -> Bool
    }

    static let answered: [Calls] = [.read, .save, .two]
    static let single: [Calls] = [.read, .save]

    static let orders: [Order] = [
        Order(name: "first call, speech, rest, completed") {
            $0.send(0 ..< 1); $0.voice.speak(); $0.send(1 ..< 2); $0.complete(); return true
        },
        Order(name: "speech, calls, completed") {
            $0.voice.speak(); $0.send(); $0.complete(); return true
        },
        Order(name: "calls, speech, completed") {
            $0.send(); $0.voice.speak(); $0.complete(); return true
        },
        Order(name: "calls, speech and next question, completed") {
            $0.send(); $0.voice.speak(); $0.nextQuestion(); $0.complete(); return $0.finishNextQuestion()
        },
        Order(name: "calls, next question without a transcript, completed") {
            $0.send(); $0.nextQuestion(); $0.complete(); return $0.finishNextQuestion()
        },
        Order(name: "calls, mute, completed while muted") {
            $0.send(); $0.voice.mute(); $0.complete(); $0.voice.unmute(); return true
        },
        Order(name: "mute, calls and completed while muted") {
            $0.voice.mute(); $0.send(); $0.complete(); $0.voice.unmute(); return true
        },
        Order(name: "calls, mute and release, completed") {
            $0.send(); $0.voice.mute(); $0.voice.unmute(); $0.complete(); return true
        },
        Order(name: "speech before the answer is confirmed", calls: answered) {
            $0.answer(confirmed: 0); $0.voice.speak(); $0.release(); return true
        },
        Order(name: "next question before the answer is confirmed", calls: answered) {
            $0.answer(confirmed: 0); $0.voice.speak(); $0.nextQuestion(); $0.release(); return $0.finishNextQuestion()
        },
        Order(name: "next question and its call before the answer is confirmed", calls: answered) {
            $0.answer(confirmed: 0); $0.voice.speak(); $0.nextQuestion()
            $0.voice.toolCall("d2", "k1"); $0.voice.complete("d2", response: "q1")
            $0.release()
            return $0.voice.requested.last?["toolCallId"] == "k1" && $0.voice.settle(found)
        },
        Order(name: "mute before the answer is confirmed", calls: answered) {
            $0.answer(confirmed: 0); $0.voice.mute(); $0.release(); $0.voice.unmute(); return true
        },
        Order(name: "speech before response.create is confirmed", calls: answered) {
            $0.answer(confirmed: $0.calls.names.count); $0.voice.speak(); $0.release(); return true
        },
        Order(name: "next question before response.create is confirmed", calls: answered) {
            $0.answer(confirmed: $0.calls.names.count); $0.voice.speak(); $0.nextQuestion(); $0.release()
            return $0.finishNextQuestion()
        },
        Order(name: "mute before response.create is confirmed", calls: answered) {
            $0.answer(confirmed: $0.calls.names.count); $0.voice.mute(); $0.release(); $0.voice.unmute(); return true
        },
        Order(name: "speech while the app works", calls: single, cancelsApp: true) {
            $0.send(); $0.complete(); $0.voice.speak(); $0.abandonSave(); return true
        },
        Order(name: "mute while the app works", calls: single, cancelsApp: true) {
            $0.send(); $0.complete(); $0.voice.mute(); $0.abandonSave(); $0.voice.unmute(); return true
        },
        Order(name: "next question without a transcript while the app works", calls: single, cancelsApp: true) {
            $0.send(); $0.complete(); $0.nextQuestion(); $0.abandonSave(); return $0.finishNextQuestion()
        },
        Order(name: "question opened while muted continues during the next question", calls: [.none]) {
            $0.complete(); $0.voice.mute(); $0.nextQuestion(); $0.voice.unmute()
            $0.voice.ask("d4", response: "t1"); $0.voice.resume("d2", response: "q2")
            $0.voice.complete("d4", response: "t1")
            return true
        },
        Order(name: "next question after a completed response", calls: [.none]) {
            $0.complete(); $0.voice.speak(); $0.nextQuestion(); return $0.finishNextQuestion()
        },
    ]

    /// Whether the order kept the call, its tools and every safeguard. Prints what happened.
    static func check(_ order: Order, _ calls: Calls) -> Bool {
        print("ORDER \(order.name) | \(calls.rawValue)")
        let round = Round(calls)
        let voice = round.voice
        let interrupted = order.run(round)
        let connected = voice.isConnected
        var next = false
        if connected {
            voice.speak()
            voice.ask("d3", response: "s1")
            voice.toolCall("d3", "n1")
            voice.complete("d3", response: "s1")
            next = voice.requested.last?["toolCallId"] == "n1" && voice.settle(found) && voice.isConnected
        }
        let ran = voice.requested.map { $0["toolCallId"] ?? "" }
        let sent = voice.toolFrames.filter { $0 != "continue" }.map { String($0.prefix { $0 != ":" }) }
        let once = Set(ran).count == ran.count && Set(sent).count == sent.count
        // The service needs an output for each finished call before `response.create`.
        let open = calls.names.indices.map { "f\($0 + 1)" }.filter { !sent.contains($0) }
        // "Not run" is only true of a call that never reached the app or was cancelled there.
        let honest = voice.toolFrames.allSatisfy { frame in
            !frame.contains("not_run") || order.cancelsApp || !ran.contains { frame.hasPrefix($0 + ":") }
        }
        let kept = connected && interrupted && next && once && open.isEmpty && honest
        print("  \(kept ? "KEPT" : "ENDED") connected=\(connected) interrupting=\(interrupted) next=\(next) app=\(ran) sent=\(voice.toolFrames.map(short)) once=\(once) honest=\(honest) unanswered=\(open) endings=\(voice.endings)")
        voice.stop()
        return kept
    }

    private static func short(_ frame: String) -> String {
        frame.replacingOccurrences(of: found, with: "RESULT").replacingOccurrences(of: unsaved, with: "NOT_SAVED")
            .replacingOccurrences(of: #"{"reason":"one_call_at_a_time","status":"not_run"}"#, with: "NOT_RUN")
            .replacingOccurrences(of: #"{"reason":"interrupted","status":"not_run"}"#, with: "INTERRUPTED")
    }

    static func main() {
        setvbuf(stdout, nil, _IOLBF, 0)
        var failed = 0, total = 0
        for order in orders {
            for calls in order.calls {
                total += 1
                failed += check(order, calls) ? 0 : 1
            }
        }
        print("live voice interrupted tools: \(total - failed) of \(total) orders keep the call and its tools")
        failed += LiveVoiceInterruptionSafeguards.failures()
        failed += LiveVoiceInterruptedAnswers.failures()
        failed += LiveVoiceInterruptedSaveReports.failures()
        failed += LiveVoiceInterruptedWhileInactive.failures()
        failed += LiveVoiceInterruptedDeclaredResults.failures()
        exit(failed == 0 ? 0 : 1)
    }
}
