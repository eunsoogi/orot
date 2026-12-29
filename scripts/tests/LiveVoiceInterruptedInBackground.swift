import AVFoundation
import UIKit

typealias UIState = UIApplication.State

/// A call that leaves the app for the background: muted, muted there, or after its mute was lifted.
extension LiveVoiceInterruptedWhileInactive {
    static var backgroundChecks: [(String, @MainActor () -> Void)] {
        [
            ("a muted call goes on in the background", mutedRoundTrip),
            ("a tool under way when the call is muted hands over nothing in the background", toolUnderWay),
            ("a mute from the system call screen in the background keeps the call", systemMuteAway),
            ("a call whose mute was lifted goes on like one that was never muted", liftedMute),
            ("a call without its proof of ownership is not kept", withoutProof),
            ("a changed audio route ends a muted call as any other", changedRoute),
            ("a muted call in the background still ends for every other reason", backgroundEndings),
        ]
    }

    /// iOS reports inactive first and then the background.
    static func leave(_ voice: HostVoiceCall) {
        voice.app.state = .inactive
        HostVoiceWire.drain()
        voice.app.state = .background
        post(UIApplication.didEnterBackgroundNotification)
    }

    private static func mutedRoundTrip() {
        for tools in [[HostVoiceCall.read], LiveCommonToolCatalog.v4.names] {
            let voice = asked(0)
            voice.holdWrites()
            voice.mute()
            leave(voice)
            release(voice)
            for (id, tool) in [("f1", HostVoiceCall.read), ("f2", HostVoiceCall.save)] {
                voice.ask("q-\(id)", response: "r-\(id)")
                voice.toolCall("q-\(id)", id, tool)
                voice.complete("q-\(id)", response: "r-\(id)")
            }
            voice.answerAloud(1)
            expect(voice.requested.isEmpty && voice.toolFrames.isEmpty, "no tool runs and nothing is handed over", voice)
            expect(!voice.emitted.contains("VoiceRealtimeInterrupted") && !voice.emitted.contains("VoiceRealtimeTranscript"), "the app hears of no change", voice)
            expectKept(voice, answers: ["f1: " + interrupted, "f2: " + interrupted], tools: tools)
        }
    }

