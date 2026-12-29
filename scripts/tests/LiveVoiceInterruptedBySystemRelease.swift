import UIKit

/// The person lifts the mute on the system's call screen, mostly while the app is away. Nothing else
/// may lift it there, and the release starts nothing.
extension LiveVoiceInterruptedWhileInactive {
    static var systemReleaseChecks: [(String, @MainActor () -> Void)] {
        [
            ("a release on the system call screen opens only the microphone", systemRelease),
            ("a release on the system call screen goes on with the tools", releaseWithTools),
            ("a release without the open system call or audio is refused", refusedRelease),
            ("a call that loses its audio during the release stays muted", lostDuringRelease),
            ("a release ends the call without consent", releaseWithoutConsent),
            ("nothing but the system call screen lifts a mute outside the app", onlyThePress),
            ("the last press decides during a release", lastPress),
            ("both releases together lift the mute once", bothReleases),
        ]
    }

    private static func sent(_ type: String, _ voice: HostVoiceCall) -> Int {
        voice.wire.frames.filter { $0["type"] as? String == "session.input_audio." + type }.count
    }

    private static func starts(_ voice: HostVoiceCall) -> [Int] {
        [voice.audio.starts, voice.audio.sessionStarts, voice.app.starts]
    }

    private static func go(_ state: UIState, _ voice: HostVoiceCall) {
        if state == .background {
            leave(voice)
        } else {
            voice.app.state = state
        }
    }

    private static func pressRelease(_ voice: HostVoiceCall) {
        voice.app.pressSystemMute(false)
        HostVoiceWire.drain()
    }

    private static func expectStillMuted(_ voice: HostVoiceCall, _ reason: String) {
        settle(voice, 99)
        expect(voice.call.id == "call" && voice.call.paused && voice.app.screenShowsMuted && voice.sentAudio.isEmpty,
               "both sides stay muted: " + reason, voice)
        expect(!voice.emitted.contains("VoiceRealtimeResumed"), "the app hears of no release: " + reason, voice)
    }

    private static func systemRelease() {
        for state in [UIState.active, .inactive, .background] {
            for mutedOnScreen in [false, true] {
                let voice = HostVoiceCall()
                if mutedOnScreen {
                    voice.app.pressSystemMute()
                    HostVoiceWire.drain()
                } else {
                    voice.mute()
                }
                go(state, voice)
                settle(voice, 1)
                let before = starts(voice)
                pressRelease(voice)
                settle(voice, 2)
                expect(voice.app.screenShowsMuted && voice.app.answers.count == (mutedOnScreen ? 1 : 0),
                       "the press waits for the service", voice)
                expectStillMuted(voice, "not confirmed")
                voice.confirmRelease()
                settle(voice, 3)
                expect(voice.sentAudio == [3], "speech goes out again and nothing from the mute, not \(voice.sentAudio)", voice)
                expect(voice.app.answers.last == true && !voice.app.screenShowsMuted && !voice.call.paused, "both sides show the release", voice)
                expect(sent("mute", voice) == 1 && sent("unmute", voice) == 1, "each command is sent once", voice)
                expect(voice.emitted.filter { $0 == "VoiceRealtimeResumed" }.count == 1, "the app hears of it once", voice)
                expect(starts(voice) == before && before[0] == 1 && before[2] == 1, "nothing is started, not \(starts(voice))", voice)
                voice.app.state = .active
                HostVoiceWire.drain()
                expect(voice.isConnected && voice.endings.isEmpty && !voice.call.paused, "it is still not muted on return", voice)
                voice.stop()
            }
        }
    }

    private static func releaseWithTools() {
        let voice = asked(1)
        voice.complete("d1", response: "r1")
        voice.mute()
        leave(voice)
        voice.ask("d2", response: "r2")
        voice.toolCall("d2", "f2", HostVoiceCall.save)
        voice.complete("d2", response: "r2")
        expect(voice.requested.count == 1 && voice.toolFrames.isEmpty, "nothing runs or leaves during the mute", voice)
        pressRelease(voice)
        expect(voice.toolFrames.isEmpty, "nothing leaves before the service confirms", voice)
        voice.confirmRelease()
        HostVoiceWire.drain()
        for id in ["f1", "f2"] {
            expect(voice.toolFrames.filter { $0 == "\(id): " + interrupted }.count == 1, "\(id) is answered once as not run", voice)
        }
        for (index, tool) in LiveCommonToolCatalog.v4.names.enumerated() {
            voice.ask("n\(index)", response: "nr\(index)")
            voice.toolCall("n\(index)", "g\(index)", tool, arguments: "{}")
            voice.complete("n\(index)", response: "nr\(index)")
            expect(voice.requested.last?["toolCallId"] == "g\(index)", "the next question reaches \(tool)", voice)
            voice.report("not_saved", call: "g\(index)")
        }
        voice.ask("last", response: "last-r")
        voice.toolCall("last", "answer")
        voice.complete("last", response: "last-r")
        expect(voice.settle(found) && voice.toolFrames.contains("answer: " + found), "and gets its answer in the background", voice)
        expect(voice.isConnected && voice.endings.isEmpty, "the call goes on", voice)
        voice.stop()
    }

