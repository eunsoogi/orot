import Foundation

/// What a mute closes and what it leaves open: only the person's microphone is silent. Every frame
/// carries a mark, so a test can tell which one reached the wire.
extension LiveVoiceInterruptedWhileInactive {
    static var mutedInputChecks: [(String, @MainActor () -> Void)] {
        [
            ("no microphone frame leaves during a mute", noFrameLeaves),
            ("a frame that waits when the mute starts never leaves", waitingFrame),
            ("the microphone stays shut until the service confirms the release", unconfirmedRelease),
            ("the system call and its audio stay open during a mute", openCall),
            ("the answer goes on and a new one is played during a mute", audibleAnswer),
            ("words spoken during a mute are on the screen in their order", shownAnswer),
            ("the system call screen shows what the app does", systemScreen),
        ]
    }

    static func settle(_ voice: HostVoiceCall, _ mark: UInt8, onAudioThread: Bool = false) {
        voice.audio.capture(mark, onAudioThread: onAudioThread)
        HostVoiceWire.drain()
    }

    private static func noFrameLeaves() {
        for away in [false, true] {
            let voice = HostVoiceCall()
            settle(voice, 1)
            voice.mute()
            if away {
                leave(voice)
            }
            for mark in 2 ... 9 as ClosedRange<UInt8> {
                settle(voice, mark, onAudioThread: mark.isMultiple(of: 2))
            }
            expect(voice.sentAudio == [1], "only the frame before the mute was sent, not \(voice.sentAudio)", voice)
            expect(voice.audio.inputMutes == [true], "the audio itself is muted once", voice)
            voice.app.state = .active
            // Captured during the mute and still on its way when the release is confirmed.
            voice.audio.capture(10, onAudioThread: true)
            voice.unmute()
            settle(voice, 11)
            expect(voice.sentAudio == [1, 11], "speech goes out again and nothing from the mute, not \(voice.sentAudio)", voice)
            expect(voice.audio.inputMutes == [true, false], "the audio is released once", voice)
            voice.stop()
        }
    }

    private static func waitingFrame() {
        let voice = HostVoiceCall()
        // One write is on the wire and cannot be taken back. The others wait at each later step.
        voice.wire.holdsWrites = true
        settle(voice, 1)
        settle(voice, 2)
        voice.audio.capture(3, onAudioThread: true)
        voice.mute()
        release(voice)
        expect(voice.sentAudio == [1], "waiting frames are dropped, not \(voice.sentAudio)", voice)
        voice.unmute()
        expect(voice.sentAudio == [1], "the release does not send them either, not \(voice.sentAudio)", voice)
        settle(voice, 4)
        expect(voice.sentAudio == [1, 4], "new speech is sent", voice)
        voice.stop()
    }

    private static func unconfirmedRelease() {
        let voice = HostVoiceCall()
        voice.mute()
        voice.call.resume("call") { _ in }
        HostVoiceWire.drain()
        settle(voice, 1)
        voice.wire.deliver(["type": "session.input_audio.unmuted", "event_id": "stale", "client_event_id": "another"])
        settle(voice, 2)
        expect(voice.sentAudio.isEmpty && voice.audio.inputMutes == [true], "nothing leaves before the exact receipt", voice)
        voice.app.state = .background
        voice.unmute()
        settle(voice, 3)
        expect(voice.sentAudio.isEmpty && voice.call.paused, "a receipt that arrives while away opens nothing", voice)
        voice.stop()
    }

    private static func openCall() {
        let voice = HostVoiceCall()
        func refusal() -> String {
            do {
                try voice.audio.ownership.release(voice.audio.ownership.reserve())
                return "free"
            } catch { return "\(error)" }
        }
        // Recording and recording playback reserve this same audio and show one text for a refusal.
        let refused = refusal()
        let owner = voice.app.owner
        for _ in 1 ... 3 {
            voice.mute()
            expect(refused == "busy" && refusal() == refused, "recording is refused as during a call that is not muted", voice)
            expect(owner != nil && voice.app.owner == owner && voice.audio.isRunning, "the same system call and audio stay", voice)
            voice.unmute()
        }
        expect(voice.audio.starts == 1 && voice.emitted.filter { $0 == "VoiceRealtimeSystemCall" }.count == 1, "nothing was opened again", voice)
        voice.stop()
        expect(voice.app.owner == nil && !voice.audio.isRunning && refusal() == "free", "the end of the call gives everything back", voice)
        expect(voice.emitted.last == "VoiceRealtimeSystemCall", "and says that the system call is off", voice)
    }

