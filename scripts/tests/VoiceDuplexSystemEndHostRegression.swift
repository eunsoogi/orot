import AVFoundation
import Foundation
import Speech
import UIKit

/// A local coordinator over injected graph and CallKit ports. No system call, recognition,
/// microphone or real speech is started. The actual coordinator still owns every cleanup.
@main
@MainActor
enum VoiceDuplexSystemEndHostRegression {
    final class Audio: VoiceDuplexAudioPort {
        var starts = 0, stops = 0
        func start(input _: @escaping (AVAudioPCMBuffer) -> Void) throws {
            starts += 1
        }

        func speak(_: String, language _: String, completion: @escaping (Bool) -> Void) throws {
            completion(true)
        }

        func cancelPlayback() {}
        func stop() {
            stops += 1
        }
    }

    final class Recognition: VoiceDuplexRecognitionPort {
        var starts = 0, stops = 0
        var transcript: ((Int, String) -> Void)?
        func start(locale _: Locale, onSpeechStarted _: @escaping (Int) -> Void,
                   onTranscript: @escaping (Int, String) -> Void, onFailure _: @escaping (Error) -> Void) throws
        {
            starts += 1; transcript = onTranscript
        }

        func append(_: AVAudioPCMBuffer) {}
        func finishTurn() {}
        func stop() {
            stops += 1; transcript = nil
        }
    }

    final class System: VoiceSystemCallPort {
        var started = 0, stops = 0
        var owner: UUID?
        var ended: ((VoiceSystemCallEnd) -> Void)?
        var muted: (() -> Void)?
        func start(owner: UUID, prepare: @escaping () throws -> Void, activated: @escaping () -> Void,
                   ended: @escaping (VoiceSystemCallEnd) -> Void, muted: @escaping () -> Void) throws
        {
            started += 1; self.owner = owner; self.ended = ended; self.muted = muted
            try prepare()
            activated()
        }

        func end(owner: UUID) {
            guard self.owner == owner else { return }
            stops += 1; self.owner = nil; ended = nil; muted = nil
        }

        /// Emulate the exact accepted End-action callback instead of requesting a CallKit action.
        func pressSystemEnd() {
            ended?(.action)
        }
    }

    @MainActor
    final class Fixture {
        let audio = Audio(), recognition = Recognition(), system = System()
        var active = true
        var activations: [Bool] = []
        var events: [(String, [String: Any])] = []
        lazy var ownership = AudioSessionOwnership(configure: { _, _, _ in }, setActive: { [weak self] in self?.activations.append($0) })
        lazy var call = VoiceDuplexCallCoordinator(systemCall: system, audio: audio, recognition: recognition, ownership: ownership,
                                                   speechPermission: { $0(.authorized) }, microphonePermission: { $0(true) },
                                                   foreground: { [weak self] in self?.active == true },
                                                   emit: { [weak self] event, body in self?.events.append((event, body)) })
        var endings: [[String: Any]] {
            events.filter { $0.0 == "VoiceCallInterrupted" }.map(\.1)
        }

        var lines: [String] {
            events.filter { $0.0 == "VoiceCallTranscript" }.compactMap { $0.1["text"] as? String }
        }

        func open(_ id: String) -> Bool {
            var opened = false
            call.open(id, language: "ko-KR") { opened = (try? $0.get()) != nil }
            VoiceDuplexSystemEndHostRegression.drain()
            return opened
        }
    }

    static func drain() {
        for _ in 0 ..< 12 {
            var reached = false
            DispatchQueue.main.async { reached = true }
            while !reached {
                RunLoop.main.run(mode: .default, before: Date(timeIntervalSinceNow: 0.05))
            }
        }
    }

    static func main() {
        var passed = 0, total = 0
        func check(_ name: String, _ condition: Bool) {
            total += 1
            if condition {
                passed += 1
            }
            print("\(condition ? "PASSED" : "FAILED") \(name)")
        }
        for phase in [UIApplication.State.active, .inactive, .background] {
            let f = Fixture()
            check("local opens \(phase)", f.open("call"))
            f.recognition.transcript?(1, "Synthetic question")
            let lines = f.lines
            let stale = f.system.ended
            f.active = phase == .active
            if phase == .background {
                f.call.applicationLifecycleChanged(UIApplication.didEnterBackgroundNotification)
            }
            check("local owner survives before End \(phase)", f.call.isActive && lines == ["Synthetic question"])
            f.system.pressSystemEnd()
            drain()
            check("one exact local End event \(phase)", f.endings.count == 1 && f.endings.first?["callId"] as? String == "call")
            check("accepted system End has explicit reason \(phase)", f.endings.first?["reason"] as? String == "system_end_action")
            check("local release once, exact retained transcript \(phase)", !f.call.isActive && f.audio.stops == 1 && f.recognition.stops == 1 && f.system.stops == 1 && f.activations == [false] && f.lines == lines)
            f.active = true
            stale?(.action)
            check("old End cannot repeat event \(phase)", f.endings.count == 1 && f.lines == lines)
            check("later owner can open \(phase)", f.open("next"))
            stale?(.action)
            check("old owner cannot end newer local call \(phase)", f.call.isActive && f.endings.count == 1)
            try? f.call.stop("next")
        }

        let muted = Fixture()
        check("local opens for system mute control", muted.open("muted"))
        let stale = muted.system.ended
        muted.system.muted?()
        check("local system mute remains a failure and releases the owner", !muted.call.isActive && muted.endings.count == 1 && muted.endings.first?["reason"] as? String != "system_end_action")
        stale?(.action)
        check("late End cannot replace local mute failure", muted.endings.count == 1)

        let failed = Fixture()
        check("local opens for generic failure control", failed.open("fault"))
        let delayed = failed.system.ended
        failed.call.applicationLifecycleChanged(UIApplication.protectedDataWillBecomeUnavailableNotification)
        delayed?(.action)
        check("protection loss is not a user End", !failed.call.isActive && failed.endings.count == 1 && failed.endings.first?["reason"] as? String != "system_end_action")
        print("local system End host: \(passed)/\(total)")
        exit(passed == total ? 0 : 1)
    }
}