    private static let losses: [(String, (HostVoiceCall) -> Void)] = [
        ("no system call", { $0.call.systemCallActive = false }),
        ("no audio session", { voice in voice.call.token.map { try? voice.audio.ownership.suspend($0) } }),
        ("audio stopped", { $0.audio.stop() }),
    ]

    private static func refusedRelease() {
        for state in [UIState.active, .inactive, .background] {
            for (reason, lose) in losses {
                let voice = HostVoiceCall()
                voice.mute()
                go(state, voice)
                lose(voice)
                let before = (voice.wire.frames.count, starts(voice))
                pressRelease(voice)
                expect(voice.app.answers == [false], "the release is refused: " + reason, voice)
                expectStillMuted(voice, reason)
                expect(voice.wire.frames.count == before.0 && starts(voice) == before.1, "nothing is sent or started: " + reason, voice)
                voice.stop()
            }
        }
    }

    private static func lostDuringRelease() {
        for (reason, lose) in losses.dropFirst() {
            let voice = HostVoiceCall()
            voice.mute()
            leave(voice)
            let before = starts(voice)
            pressRelease(voice)
            lose(voice)
            voice.confirmRelease()
            HostVoiceWire.drain()
            expect(voice.app.answers == [false] && sent("mute", voice) == 2, "the service is muted again: " + reason, voice)
            expectStillMuted(voice, reason)
            expect(starts(voice) == before, "nothing is started: " + reason, voice)
            voice.stop()
        }
        // iOS takes the audio away: this ends any call, and no press stays open.
        let ended = HostVoiceCall()
        ended.mute()
        leave(ended)
        pressRelease(ended)
        ended.app.end?()
        expect(ended.call.id == nil && ended.app.answers == [false], "the end of the call answers the press", ended)
    }

    private static func releaseWithoutConsent() {
        let voice = HostVoiceCall()
        voice.mute()
        leave(voice)
        voice.app.consented = false
        pressRelease(voice)
        expect(voice.call.id == nil && voice.wire.closed && voice.app.answers == [false], "the call ends", voice)
        expect(sent("unmute", voice) == 0 && voice.sentAudio.isEmpty, "nothing leaves", voice)
    }

    private static func onlyThePress() {
        for state in [UIState.inactive, .background] {
            let voice = HostVoiceCall()
            voice.mute()
            go(state, voice)
            var refused = false
            voice.call.resume("call") { result in
                if case .failure = result {
                    refused = true
                }
            }
            HostVoiceWire.drain()
            // The service, its speech, its tools and a notice of the system.
            voice.wire.deliver(["type": "session.input_audio.unmuted", "event_id": "unasked"])
            voice.wire.deliver(["type": "session.input_audio.unmuted", "event_id": "unasked-2", "client_event_id": "foreign"])
            voice.answerAloud(1)
            voice.ask("d1", response: "r1")
            voice.toolCall("d1", "f1")
            voice.complete("d1", response: "r1")
            post(UIApplication.didBecomeActiveNotification)
            RunLoop.main.run(until: Date().addingTimeInterval(0.05))
            expect(refused && sent("unmute", voice) == 0, "the app itself cannot lift it", voice)
            expectStillMuted(voice, "nobody pressed")
            voice.stop()
        }
    }

    private static func lastPress() {
        for begunInApp in [false, true] {
            let voice = HostVoiceCall()
            voice.mute()
            if begunInApp {
                voice.call.resume("call") { _ in }
                HostVoiceWire.drain()
            } else {
                leave(voice)
                pressRelease(voice)
            }
            voice.app.pressSystemMute()
            HostVoiceWire.drain()
            voice.confirmRelease()
            expect(voice.app.answers == (begunInApp ? [true] : [false, true]), "the release is refused and the mute done", voice)
            expect(voice.emitted.filter { $0 == "VoiceRealtimePaused" }.count == 1, "the app hears of the mute", voice)
            expect(sent("mute", voice) == 2, "the service hears of the mute too", voice)
            expectStillMuted(voice, "the last press was a mute")
            voice.stop()
        }
    }

    private static func bothReleases() {
        for appFirst in [false, true] {
            let voice = HostVoiceCall()
            var done = 0
            let release = {
                voice.call.resume("call") { result in
                    if case .success = result {
                        done += 1
                    }
                }
            }
            voice.mute()
            if appFirst {
                release()
                HostVoiceWire.drain()
                leave(voice)
            }
            pressRelease(voice)
            if !appFirst {
                release()
            }
            voice.confirmRelease()
            settle(voice, 1)
            expect(done == 1 && voice.app.answers == [true] && voice.sentAudio == [1], "both presses are answered", voice)
            expect(!voice.call.paused && !voice.app.screenShowsMuted, "both sides show the release", voice)
            voice.app.state = .active
            release()
            expect(done == 2 && voice.isConnected, "a late press in the app finds it done", voice)
            voice.stop()
        }
    }
}
