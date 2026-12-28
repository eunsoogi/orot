import UIKit

extension LiveVoiceInterruptedWhileInactive {
    static var systemEndChecks: [(String, @MainActor () -> Void)] {
        [
            ("an owned system End preserves Live words and has its own reason", systemEnd),
            ("a prior Live fault cannot become a successful End", faultBeforeSystemEnd),
        ]
    }

    private static func interruptionBodies(_ voice: HostVoiceCall) -> [[String: Any]] {
        voice.bodies.filter { $0.name == "VoiceRealtimeInterrupted" }.map(\.body)
    }

    private static func systemEnd() {
        for phase in [UIState.active, .inactive, .background] {
            for muted in [false, true] {
                let voice = asked(0)
                voice.caption("Synthetic question", "end-user", user: true)
                voice.caption("Synthetic answer", "end-assistant")
                if muted {
                    voice.mute()
                }
                if phase == .background {
                    leave(voice)
                } else {
                    voice.app.state = phase
                }
                let before = voice.shownCaptions
                expect(!before.isEmpty && voice.call.id == "call", "current call retains its words before End", voice)
                let retired = voice.app.acceptedEnd
                let starts = voice.audio.starts
                voice.app.pressSystemEnd()
                HostVoiceWire.drain()
                let events = interruptionBodies(voice)
                expect(events.count == 1 && events.first?["callId"] as? String == "call", "one event belongs to the exact native owner", voice)
                expect(events.first?["reason"] as? String == "system_end_action", "accepted system End has an explicit reason; phase=\(phase), muted=\(muted)", voice)
                expect(voice.call.id == nil && !voice.call.systemCallActive && voice.wire.closed && !voice.audio.isRunning, "End closes the original call and audio", voice)
                let captions = HostVoiceCall.lines(voice.call.observedCaptions.take("call"))
                expect(voice.shownCaptions == before && captions == before, "shown and retained captions stay exact", voice)
                retired?()
                voice.comeBack()
                expect(interruptionBodies(voice).count == 1 && voice.audio.starts == starts && voice.shownCaptions == before, "no duplicate end, replay or reopened capture", voice)
            }
        }
    }

    private static func faultBeforeSystemEnd() {
        let voice = asked(0)
        let delayed = voice.app.acceptedEnd
        voice.wire.deliver(["type": "session.closed", "event_id": "closed"])
        let actual = interruptionBodies(voice)
        expect(actual.count == 1 && actual.first?["reason"] as? String != "system_end_action", "real service failure is not a system End", voice)
        delayed?()
        voice.app.pressSystemEnd()
        HostVoiceWire.drain()
        expect(interruptionBodies(voice).count == 1 && voice.call.id == nil, "the stale system owner cannot replace an earlier fault", voice)
    }
}
