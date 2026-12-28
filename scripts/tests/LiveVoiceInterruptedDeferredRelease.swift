import UIKit

/// App-origin release receipts stay under the same native owner during a brief inactive return.
extension LiveVoiceInterruptedWhileInactive {
    static var deferredReleaseChecks: [(String, @MainActor () -> Void)] {
        [
            ("an app release confirmed while inactive finishes on active return", { confirmedDuringInactive(afterDeadline: false) }),
            ("a confirmed release survives an inactive return beyond its old deadline", { confirmedDuringInactive(afterDeadline: true) }),
            ("an unconfirmed app release still ends at its existing limit", { missingReleaseReceipt(inBackground: false) }),
            ("an unconfirmed background app release still ends at its existing limit", { missingReleaseReceipt(inBackground: true) }),
            ("ack then background cancels release and keeps its muted owned call", { backgroundDuringDeferredRelease(.ackBeforeBackground) }),
            ("background then ack cancels release and keeps its muted owned call", { backgroundDuringDeferredRelease(.directBackground) }),
            ("inactive then background then ack keeps its muted owned call", { backgroundDuringDeferredRelease(.inactiveBeforeBackground) }),
            ("unadmitted background stops a pending app release", unadmittedBackgroundRelease),
            ("a second inactive transition during permission recheck keeps the exact release", interruptedDeferredPermission),
            ("a deferred app release cannot revive an explicitly ended call", stopDuringDeferredPermission),
            ("a system-screen release uses the same existing graph after a deferred app release", systemReleaseAfterDeferredAppRelease),
        ]
    }

    /// Observe the real existing native timer, not a shortened or synthetic deadline.
    private static func waitPastReleaseLimit(_ deadline: Date) {
        let end = deadline.addingTimeInterval(0.35)
        while Date() < end {
            _ = RunLoop.main.run(mode: .default, before: min(end, Date(timeIntervalSinceNow: 0.1)))
        }
        HostVoiceWire.drain()
    }

    /// Deliver the exact live service receipt while away; active return must own its settlement.
    private static func confirmedDuringInactive(afterDeadline: Bool) {
        let voice = HostVoiceCall()
        voice.mute()
        let started = Date()
        var completions: [Bool] = []
        voice.call.resume("call") { completions.append((try? $0.get()) != nil) }
        HostVoiceWire.drain()
        guard let command = voice.call.liveUnmuteID, let deadline = voice.call.timer?.fireDate else {
            expect(false, "the existing native command is outstanding with a deadline", voice)
            voice.stop(); return
        }
        expect((19 ... 21).contains(deadline.timeIntervalSince(started)), "the existing native deadline is 20 seconds", voice)
        voice.app.state = .inactive
        voice.confirmRelease()
        settle(voice, 1)
        expect(voice.sentAudio.isEmpty && voice.audio.inputMutes == [true] && voice.call.paused,
               "no input or microphone release while inactive", voice)
        expect(completions.isEmpty, "no early completion of the app release", voice)
        if afterDeadline {
            waitPastReleaseLimit(deadline)
            expect(voice.call.id == "call" && !voice.wire.closed && voice.call.paused
                && voice.audio.inputMutes == [true] && completions.isEmpty,
                "an exact confirmed release stays muted beyond the old unconfirmed deadline", voice)
        }
        voice.app.state = .active
        NotificationCenter.default.post(name: UIApplication.didBecomeActiveNotification, object: nil)
        HostVoiceWire.drain()
        let resumed = voice.isConnected
        expect(resumed && !voice.call.paused && voice.audio.inputMutes == [true, false]
            && completions == [true] && voice.call.liveUnmuteID == nil && voice.call.timer == nil,
            "the confirmed command must settle once on active return with no pending timer", voice)
        let unmuteCommands = voice.wire.frames.filter { $0["type"] as? String == "session.input_audio.unmute" }
        expect(unmuteCommands.count == 1 && unmuteCommands[0]["event_id"] as? String == command,
               "the same command is used without another provider request", voice)
        if resumed {
            voice.ask("after-confirmed-release", response: "after-release-answer")
            voice.toolCall("after-confirmed-release", "next-release")
            voice.complete("after-confirmed-release", response: "after-release-answer")
            expect(voice.requested.last?["toolCallId"] == "next-release" && voice.settle(found),
                   "the next spoken question gets its synthetic answer", voice)
        }
        print("4533 confirmed checkpoint: resumed=\(resumed) paused=\(voice.call.paused) completions=\(completions) pending=\(voice.call.liveUnmuteID != nil)")
        waitPastReleaseLimit(deadline)
        let stillOwned = voice.call.id == "call" && !voice.wire.closed
        expect(stillOwned && completions == [true], "the confirmed call stays beyond the existing deadline", voice)
        print("4533 confirmed after deadline: stillOwned=\(stillOwned) completions=\(completions) interrupted=\(voice.emitted.contains("VoiceRealtimeInterrupted")) elapsed=\(Date().timeIntervalSince(started))")
        voice.stop()
    }

