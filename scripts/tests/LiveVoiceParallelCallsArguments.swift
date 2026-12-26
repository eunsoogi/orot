import Foundation

/// Arguments on a voice call: a declared one runs, and one the app cannot run is answered. Neither
/// ends the call. Synthetic wire and values only.
@MainActor
extension LiveVoiceParallelCallsHostRegression {
    static let health = "local-health-context"
    static let refused = #"{"reason":"invalid_arguments","status":"not_run"}"#
    private static let period = #"{"tool":"local-health-context","items":[{"evidenceId":"e1","evidenceRevision":"r1","content":"synthetic"}],"complete":true,"gaps":[]}"#

    private static func sleep(_ name: String) -> String? {
        name == health ? #"{"topics":["sleep"]}"# : nil
    }

    private static func ask(_ voice: HostVoiceCall, _ question: Int, _ name: String, _ arguments: String?) {
        voice.ask("d\(question)", response: "r\(question)")
        voice.toolCall("d\(question)", "f\(question)", name, arguments: arguments ?? sleep(name))
        voice.complete("d\(question)", response: "r\(question)")
    }

    /// The reported case, for every model that can answer a voice call.
    static func checkNumericArgument() {
        let arguments = #"{"topics":["sleep"],"numeric":"count:sleep_asleep,min,lt,360"}"#
        for model in ["gpt-6-luna", "gpt-6-sol"] {
            let voice = HostVoiceCall(model: model)
            ask(voice, 1, health, arguments)
            expect(voice.isConnected && voice.endings.isEmpty, "a health read with numeric keeps the call")
            expect(voice.requested.map { $0["args"] } == [arguments], "the app gets the exact arguments")
            expect(voice.settle(period), "the health result is sent")
            expect(voice.toolFrames == ["f1: " + period, "continue"] && voice.isConnected, "the result arrives once")
            voice.stop()
        }
        print("declared arguments: a health read with numeric is answered")
    }

    /// One wrong request can be corrected in the same question. A second one is answered without
    /// another continuation, and the next question can use tools.
    static func checkArgumentsNotRun(_ name: String) {
        let voice = HostVoiceCall()
        ask(voice, 1, name, nil)
        expect(voice.settle(refused), "\(name): the app says that it did not run")
        expect(voice.toolFrames == ["f1: " + refused, "continue"], "\(name): one answer and one continuation")
        voice.resume("d1", response: "s1")
        voice.toolCall("d1", "g1", name, arguments: sleep(name), echo: true)
        voice.complete("d1", response: "s1", echo: true)
        expect(voice.requested.count == 2, "\(name): a corrected request reaches the app")
        _ = voice.settle(refused)
        expect(voice.toolFrames.dropFirst(2) == ["g1: " + refused], "\(name): a repeated mistake asks for nothing more")
        expect(voice.isConnected && voice.endings.isEmpty, "\(name): the call stays connected")
        voice.speak()
        ask(voice, 2, HostVoiceCall.read, nil)
        expect(voice.settle(found) && voice.isConnected, "\(name): the next question is answered")
        expect(voice.toolFrames.suffix(2) == ["f2: " + found, "continue"], "\(name): with its own result")
        voice.stop()
    }

    /// A mute takes the answer back while nothing of it has left.
    static func checkNotRunDuringMute() {
        let voice = HostVoiceCall()
        ask(voice, 1, HostVoiceCall.read, nil)
        voice.mute()
        expect(!voice.settle(refused) && voice.toolFrames.isEmpty, "nothing is sent during a mute")
        voice.unmute()
        expect(voice.toolFrames.count == 1 && voice.toolFrames[0].contains("not_run"), "one answer after the mute")
        expect(voice.isConnected && voice.endings.isEmpty, "a mute keeps the call")
        voice.stop()
    }

    static func checkArguments() {
        checkNumericArgument()
        for name in [health, HostVoiceCall.read, HostVoiceCall.save] {
            checkArgumentsNotRun(name)
        }
        checkNotRunDuringMute()
        print("arguments the app cannot run: answered once, corrected once, the call stays")
    }
}
