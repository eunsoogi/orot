import Foundation

/// The existing stock voice transport receives only synthetic tool outcomes.
/// One delegation can contain several backend responses and must reach its
/// final response without dropping the call or deleting its current tools.
@MainActor
enum LiveVoiceInterruptedDeclaredResults {
    private static let noSave = #"{"tool":"change-memories-and-records","status":"nothing_to_save"}"#
    private static let declined = #"{"tool":"change-memories-and-records","status":"not_saved"}"#
    private static let read = LiveVoiceInterruptedToolsHostRegression.found

    private static func setting(_ frame: [String: Any]) -> String? {
        guard frame["type"] as? String == "session.update",
              let session = frame["session"] as? [String: Any],
              let delegation = session["delegation"] as? [String: Any],
              let responses = delegation["responses"] as? [String: Any]
        else { return nil }
        return responses["tool_choice"] as? String
    }

    private static func output(_ voice: HostVoiceCall, id: String) -> [String: Any]? {
        guard let item = voice.wire.frames.compactMap({ $0["item"] as? [String: Any] })
            .last(where: { $0["call_id"] as? String == id }), let text = item["output"] as? String
        else { return nil }
        return try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any]
    }

    private static func round(_ voice: HostVoiceCall, index: Int, arguments: String,
                              result: String, tool: String = HostVoiceCall.save) -> Bool
    {
        let response = "r\(index)", function = "f\(index)"
        if index == 1 {
            voice.ask("d", response: response)
        } else {
            voice.resume("d", response: response)
        }
        voice.toolCall("d", function, tool, arguments: arguments, echo: index > 1)
        voice.complete("d", response: response, echo: index > 1)
        guard voice.requested.last?["toolCallId"] == function else { return false }
        _ = voice.settle(result)
        return true
    }

    private static func acknowledge(_ voice: HostVoiceCall, command: [String: Any], choice overrideChoice: String? = nil, session: String = "session") {
        guard let eventID = command["event_id"] as? String, let choice = setting(command) else { return }
        var responses = voice.sessionTools
        responses["tool_choice"] = overrideChoice ?? choice
        voice.wire.deliver(["type": "session.updated", "event_id": "updated-\(eventID)", "client_event_id": eventID,
                            "session": ["id": session, "delegation": ["type": "responses", "responses": responses]]])
    }

    private static func limit(_ count: Int, varied: Bool, finalCallsTool: Bool = false, outsideConsent: Bool = false,
                              policy: String = "common-tools-v4", model: String = "gpt-6-luna", searches: Set<String> = [],
                              reordered: Bool = false, holdNext: Bool = false, acknowledgeWhileMuted: Bool? = nil) -> Bool
    {
        let voice = HostVoiceCall(model: model, policy: outsideConsent ? "common-tools-v3" : policy, searches: searches)
        let result = outsideConsent ? LiveCommonToolCatalog.outsideConsentResult(HostVoiceCall.read) : noSave
        let status = outsideConsent ? "outside_consent" : "nothing_to_save"
        defer { voice.stop() }
        var before = 0
        for index in 1 ... count {
            before = voice.toolFrames.count
            let value = varied ? "synthetic statement \(index)" : "synthetic statement"
            let arguments = reordered
                ? (index == 1 ? #"{"query":"synthetic","view":"health_overview"}"# : #"{"view":"health_overview","query":"synthetic"}"#)
                : (outsideConsent ? "{\"query\":\"\(value)\"}" : HostVoiceCall.change(value))
            guard round(voice, index: index, arguments: arguments, result: result,
                        tool: outsideConsent ? HostVoiceCall.read : HostVoiceCall.save) else { return false }
            if index < count, voice.toolFrames.count != before + 2 {
                return false
            }
        }
        let first = output(voice, id: "f1")?["usableTools"] as? [String]
        let offered = (voice.sessionTools["tools"] as? [[String: Any]])?.compactMap { $0["name"] as? String } ?? []
        let named = !offered.isEmpty && searches.isSubset(of: Set(offered)) && first == offered.filter {
            !outsideConsent || $0 == "local-health-context" || LiveCommonToolCatalog.isSave($0)
        }
        let controls = voice.wire.frames.filter { setting($0) != nil }
        guard named, controls.count == 1, let off = controls.first, setting(off) == "none",
              voice.toolFrames.count == before, voice.isConnected
        else {
            print("  stock observation: firstNamed=\(named), updates=\(controls.count), terminalOutputAlreadySent=\(voice.toolFrames.count > before)")
            return false
        }
        var foreign = off
        foreign["event_id"] = "foreign-command"
        acknowledge(voice, command: foreign)
        guard voice.toolFrames.count == before else { return false }
        acknowledge(voice, command: off, choice: "auto")
        guard voice.toolFrames.count == before else { return false }
        acknowledge(voice, command: off, session: "foreign-session")
        guard voice.toolFrames.count == before else { return false }
        acknowledge(voice, command: off)
        guard voice.toolFrames.count == before + 2, output(voice, id: "f\(count)")?["status"] as? String == status,
              output(voice, id: "f\(count)")?["usableTools"] == nil else { return false }
        voice.resume("d", response: "final")
        let on = voice.wire.frames.filter { setting($0) == "auto" }.last
        guard let on else { return false }
        if !holdNext {
            acknowledge(voice, command: on)
        }
        let requests = voice.requested.count
        if finalCallsTool {
            voice.toolCall("d", "forbidden", echo: true)
        }
        voice.complete("d", response: "final", echo: true)
        guard voice.requested.count == requests, output(voice, id: "forbidden") == nil, voice.isConnected else { return false }
        voice.speak()
        if holdNext {
            issueNextQuestion(voice, outsideConsent: outsideConsent)
            guard voice.requested.count == requests else { return false }
            if let acknowledgeWhileMuted {
                return muteHeldQuestion(voice, on: on, acknowledgeWhileMuted: acknowledgeWhileMuted, requests: requests)
            }
            acknowledge(voice, command: on)
            return settleNextQuestion(voice, outsideConsent: outsideConsent)
        }
        return nextQuestion(voice, outsideConsent: outsideConsent)
    }

    /// The real call has received the held delegation but has not admitted it.
    /// Neither receipt order around mute may release its request, even on duplicate.
    private static func muteHeldQuestion(_ voice: HostVoiceCall, on: [String: Any], acknowledgeWhileMuted: Bool, requests: Int) -> Bool {
        let frames = voice.toolFrames
        voice.mute()
        if acknowledgeWhileMuted {
            acknowledge(voice, command: on)
        }
        voice.unmute()
        if !acknowledgeWhileMuted {
            acknowledge(voice, command: on)
        }
        issueNextQuestion(voice, outsideConsent: false)
        guard voice.requested.count == requests, voice.toolFrames == frames else { return false }
        voice.ask("fresh", response: "fresh-response")
        voice.toolCall("fresh", "fresh-read")
        voice.complete("fresh", response: "fresh-response")
        return voice.requested.last?["toolCallId"] == "fresh-read" && voice.settle(read) && voice.isConnected
    }

    private static func noLimitForOrdinaryOutcome() -> Bool {
        let voice = HostVoiceCall()
        defer { voice.stop() }
        for index in 1 ... 3 {
            guard round(voice, index: index, arguments: HostVoiceCall.change("synthetic statement"), result: declined),
                  voice.toolFrames.count == index * 2,
                  Array(voice.toolFrames.suffix(2)) == ["f\(index): \(declined)", "continue"],
                  output(voice, id: "f\(index)") as? [String: String] == ["tool": HostVoiceCall.save, "status": "not_saved"] else { return false }
        }
        return voice.wire.frames.allSatisfy { setting($0) == nil } && voice.isConnected
    }

    private static func nextQuestion(_ voice: HostVoiceCall, outsideConsent: Bool = false) -> Bool {
        issueNextQuestion(voice, outsideConsent: outsideConsent)
        return settleNextQuestion(voice, outsideConsent: outsideConsent)
    }

    private static func issueNextQuestion(_ voice: HostVoiceCall, outsideConsent: Bool) {
        voice.ask("next", response: "next-response")
        voice.toolCall("next", "next-read", outsideConsent ? "local-health-context" : HostVoiceCall.read,
                       arguments: outsideConsent ? #"{"topics":["sleep"],"detail":"summary"}"# : nil)
        voice.complete("next", response: "next-response")
    }

    private static func settleNextQuestion(_ voice: HostVoiceCall, outsideConsent: Bool) -> Bool {
        let result = outsideConsent ? #"{"tool":"local-health-context","items":[],"complete":true,"gaps":[]}"# : read
        return voice.requested.last?["toolCallId"] == "next-read" && voice.settle(result) && voice.isConnected
    }

    private enum Interrupt: String, CaseIterable { case reject, timeout, speech, mute }

    private static func interrupted(_ action: Interrupt) -> Bool {
        let voice = HostVoiceCall()
        defer { voice.stop() }
        for index in 1 ... 2 {
            guard round(voice, index: index, arguments: HostVoiceCall.change("synthetic statement"), result: noSave) else { return false }
        }
        guard let off = voice.wire.frames.last(where: { setting($0) == "none" }),
              let command = off["event_id"] as? String, output(voice, id: "f2") == nil else { return false }
        let continued = voice.toolFrames.filter { $0 == "continue" }.count
        switch action {
        case .reject:
            voice.wire.deliver(["type": "error", "event_id": "update-rejected", "client_event_id": command,
                                "error": ["code": "responses_validation_failed", "message": "synthetic rejection", "client_event_id": command]])
            voice.speak()
        case .timeout:
            // The existing native result-receipt deadline is ten seconds.
            RunLoop.current.run(until: Date().addingTimeInterval(10.25))
            HostVoiceWire.drain()
            voice.speak()
        case .speech: voice.speak()
        case .mute: voice.mute()
        }
        guard let on = voice.wire.frames.last(where: { setting($0) == "auto" }),
              output(voice, id: "f2")?["status"] as? String != "nothing_to_save",
              voice.toolFrames.filter({ $0 == "continue" }).count == continued,
              !voice.wire.closed else { return false }
        // A late none acknowledgement belongs to the abandoned round.
        acknowledge(voice, command: off)
        guard output(voice, id: "f2")?["status"] as? String != "nothing_to_save" else { return false }
        acknowledge(voice, command: on)
        if action == .mute {
            voice.unmute()
        }
        return voice.isConnected && nextQuestion(voice)
    }

    private static func emptyReadIsNotDeclared() -> Bool {
        let voice = HostVoiceCall()
        defer { voice.stop() }
        for index in 1 ... 3 {
            guard round(voice, index: index, arguments: #"{"query":"synthetic"}"#, result: read, tool: HostVoiceCall.read),
                  voice.toolFrames.count == index * 2,
                  Array(voice.toolFrames.suffix(2)) == ["f\(index): \(read)", "continue"],
                  let body = output(voice, id: "f\(index)"), Set(body.keys) == ["tool", "items", "complete"],
                  body["tool"] as? String == HostVoiceCall.read, (body["items"] as? [Any])?.isEmpty == true,
                  body["complete"] as? Bool == true else { return false }
        }
        return voice.wire.frames.allSatisfy { setting($0) == nil } && voice.isConnected
    }

    static func failures() -> Int {
        let checks = [("two identical declared results", limit(2, varied: false)),
                      ("sixteen distinct declared results", limit(16, varied: true)),
                      ("outside-consent read stays private and counts", limit(2, varied: false, outsideConsent: true)),
                      ("reordered JSON arguments are identical", limit(2, varied: false, outsideConsent: true, reordered: true)),
                      ("v5 selected Sol with distinct inputs", limit(16, varied: true, policy: "common-tools-v5", model: "gpt-6-sol", searches: ["public-web-search"])),
                      ("v6 selected Luna with repeated input", limit(2, varied: false, policy: "common-tools-v6", searches: ["public-web-search", "europe-pmc-publication-search"])),
                      ("next delegation waits for restored setting", limit(2, varied: false, holdNext: true)),
                      ("mute cancels held delegation before restored ack", limit(2, varied: false, holdNext: true, acknowledgeWhileMuted: false)),
                      ("restored ack during mute cannot replay held delegation", limit(2, varied: false, holdNext: true, acknowledgeWhileMuted: true)),
                      ("ordinary declined save does not count", noLimitForOrdinaryOutcome()),
                      ("ordinary empty read does not count", emptyReadIsNotDeclared()),
                      ("final response cannot run tools", limit(2, varied: false, finalCallsTool: true))] +
            Interrupt.allCases.map { ("tool setting wait: " + $0.rawValue, interrupted($0)) }
        for (label, passed) in checks {
            print("\(passed ? "PASSED" : "FAILED") Live declared-result: \(label)")
        }
        return checks.filter { !$0.1 }.count
    }
}
