import UIKit

/// A muted call while the app is not in front, through the shipping call and synthetic wire. Only
/// inactive: the call stays, no tool runs and no result starts to leave. The background ends it.
@MainActor
enum LiveVoiceInterruptedWhileInactive {
    static let found = LiveVoiceInterruptedToolsHostRegression.found
    static let interrupted = LiveVoiceInterruptionSafeguards.interrupted
    static let batched = #"{"reason":"one_call_at_a_time","status":"not_run"}"#
    private static var failed = 0

    static func failures() -> Int {
        let checks: [(String, @MainActor () -> Void)] = [
            ("a muted call stays while an audio write is open", openWrite),
            ("a call that is not muted stays with a following write", notMuted),
            ("a tool call that arrives while inactive never runs", lateCall),
            ("a result that left in front is finished once", partlyWritten),
            ("a save reported while inactive is answered after the mute", reportedSave),
            ("a mute from the system call screen keeps an inactive call", systemMute),
            ("the background ends a muted call", background),
            ("a muted inactive call still ends for every other reason", otherEndings),
        ]
        for (name, check) in checks {
            let before = failed
            check()
            print("\(failed == before ? "PASSED" : "FAILED") \(name)")
        }
        return failed
    }

    private static func expect(_ condition: Bool, _ message: String, _ voice: HostVoiceCall) {
        guard !condition else { return }
        failed += 1
        print("  expected: \(message); app \(voice.requested.map { $0["toolCallId"] ?? "" }) sent \(voice.toolFrames) endings \(voice.endings)")
    }

    private static func asked(_ calls: Int, _ tool: String = HostVoiceCall.read) -> HostVoiceCall {
        let voice = HostVoiceCall()
        guard calls > 0 else { return voice }
        voice.ask("d1", response: "r1")
        for index in 1 ... calls {
            voice.toolCall("d1", "f\(index)", tool)
        }
        return voice
    }

    private static func release(_ voice: HostVoiceCall) {
        voice.wire.releaseWrites()
        HostVoiceWire.drain()
    }

    /// Return to the app, lift the mute and ask again. Nothing was written twice on the way.
    private static func expectKept(_ voice: HostVoiceCall, answers: [String] = [], tools: [String] = [HostVoiceCall.read]) {
        voice.app.state = .active
        HostVoiceWire.drain()
        expect(voice.call.id == "call" && voice.call.paused && !voice.wire.closed && voice.endings.isEmpty, "the call is connected and muted", voice)
        guard voice.call.paused else { return }
        voice.unmute()
        expect(voice.toolFrames.suffix(answers.count) == answers[...], "interrupted calls are answered after the mute", voice)
        expect(voice.isConnected, "microphone audio goes out again", voice)
        for (index, tool) in tools.enumerated() {
            voice.ask("n\(index)", response: "nr\(index)")
            voice.toolCall("n\(index)", "next\(index)", tool, arguments: tools.count > 1 ? "{}" : nil)
            voice.complete("n\(index)", response: "nr\(index)")
            expect(voice.requested.last?["toolCallId"] == "next\(index)", "the next question reaches \(tool)", voice)
            voice.report("not_saved", call: "next\(index)")
        }
        if tools.count == 1 {
            expect(voice.settle(found) && voice.isConnected && voice.toolFrames.suffix(2) == ["next0: " + found, "continue"], "the next question is answered", voice)
        }
        let commands = voice.wire.frames.compactMap { $0["event_id"] as? String }
        let mutes = voice.wire.frames.filter { $0["type"] as? String == "session.input_audio.mute" }.count
        expect(Set(commands).count == commands.count && mutes == 1, "one mute message and no repeated write", voice)
        voice.stop()
    }

    private static func openWrite() {
        for calls in 0 ... 1 {
            for tools in [[HostVoiceCall.read], LiveCommonToolCatalog.v4.names] {
                let voice = asked(calls)
                voice.complete("d1", response: "r1")
                let ran = voice.requested.count
                voice.holdWrites()
                voice.mute()
                voice.app.state = .inactive
                release(voice)
                expect(voice.requested.count == ran && voice.toolFrames.isEmpty, "nothing runs or leaves while inactive", voice)
                expectKept(voice, answers: calls == 0 ? [] : ["f1: " + interrupted], tools: tools)
            }
        }
    }

    private static func notMuted() {
        let voice = asked(0)
        voice.holdWrites()
        _ = voice.isConnected
        voice.app.state = .inactive
        release(voice)
        expect(voice.isConnected, "audio keeps going out", voice)
        voice.stop()
    }

