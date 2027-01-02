import Foundation

/// Two tool calls in one voice response, and arguments of one call, through the shipping call and socket queue with a
/// synthetic wire. No network, microphone, stored key or record is used.
@main
@MainActor
struct LiveVoiceParallelCallsHostRegression {
    static let found = #"{"tool":"local-personal-records","items":[],"complete":true}"#
    static let notRun = #"{"reason":"one_call_at_a_time","status":"not_run"}"#

    /// Every model that can answer a voice call is asked for one call at a time. The app
    /// does not need the service to repeat the setting back.
    static func checkSessionSetting() {
        let echoes: [(inout [String: Any]) -> Void] = [
            { _ in },
            { $0["delegation"] = ["type": "responses", "responses": ["parallel_tool_calls": NSNull()]] },
            { $0["delegation"] = ["type": "responses", "responses": ["parallel_tool_calls": false]] },
        ]
        for model in ["gpt-6-luna", "gpt-6-sol"] {
            for echo in echoes {
                let voice = HostVoiceCall(model: model, echo: echo)
                expect(voice.sessionTools["parallel_tool_calls"] as? Bool == false, "\(model) turns parallel calls off")
                expect((voice.sessionTools["tools"] as? [Any])?.count == LiveCommonToolCatalog.v4.names.count, "full tool list")
                expect(voice.sessionTools["model"] as? String == model, "selected model")
                voice.stop()
            }
        }
        print("session setting: one call at a time for every backend model")
    }

    /// Neither call runs, the service hears that, and one call at a time works afterwards.
    static func checkTwoCalls(_ second: String) {
        let voice = HostVoiceCall()
        voice.ask("d1", response: "r1")
        voice.toolCall("d1", "f1")
        voice.toolCall("d1", "f2", second)
        voice.complete("d1", response: "r1")
        trace("two calls (\(second))", voice)
        expect(voice.requested.isEmpty, "no call of the response reaches the app")
        expect(voice.isConnected, "the call stays connected")
        expect(voice.toolFrames == ["f1: " + notRun, "f2: " + notRun, "continue"], "both calls are answered as not run")

        voice.resume("d1", response: "r2")
        voice.toolCall("d1", "f3", second, echo: true)
        voice.complete("d1", response: "r2", echo: true)
        expect(voice.requested.map { $0["toolCallId"] } == ["f3"], "the repeated call reaches the app once")
        expect(voice.requested.last?["name"] == second, "a save goes to the app for its confirmation")
        expect(voice.settle(second == HostVoiceCall.save ? #"{"tool":"change-memories-and-records","status":"not_saved"}"# : found),
               "the app's own result is sent")
        voice.resume("d1", response: "r3")
        voice.complete("d1", response: "r3", echo: true)

        voice.speak()
        voice.ask("d2", response: "r4")
        voice.toolCall("d2", "f4")
        voice.complete("d2", response: "r4")
        expect(voice.requested.map { $0["toolCallId"] } == ["f3", "f4"], "the next question can use tools")
        expect(voice.settle(found) && voice.isConnected && voice.endings.isEmpty, "the next question is answered")
        expect(!voice.emitted.contains("VoiceRealtimeInterrupted"), "the call was never interrupted")
        voice.stop()
    }

    /// Someone speaks, then asks again, while the service is still being told.
    static func checkSpeechMeanwhile() {
        let voice = HostVoiceCall()
        voice.ask("d1", response: "r1")
        voice.toolCall("d1", "f1")
        voice.toolCall("d1", "f2")
        voice.speak()
        voice.wire.holdsWrites = true
        voice.complete("d1", response: "r1")
        expect(voice.toolFrames.count == 1, "the first answer waits for its receipt")
        voice.speak()
        voice.wire.releaseWrites()
        HostVoiceWire.drain()
        expect(voice.isConnected && voice.endings.isEmpty, "speech does not end the call")
        voice.ask("d2", response: "r2")
        voice.toolCall("d2", "f3")
        voice.complete("d2", response: "r2")
        expect(voice.requested.map { $0["toolCallId"] } == ["f3"], "the new question can use tools")
        expect(voice.settle(found) && voice.isConnected, "the new question is answered")
        voice.stop()
    }

    /// One call in each response, several responses in one question.
    static func checkSingleCalls() {
        let voice = HostVoiceCall()
        voice.ask("d1", response: "r1")
        for round in 1 ... 4 {
            voice.toolCall("d1", "f\(round)", echo: round > 1)
            voice.complete("d1", response: "r\(round)", echo: round > 1)
            expect(voice.requested.map { $0["toolCallId"] } == (1 ... round).map { "f\($0)" }, "round \(round) runs once")
            expect(voice.settle(found), "round \(round) is answered")
            voice.resume("d1", response: "r\(round + 1)")
        }
        voice.complete("d1", response: "r5", echo: true)
        expect(voice.toolFrames == (1 ... 4).flatMap { ["f\($0): " + found, "continue"] }, "each result goes out once, in order")
        expect(voice.isConnected && voice.endings.isEmpty, "the call stays connected")
        voice.stop()
        print("single calls: several rounds in one question")
    }

    private static func trace(_ label: String, _ voice: HostVoiceCall) {
        print("\(label): app requests \(voice.requested.count), tool frames \(voice.toolFrames), connected \(voice.isConnected), endings \(voice.endings)")
    }

    static func expect(_ condition: Bool, _ message: String) {
        guard !condition else { return }
        print("FAILED: \(message)")
        exit(1)
    }

    static func main() {
        setvbuf(stdout, nil, _IOLBF, 0)
        checkSingleCalls()
        checkTwoCalls(HostVoiceCall.read)
        checkTwoCalls(HostVoiceCall.save)
        checkSpeechMeanwhile()
        checkSessionSetting()
        checkArguments()
        checkHealthResults()
        print("live voice parallel calls: passed")
    }
}