    private static func toolUnderWay() {
        for tool in [HostVoiceCall.read, HostVoiceCall.save] {
            let voice = asked(1, tool)
            voice.complete("d1", response: "r1")
            voice.mute()
            leave(voice)
            expect(!voice.settle(tool == HostVoiceCall.read ? found : LiveVoiceInterruptedToolsHostRegression.unsaved), "a late result is refused", voice)
            if tool == HostVoiceCall.save {
                voice.report("saved", call: "f1")
            }
            expect(voice.requested.count == 1 && voice.toolFrames.isEmpty, "nothing leaves in the background", voice)
            expectKept(voice, answers: tool == HostVoiceCall.read ? ["f1: " + interrupted] : [#"f1: {"reason":"interrupted","status":"saved"}"#])
        }
    }

    private static func systemMuteAway() {
        for calls in 0 ... 1 {
            let voice = asked(calls)
            voice.complete("d1", response: "r1")
            leave(voice)
            expect(voice.isConnected, "a call that is not muted goes on", voice)
            let events = voice.emitted.count
            voice.app.pressSystemMute()
            HostVoiceWire.drain()
            let sent = voice.emitted.dropFirst(events)
            expect(sent.filter { $0 == "VoiceRealtimePaused" }.count == 1, "the app hears of the mute once", voice)
            expect(!sent.contains("VoiceRealtimeSystemCall") && !sent.contains("VoiceRealtimeInterrupted"), "and of no lost call", voice)
            expect(voice.toolFrames.isEmpty, "nothing leaves in the background", voice)
            expectKept(voice, answers: calls == 0 ? [] : ["f1: " + interrupted])
        }
    }

    private static func liftedMute() {
        for rounds in [0, 1, 3] {
            for away in [UIState.inactive, .background] {
                let voice = asked(0)
                for _ in 0 ..< rounds {
                    voice.mute()
                    voice.unmute()
                }
                if away == .inactive {
                    voice.app.state = .inactive
                } else {
                    leave(voice)
                }
                expect(voice.isConnected && !voice.call.paused, "audio goes on after \(rounds) mutes, state \(away.rawValue)", voice)
                // As a call that was never muted, it can also use its tools there.
                for return_ in [false, true] {
                    voice.app.state = return_ ? .active : away
                    for (index, tool) in LiveCommonToolCatalog.v4.names.enumerated() {
                        let id = "\(return_)-\(index)"
                        voice.ask("d-\(id)", response: "r-\(id)")
                        voice.toolCall("d-\(id)", id, tool, arguments: "{}")
                        voice.complete("d-\(id)", response: "r-\(id)")
                        expect(voice.requested.last?["toolCallId"] == id, "the next question reaches \(tool)", voice)
                        voice.report("not_saved", call: id)
                    }
                    voice.ask("last-\(return_)", response: "last-r-\(return_)")
                    voice.toolCall("last-\(return_)", "answer-\(return_)")
                    voice.complete("last-\(return_)", response: "last-r-\(return_)")
                    expect(voice.settle(found) && voice.isConnected, "and gets its answer", voice)
                }
                voice.stop()
            }
        }
    }

    /// Withdrawing the tools also withdraws the proof that the call may go on while away. The proof
    /// alone decides too, with its tools still there.
    private static func withoutProof() {
        let losses: [(String, (HostVoiceCall) -> Void)] = [
            ("the tools", { $0.call.retireManagedResponses() }),
            ("the proof alone", { $0.call.managedBackgroundOwner = nil }),
        ]
        for (loss, lose) in losses {
            for rounds in 0 ... 1 {
                for away in [UIState.inactive, .background] {
                    let voice = asked(0)
                    for _ in 0 ..< rounds {
                        voice.mute()
                        voice.unmute()
                    }
                    lose(voice)
                    voice.app.state = away
                    if away == .background {
                        post(UIApplication.didEnterBackgroundNotification)
                    }
                    expect(!voice.isConnected && voice.call.id == nil && voice.wire.closed, "the call without \(loss) ends, state \(away.rawValue)", voice)
                }
            }
            for lostAway in [false, true] {
                let muted = asked(0)
                muted.mute()
                if !lostAway {
                    lose(muted)
                }
                leave(muted)
                if lostAway {
                    expect(muted.call.id == "call", "the call is kept until it loses \(loss)", muted)
                    lose(muted)
                    muted.answerAloud(1)
                }
                expect(muted.call.id == nil && muted.wire.closed, "a mute does not replace \(loss) in the background", muted)
            }
        }
    }

    /// What the app hears, what stays open and what can be stored must not depend on the mute.
    private static func changedRoute() {
        for away in [UIState.active, .inactive, .background] {
            let results = [false, true].map { muted -> [String] in
                let voice = asked(0)
                voice.speak()
                if muted {
                    voice.mute()
                }
                if away == .background {
                    leave(voice)
                } else {
                    voice.app.state = away
                }
                voice.call.routeSignature = "synthetic earphones"
                let events = voice.emitted.count, frames = voice.wire.frames.count
                post(AVAudioSession.routeChangeNotification)
                voice.audio.capture(1, onAudioThread: true)
                HostVoiceWire.drain()
                expect(voice.call.id == nil && voice.wire.closed && !voice.audio.isRunning && voice.app.owner == nil, "the call ends", voice)
                expect(voice.wire.frames.count == frames, "no frame is sent after it", voice)
                let captions = voice.call.observedCaptions.take("call")
                expect(captions != nil && voice.emitted.contains("VoiceRealtimeInterrupted route"), "its captions stay and the app hears why", voice)
                return voice.emitted.dropFirst(events) + ["\(voice.call.connectedDuration.take("call") != nil)", "\((captions ?? [:]).keys.sorted())"]
            }
            expect(results[0] == results[1], "muted or not is the same: \(results)", asked(0))
        }
    }

    private static func backgroundEndings() {
        let endings: [(String, (HostVoiceCall) -> Void)] = [
            ("the person", { $0.stop() }),
            ("the system call screen", { $0.app.end?() }),
            ("withdrawn consent", { $0.app.consented = false; release($0) }),
            ("a failed write", { $0.wire.releaseWrites(URLError(.networkConnectionLost)); HostVoiceWire.drain() }),
            ("a service error", { $0.wire.deliver(["type": "error", "event_id": "error"]) }),
            ("the service", { $0.wire.deliver(["type": "session.closed", "event_id": "closed"]) }),
            ("protected data", { _ in post(UIApplication.protectedDataWillBecomeUnavailableNotification) }),
        ]
        for rounds in 1 ... 2 {
            for (reason, end) in endings {
                let voice = asked(0)
                for _ in 1 ..< rounds {
                    voice.mute()
                    voice.unmute()
                }
                voice.holdWrites()
                voice.mute()
                leave(voice)
                expect(voice.call.id == "call" && !voice.wire.closed, "the call is kept before \(reason) ends it", voice)
                end(voice)
                expect(voice.call.id == nil && voice.wire.closed && !voice.audio.isRunning && voice.app.owner == nil, "\(reason) ends the call", voice)
            }
        }
    }
}
