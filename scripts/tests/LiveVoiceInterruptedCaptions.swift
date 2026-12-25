import UIKit

/// The transcript on the screen of a call that leaves the app, against the text that is stored for it.
extension HostVoiceCall {
    /// The service sends the words of one speaker. The same mark stands for one event sent again.
    func caption(_ text: String, _ mark: String, user: Bool = false) {
        wire.deliver(["type": "session.\(user ? "input" : "output")_transcript.delta", "event_id": "caption-\(mark)", "delta": text])
    }

    private var captionEvents: [[String: Any]] {
        bodies.filter { $0.name == "VoiceRealtimeTranscript" }.map(\.body)
    }

    /// Every line sent to the screen, in order. A line sent late is marked with a star.
    var sentCaptions: [String] {
        captionEvents.map { ($0["whileAway"] as? Bool == true ? "*" : "") + ($0["text"] as? String ?? "") }
    }

    /// The screen keeps the newest text of each line.
    var shownCaptions: [String] {
        var ids: [String] = [], lines: [String: String] = [:]
        for caption in captionEvents {
            guard let id = caption["itemId"] as? String, let text = caption["text"] as? String else { continue }
            if lines.updateValue("\(caption["role"] ?? ""): \(text)", forKey: id) == nil {
                ids.append(id)
            }
        }
        return ids.compactMap { lines[$0] }
    }

    var storedCaptions: [String] {
        Self.lines(call.observedCaptions.observed("call"))
    }

    static func lines(_ record: [String: Any]?) -> [String] {
        (record?["lines"] as? [[String: Any]] ?? []).map { "\($0["role"] ?? ""): \($0["text"] ?? "")" }
    }

    func comeBack() {
        app.state = .active
        LiveVoiceInterruptedWhileInactive.post(UIApplication.didBecomeActiveNotification)
    }
}

extension LiveVoiceInterruptedWhileInactive {
    static var captionChecks: [(String, @MainActor () -> Void)] {
        [
            ("words spoken while away are on the screen after the return", captionsAfterReturn),
            ("a line that is not finished goes on where it was left", captionsInOneLine),
            ("a call that ends while away hands its words over first", captionsOfEndedCall),
            ("a call that stays in front sends its words as before", captionsInFront),
            ("late words of the person show during a mute", lateWordsOfThePerson),
            ("words past the stored text do not wait for the return", captionsPastTheBound),
            ("the screen equals the stored text in any order of events", captionsInAnyOrder),
        ]
    }

    private enum Mute: CaseIterable { case none, inApp, onSystemScreen, whileAway }

    private static func go(_ voice: HostVoiceCall, _ state: UIState) {
        if state == .background {
            leave(voice)
        } else {
            voice.app.state = state
        }
    }

    private static func captionsAfterReturn() {
        for away in [UIState.inactive, .background] {
            for mute in Mute.allCases {
                let voice = asked(0)
                voice.caption("약을 먹어도 될까요?", "0", user: true)
                voice.caption("먼저 ", "1")
                if mute == .inApp {
                    voice.mute()
                } else if mute == .onSystemScreen {
                    voice.app.pressSystemMute()
                }
                go(voice, away)
                if mute == .whileAway {
                    voice.app.pressSystemMute()
                }
                HostVoiceWire.drain()
                let before = voice.sentCaptions
                voice.caption("드시지 ", "2")
                voice.caption("마세요. ", "3")
                // A notice from before the app was left again changes nothing.
                post(UIApplication.didBecomeActiveNotification)
                expect(voice.sentCaptions == before, "nothing is shown while away, not \(voice.sentCaptions)", voice)
                voice.comeBack()
                expect(voice.sentCaptions == before + ["*먼저 드시지 마세요. "], "the return completes the line once, not \(voice.sentCaptions)", voice)
                voice.comeBack()
                voice.caption("마세요. ", "3")
                expect(voice.sentCaptions.count == before.count + 1, "and never again", voice)
                expect(voice.call.paused == (mute != .none), "the mute stays as it was", voice)
                voice.caption("확인하세요.", "4")
                expect(voice.shownCaptions == ["user: 약을 먹어도 될까요?", "assistant: 먼저 드시지 마세요. 확인하세요."],
                       "all three parts are in order, not \(voice.shownCaptions)", voice)
                expect(voice.shownCaptions == voice.storedCaptions, "the screen equals the stored text", voice)
                voice.stop()
            }
        }
    }

    /// Both speakers, and words that arrive in front before the notice of the return.
    private static func captionsInOneLine() {
        let voice = asked(0)
        voice.caption("앞. ", "1")
        go(voice, .background)
        for turn in 0 ..< 30 {
            voice.caption("질문 \(turn)", "u\(turn)", user: true)
            voice.caption("답 \(turn)", "a\(turn)")
        }
        voice.app.state = .active
        voice.caption(" 뒤", "2")
        let marked = voice.sentCaptions.filter { $0.hasPrefix("*") }.count
        expect(marked == 60 && voice.sentCaptions.last == "답 29 뒤", "the late lines go first, not \(voice.sentCaptions.suffix(3))", voice)
        expect(voice.shownCaptions.count == 61 && voice.shownCaptions == voice.storedCaptions, "every turn is there", voice)
        let sent = voice.sentCaptions.count
        post(UIApplication.didBecomeActiveNotification)
        expect(voice.sentCaptions.count == sent, "the notice then adds nothing", voice)
        voice.stop()
    }