    /// A stale command and active-return event must not satisfy a missing service receipt.
    private static func missingReleaseReceipt(inBackground: Bool) {
        let voice = HostVoiceCall()
        voice.mute()
        let started = Date()
        var completions: [Bool] = []
        voice.call.resume("call") { completions.append((try? $0.get()) != nil) }
        HostVoiceWire.drain()
        guard let deadline = voice.call.timer?.fireDate else {
            expect(false, "the missing receipt still has its original deadline", voice)
            voice.stop(); return
        }
        if inBackground {
            leave(voice)
        } else {
            voice.app.state = .inactive
        }
        voice.wire.deliver(["type": "session.input_audio.unmuted", "event_id": "4533-stale", "client_event_id": "different-command"])
        settle(voice, 1)
        if !inBackground {
            returnToActive(voice)
        }
        expect(voice.call.paused && voice.audio.inputMutes == [true] && completions.isEmpty && voice.sentAudio.isEmpty,
               "a stale receipt does not release the input", voice)
        waitPastReleaseLimit(deadline)
        let stopped = voice.call.id == nil && voice.wire.closed
        expect(stopped && completions == [false] && voice.emitted.contains("VoiceRealtimeInterrupted"),
               "a release the service never confirms still expires", voice)
        print("4533 unconfirmed after deadline: stopped=\(stopped) completions=\(completions) elapsed=\(Date().timeIntervalSince(started))")
        voice.stop()
    }

    private final class PermissionGate {
        var hold = false
        var pending: [(Bool) -> Void] = []
        func request(_ completion: @escaping (Bool) -> Void) {
            if hold {
                pending.append(completion)
            } else {
                completion(true)
            }
        }

        func grant() {
            let requests = pending
            pending.removeAll()
            requests.forEach { $0(true) }
        }
    }

    private static func interruptedDeferredPermission() {
        let gate = PermissionGate()
        let voice = HostVoiceCall(permission: gate.request)
        voice.mute()
        var completions: [Bool] = []
        voice.call.resume("call") { completions.append((try? $0.get()) != nil) }
        HostVoiceWire.drain()
        let original = voice.call.liveUnmuteID
        voice.app.state = .inactive
        voice.confirmRelease()
        gate.hold = true
        returnToActive(voice)
        returnToActive(voice)
        voice.confirmRelease()
        expect(gate.pending.count == 1, "duplicate receipt/return cannot start another permission check", voice)
        voice.app.state = .inactive
        gate.grant()
        HostVoiceWire.drain()
        expect(voice.call.paused && voice.audio.inputMutes == [true] && completions.isEmpty && voice.call.liveUnmuteID == original,
               "a permission receipt while inactive cannot open audio", voice)
        returnToActive(voice)
        expect(gate.pending.count == 1, "the next actual active return rechecks permission once", voice)
        gate.grant()
        HostVoiceWire.drain()
        voice.confirmRelease()
        expect(voice.isConnected && voice.audio.inputMutes == [true, false] && completions == [true],
               "the exact confirmed app release opens input and completes once", voice)
        expect(voice.wire.frames.filter { $0["type"] as? String == "session.input_audio.unmute" }.count == 1,
               "permission recheck does not resend the provider command", voice)
        voice.stop()
    }

    private static func stopDuringDeferredPermission() {
        let gate = PermissionGate()
        let voice = HostVoiceCall(permission: gate.request)
        voice.mute()
        var completions: [Bool] = []
        voice.call.resume("call") { completions.append((try? $0.get()) != nil) }
        HostVoiceWire.drain()
        voice.app.state = .inactive
        voice.confirmRelease()
        gate.hold = true
        returnToActive(voice)
        expect(gate.pending.count == 1, "the confirmed release is checking permission", voice)
        voice.stop()
        gate.grant()
        returnToActive(voice)
        expect(voice.call.id == nil && voice.wire.closed && completions == [false] && voice.audio.inputMutes == [true],
               "an ended owner cannot be revived by a late permission receipt", voice)
    }

    private static func systemReleaseAfterDeferredAppRelease() {
        let voice = HostVoiceCall()
        voice.mute()
        var completions: [Bool] = []
        voice.call.resume("call") { completions.append((try? $0.get()) != nil) }
        HostVoiceWire.drain()
        let oldCommand = voice.call.liveUnmuteID
        voice.app.state = .inactive
        voice.confirmRelease()
        voice.app.pressSystemMute(false)
        HostVoiceWire.drain()
        let systemCommand = voice.call.liveUnmuteID
        expect(systemCommand != nil && systemCommand != oldCommand, "the explicit system press owns its existing exact release", voice)
        voice.wire.deliver(["type": "session.input_audio.unmuted", "event_id": "old-system", "client_event_id": oldCommand ?? ""])
        expect(voice.call.paused && completions.isEmpty, "the old app receipt cannot settle the system command", voice)
        voice.confirmRelease()
        expect(!voice.call.paused && voice.app.answers == [true] && completions == [true] && voice.audio.inputMutes == [true, false],
               "the existing system-screen exception settles its command once", voice)
        expect(voice.audio.starts == 1 && voice.app.starts == 1 && voice.isConnected,
               "the system screen starts no new graph or call", voice)
        returnToActive(voice)
        expect(voice.audio.inputMutes == [true, false] && completions == [true], "active return cannot repeat that release", voice)
        voice.stop()
    }
}