    private static func lateCall() {
        let voice = asked(0)
        voice.mute()
        voice.app.state = .inactive
        voice.ask("d1", response: "r1")
        voice.toolCall("d1", "f1", HostVoiceCall.save)
        voice.complete("d1", response: "r1")
        expect(voice.requested.isEmpty && voice.toolFrames.isEmpty, "the call waits", voice)
        expectKept(voice, answers: ["f1: " + interrupted])
        expect(voice.requested.map { $0["toolCallId"] } == ["next0"], "it never runs", voice)
    }

    /// The receipt arrives while inactive. The rest has no record, and waiting would end the call.
    private static func partlyWritten() {
        for calls in 1 ... 2 {
            let voice = asked(calls)
            if calls == 1 {
                voice.complete("d1", response: "r1")
                voice.wire.holdsWrites = true
                _ = voice.settle(found)
            } else {
                voice.wire.holdsWrites = true
                voice.complete("d1", response: "r1")
            }
            let first = [calls == 1 ? "f1: " + found : "f1: " + batched]
            let rest = calls == 1 ? ["continue"] : ["f2: " + batched, "continue"]
            expect(voice.toolFrames == first, "the first part left in front", voice)
            voice.mute()
            voice.app.state = .inactive
            release(voice)
            expect(voice.toolFrames == first + rest, "only the rest follows, once", voice)
            expectKept(voice)
        }
    }

    private static func reportedSave() {
        let voice = asked(1, HostVoiceCall.save)
        voice.complete("d1", response: "r1")
        voice.mute()
        voice.app.state = .inactive
        voice.report("saved", call: "f1")
        expect(voice.toolFrames.isEmpty, "the answer waits", voice)
        expectKept(voice, answers: [#"f1: {"reason":"interrupted","status":"saved"}"#])
    }

    private static func systemMute() {
        for (calls, open) in [(0, false), (0, true), (1, false), (1, true)] {
            let voice = asked(calls)
            voice.complete("d1", response: "r1")
            voice.app.state = .inactive
            if open {
                voice.holdWrites()
            }
            let events = voice.emitted.count
            voice.app.systemMute?()
            release(voice)
            // The event that the system call is off would read as a lost owner in JavaScript.
            let sent = voice.emitted.dropFirst(events)
            expect(sent.contains("VoiceRealtimePaused") && !sent.contains("VoiceRealtimeSystemCall"), "only the mute receipt reports it", voice)
            expect(voice.toolFrames.isEmpty, "nothing leaves while inactive", voice)
            expectKept(voice, answers: calls == 0 ? [] : ["f1: " + interrupted])
        }
    }

    private static func post(_ name: Notification.Name) {
        NotificationCenter.default.post(name: name, object: nil)
        HostVoiceWire.drain()
    }

    private static func background() {
        for muted in ["in front", "in the background"] {
            let voice = asked(0)
            if muted == "in front" {
                voice.mute()
                voice.app.state = .inactive
            }
            voice.app.state = .background
            if muted == "in front" {
                post(UIApplication.didEnterBackgroundNotification)
            } else {
                post(UIApplication.didEnterBackgroundNotification)
                expect(voice.isConnected, "a call that is not muted goes on", voice)
                voice.app.systemMute?()
                HostVoiceWire.drain()
                expect(!voice.emitted.contains("VoiceRealtimePaused"), "no mute receipt", voice)
            }
            expect(voice.call.id == nil && voice.wire.closed && voice.emitted.contains("VoiceRealtimeInterrupted"), "a call muted \(muted) ends", voice)
        }
    }

    private static func otherEndings() {
        let endings: [(String, (HostVoiceCall) -> Void)] = [
            ("the person", { $0.stop() }),
            ("withdrawn consent", { $0.app.consented = false; release($0) }),
            ("a failed write", { $0.wire.releaseWrites(URLError(.networkConnectionLost)); HostVoiceWire.drain() }),
            ("a service error", { $0.wire.deliver(["type": "error", "event_id": "error"]) }),
            ("protected data", { _ in post(UIApplication.protectedDataWillBecomeUnavailableNotification) }),
        ]
        for (reason, end) in endings {
            let voice = asked(0)
            voice.holdWrites()
            voice.mute()
            voice.app.state = .inactive
            end(voice)
            expect(voice.call.id == nil && voice.wire.closed, "\(reason) ends the call", voice)
        }
    }
}