    private static func audibleAnswer() {
        let voice = HostVoiceCall()
        let cancels = voice.audio.cancels
        voice.answerAloud(1)
        voice.mute()
        expect(voice.audio.cancels == cancels, "the answer under way is not cut", voice)
        voice.answerAloud(2)
        leave(voice)
        voice.answerAloud(3)
        voice.app.state = .active
        voice.unmute()
        voice.answerAloud(4)
        // Exactly the service's own speech: no silence is added to keep the app running.
        expect(voice.audio.played.map(\.first) == [1, 2, 3, 4], "every answer is played once and nothing else", voice)
        voice.stop()
    }

    private static func shownAnswer() {
        for ownScreen in [true, false] {
            let voice = HostVoiceCall()
            var parts = 0
            func say(_ text: String, _ speaker: String = "output") {
                parts += 1
                voice.wire.deliver(["type": "session.\(speaker)_transcript.delta", "event_id": "caption-\(parts)", "delta": text])
            }
            /// The screen keeps the newest text of each line.
            func shown() -> [String] {
                var ids: [String] = [], lines: [String: String] = [:]
                for (name, caption) in voice.bodies where name == "VoiceRealtimeTranscript" {
                    guard let id = caption["itemId"] as? String, let text = caption["text"] as? String else { continue }
                    if lines.updateValue(text, forKey: id) == nil {
                        ids.append(id)
                    }
                }
                return ids.compactMap { lines[$0] }
            }
            say("약을 먹어도 될까요?", "input")
            say("먼저 ")
            if ownScreen {
                voice.mute()
            } else {
                voice.app.pressSystemMute()
                HostVoiceWire.drain()
            }
            expect(voice.call.paused, "the call is muted", voice)
            say("드시지 마세요. ")
            expect(shown().last == "먼저 드시지 마세요. ", "the words show while the call is muted, not \(shown())", voice)
            voice.unmute()
            say("확인하세요.")
            let stored = (voice.call.observedCaptions.observed("call")?["lines"] as? [[String: Any]])?.compactMap { $0["text"] as? String }
            expect(shown() == ["약을 먹어도 될까요?", "먼저 드시지 마세요. 확인하세요."], "every part shows once and in order, not \(shown())", voice)
            expect(stored == shown(), "the screen equals the stored text", voice)
            voice.stop()
        }
    }

    private static func systemScreen() {
        let voice = HostVoiceCall()
        for _ in 1 ... 2 {
            voice.mute()
            expect(voice.app.screenShowsMuted, "a mute in the app shows on the system screen", voice)
            voice.unmute()
            expect(!voice.app.screenShowsMuted && voice.isConnected, "and so does its release", voice)
        }
        voice.app.pressSystemMute()
        HostVoiceWire.drain()
        expect(voice.app.answers == [true] && voice.call.paused && voice.app.screenShowsMuted, "the app is muted too", voice)
        voice.unmute()
        expect(!voice.app.screenShowsMuted && voice.isConnected, "the app lifts a mute of the system screen", voice)
        voice.stop()

        // A quick change in the app must not come back as a press on the system screen.
        let screen = VoiceSystemCallMute()
        let mute = screen.change(to: true), release = screen.change(to: false)
        var pressed = 0, answers: [Bool] = []
        for (action, muted) in [(mute, true), (release, false)] {
            screen.perform(action ?? UUID(), muted: muted, mute: { pressed += 1 }, answer: { answers.append($0) })
        }
        expect(mute != nil && release != nil && pressed == 0 && answers == [true, true] && !screen.isMuted,
               "the app's own changes are only confirmed", voice)
    }
}