    private static func captionsOfEndedCall() {
        for muted in [false, true] {
            let voice = asked(0)
            voice.caption("먼저 ", "1")
            if muted {
                voice.mute()
            }
            go(voice, .background)
            voice.caption("드시지 마세요.", "2")
            voice.wire.deliver(["type": "session.closed", "event_id": "closed"])
            let order = voice.emitted.filter { ["VoiceRealtimeTranscript", "VoiceRealtimeInterrupted"].contains($0) }
            expect(order == ["VoiceRealtimeTranscript", "VoiceRealtimeTranscript", "VoiceRealtimeInterrupted"], "the words go before the end, not \(order)", voice)
            expect(voice.shownCaptions == HostVoiceCall.lines(voice.call.observedCaptions.take("call")), "the screen equals the stored text", voice)
            let sent = voice.sentCaptions.count
            voice.comeBack()
            expect(voice.sentCaptions.count == sent, "the return adds nothing to an ended call", voice)
        }
    }

    private static func captionsInFront() {
        let voice = asked(0)
        voice.caption("먼저 ", "1")
        voice.caption("드시지 ", "2")
        voice.comeBack()
        voice.caption("마세요.", "3")
        expect(voice.sentCaptions == ["먼저 ", "먼저 드시지 ", "먼저 드시지 마세요."], "each part shows at once and unmarked, not \(voice.sentCaptions)", voice)
        voice.stop()
    }

    private static func lateWordsOfThePerson() {
        let voice = asked(0)
        voice.mute()
        voice.caption("저장해 주세요", "1", user: true)
        expect(voice.shownCaptions == ["user: 저장해 주세요"] && voice.shownCaptions == voice.storedCaptions,
               "words from before the mute show when their text comes, not \(voice.shownCaptions)", voice)
        voice.stop()
    }

    private static func captionsPastTheBound() {
        let captions = LiveCallCaptions()
        let owner = LiveObservedCaptionBuffer.Owner(call: "call", session: "session", epoch: UUID())
        let bound = LiveObservedCaptionBuffer.Limits().units
        for part in 0 ..< bound / 2000 + 20 {
            let event = ["type": "session.output_transcript.delta", "event_id": "\(part)", "delta": String(repeating: "가", count: 2000)]
            captions.append(event, owner: owner)
            if let line = captions.displayEvent(event, owner: owner) {
                captions.holdUntilReturn(line)
            }
        }
        let units = captions.takeHeld().reduce(0) { $0 + (($1["text"] as? String)?.utf16.count ?? 0) }
        expect(units == bound, "exactly the stored text waits, not \(units)", asked(0))
    }

    /// Leaving, returning, muting and late words in fixed pseudo-random orders.
    private static func captionsInAnyOrder() {
        var awayWords = 0, mutedAwayWords = 0
        for seed in 1 ... 60 as ClosedRange<UInt64> {
            var state = seed &* 0x9E37_79B9_7F4A_7C15
            func pick(_ count: Int) -> Int {
                state = state &* 6_364_136_223_846_793_005 &+ 1_442_695_040_888_963_407
                return Int((state >> 33) % UInt64(count))
            }
            let voice = asked(0)
            var steps: [Int] = []
            for step in 0 ..< 30 {
                let choice = pick(10), before = voice.shownCaptions
                steps.append(choice)
                switch choice {
                case 0 ... 3:
                    if voice.app.state != .active {
                        awayWords += 1
                        mutedAwayWords += voice.call.paused ? 1 : 0
                    }
                    voice.caption(["먼저 ", "드시", "지 마", "세요. "][choice], "\(step)", user: pick(4) == 0)
                case 4: voice.caption("두 번", "\(max(0, step - 1))")
                case 5: voice.mute()
                case 6: voice.app.pressSystemMute(pick(2) == 0); HostVoiceWire.drain(); voice.confirmRelease()
                case 7: go(voice, .inactive)
                case 8: go(voice, .background)
                default: voice.comeBack()
                }
                let kept = zip(before, voice.shownCaptions).allSatisfy { $1.hasPrefix($0) } && voice.shownCaptions.count >= before.count
                expect(kept, "what was shown stays, order \(seed) \(steps)", voice)
            }
            voice.comeBack()
            expect(voice.call.id == "call" && voice.shownCaptions == voice.storedCaptions, "order \(seed) \(steps): \(voice.shownCaptions) is not \(voice.storedCaptions)", voice)
            voice.stop()
        }
        expect(awayWords > 100 && mutedAwayWords > 30, "the orders reach words while away, \(awayWords) and muted \(mutedAwayWords)", asked(0))
    }
}
