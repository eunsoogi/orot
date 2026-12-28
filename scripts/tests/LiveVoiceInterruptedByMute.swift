import UIKit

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
        ] + deferredReleaseChecks
    }

    /// Complete an app release only after the exact inactive receipt and actual active notification.
    static func returnToActive(_ voice: HostVoiceCall) {
        voice.app.state = .active
        NotificationCenter.default.post(name: UIApplication.didBecomeActiveNotification, object: nil)
        HostVoiceWire.drain()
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

    enum BackgroundOrder: Equatable {
        case ackBeforeBackground, directBackground, inactiveBeforeBackground
    }

    static func backgroundDuringDeferredRelease(_ order: BackgroundOrder) {
        let voice = HostVoiceCall()
        voice.mute()
        var completions: [Bool] = []
        var pausedBeforeFailure = false
        let pausedEvents = voice.emitted.filter { $0 == "VoiceRealtimePaused" }.count
        voice.call.resume("call") {
            pausedBeforeFailure = voice.emitted.filter { $0 == "VoiceRealtimePaused" }.count == pausedEvents + 1
            completions.append((try? $0.get()) != nil)
        }
        HostVoiceWire.drain()
        let original = voice.call.liveUnmuteID
        if order != .directBackground {
            voice.app.state = .inactive
        }
        if order == .ackBeforeBackground {
            voice.confirmRelease()
        }
        voice.app.state = .background
        NotificationCenter.default.post(name: UIApplication.didEnterBackgroundNotification, object: nil)
        HostVoiceWire.drain()
        if order != .ackBeforeBackground {
            expect(voice.call.timer != nil && completions.isEmpty, "an unanswered command retains its existing deadline", voice)
            voice.confirmRelease()
        }
        expect(voice.call.id == "call" && !voice.wire.closed && voice.call.paused && voice.app.screenShowsMuted,
               "the admitted background call stays connected and muted", voice)
        expect(completions == [false] && pausedBeforeFailure && voice.call.liveUnmuteID == nil && voice.call.timer == nil,
               "native muted state precedes the cancelled app release callback", voice)
        expect(voice.audio.inputMutes.allSatisfy(\.self) && voice.audio.starts == 1 && voice.app.starts == 1,
               "background does not reopen audio, capture or a call", voice)
        expect(voice.wire.frames.filter { $0["type"] as? String == "session.input_audio.mute" }.count == 2,
               "the provider is returned to muted exactly once after its confirmation", voice)
        returnToActive(voice)
        voice.wire.deliver(["type": "session.input_audio.unmuted", "event_id": "old-bg", "client_event_id": original ?? ""])
        expect(voice.call.paused && completions == [false], "active return and the retired receipt cannot release the mute", voice)
        voice.unmute()
        expect(voice.isConnected && voice.audio.starts == 1 && voice.app.starts == 1,
               "a new explicit app release uses the original owned graph", voice)
        voice.stop()
    }

    static func unadmittedBackgroundRelease() {
        for confirmedBeforeBackground in [false, true] {
            let voice = HostVoiceCall()
            voice.mute()
            var completions: [Bool] = []
            voice.call.resume("call") { completions.append((try? $0.get()) != nil) }
            HostVoiceWire.drain()
            if confirmedBeforeBackground {
                voice.app.state = .inactive
                voice.confirmRelease()
            }
            voice.call.managedBackgroundOwner = nil
            leave(voice)
            voice.confirmRelease()
            expect(voice.call.id == nil && voice.wire.closed && completions == [false] && voice.audio.inputMutes == [true],
                   "a true background without admission stops; a receipt cannot revive it", voice)
        }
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
            voice.caption("약을 먹어도 될까요?", "1", user: true)
            voice.caption("먼저 ", "2")
            if ownScreen {
                voice.mute()
            } else {
                voice.app.pressSystemMute()
                HostVoiceWire.drain()
            }
            expect(voice.call.paused, "the call is muted", voice)
            voice.caption("드시지 마세요. ", "3")
            expect(voice.shownCaptions.last == "assistant: 먼저 드시지 마세요. ", "the words show while the call is muted, not \(voice.shownCaptions)", voice)
            voice.unmute()
            voice.caption("확인하세요.", "4")
            expect(voice.shownCaptions == ["user: 약을 먹어도 될까요?", "assistant: 먼저 드시지 마세요. 확인하세요."], "every part shows once and in order, not \(voice.shownCaptions)", voice)
            expect(voice.storedCaptions == voice.shownCaptions, "the screen equals the stored text", voice)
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
