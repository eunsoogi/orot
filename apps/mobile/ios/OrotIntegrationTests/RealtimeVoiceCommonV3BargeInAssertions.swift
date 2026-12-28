import Foundation
@testable import Orot
import XCTest

#if OROT_TESTS && targetEnvironment(simulator)
    extension RealtimeVoiceLifecycleTests {
        @MainActor
        func assertCommonV3MuteCancelsUnsentReadAndOnlyResumedTurnReachesWire() async throws {
            let task = CommonV3HeldSocketTask()
            let socket = RealtimeVoiceSocket(endpoint: RealtimeVoiceSocketEndpoint(networklessTask: { task }))
            let id = "fixture-call"
            let audio = Audio()
            var phase: String?
            let call = RealtimeVoiceCall(audio: audio, socket: socket,
                                         ownership: AudioSessionOwnership(configure: { _, _, _ in }, setActive: { _ in }),
                                         permission: { $0(true) }, foreground: { true }, emit: { event, payload in
                                             if event == "VoiceRealtimeState", payload["callId"] as? String == id {
                                                 phase = payload["phase"] as? String
                                             }
                                         })
            let pins = LiveCommonV3SourcePins()
            let selected = LiveConversationToolsSettingsWitness(backendModel: "gpt-6-luna", credentialEpoch: "fixture",
                                                                generation: "generation", grantID: "generation-model", voiceGeneration: "voice")
            let transport = try XCTUnwrap(LiveCanonicalContextV3Transport(
                call: id, requested: LiveCanonicalContextV3Transport.registration(selected), witness: { selected },
                startupCurrent: { $0 == id }, owns: { [weak call] in call?.ownsManagedV3($0) == true },
                ownsRequest: { [weak call] in call?.managedResponses?.ownsCompleted($0) == true }, sourceTicketCurrent: pins.matches,
            ))
            let output = #"{"tool":"local-health-context","items":[{"evidenceId":"fixture","evidenceRevision":"1","content":"Synthetic"}],"complete":true,"gaps":[]}"#
            var requested: [String] = [], cancelled: [String] = []
            let admission = transport.bridge(pins: pins) { event, body in
                if event == "VoiceRealtimeCommonToolBatch", let item = (body["calls"] as? [[String: String]])?.first,
                   let challenge = item["challengeId"]
                {
                    XCTAssertEqual(try? RealtimeVoiceNativeRegistryAssertions.attest(item, pins: pins), true)
                    requested.append(challenge)
                } else if event == "VoiceRealtimeCommonToolCancelled", let challenge = body["challengeId"] as? String {
                    cancelled.append(challenge)
                }
            }
            defer { try? call.stop(id) }
            call.open(id, model: "gpt-live-1.1", key: "synthetic", language: "auto", managedAdmission: admission) { _ in }
            await task.drainMain()
            XCTAssertEqual(task.frames, ["session.start"])
            try task.receiveMicReceipt()
            await task.drainMain()
            task.push(started())
            await task.drainMain()
            let owner = try LiveResponsesAdmission.Owner(callID: id, sessionID: XCTUnwrap(call.liveSessionID),
                                                         epoch: XCTUnwrap(call.liveSocketEpoch))
            XCTAssertNotNil(transport.acknowledge(owner))

            /// Exercise the same receive pump for provider frames and unmute acknowledgements.
            @MainActor
            func deliver(_ events: [[String: Any]]) async {
                for event in events {
                    task.push(event)
                    await task.drainMain()
                    XCTAssertTrue(task.canReceive, "The same socket must re-arm after each frame")
                }
            }

            let original = commonV3DelegationEvents("first", offset: 5)
            await deliver(original)
            XCTAssertEqual(requested.count, 1)
            let old = try XCTUnwrap(requested.first)
            try call.pause("unowned-call")
            XCTAssertTrue(call.ready)
            XCTAssertEqual(phase, "listening")
            let previousStarts = audio.starts, previousStops = audio.stops
            try call.pause(id)
            XCTAssertEqual(phase, "stopped")
            XCTAssertEqual(audio.stops, previousStops)
            XCTAssertEqual(audio.inputMutes, [true])
            XCTAssertEqual(cancelled, [old])
            XCTAssertFalse(pins.claim(id, old, output))
            XCTAssertEqual(call.id, id)
            XCTAssertEqual(task.frames, ["session.start", "session.input_audio.mute"])

            await deliver(original)
            await deliver(commonV3DelegationEvents("muted", offset: 6))
            XCTAssertEqual(requested, [old])
            try task.receiveMicReceipt()
            await task.drainMain()
            let resumed = expectation(description: "same call resumes after the exact unmute acknowledgement")
            call.resume(id) { result in
                if case .failure = result {
                    XCTFail("Could not resume the same call")
                }
                resumed.fulfill()
            }
            await task.drainMain()
            XCTAssertEqual(task.frames.last, "session.input_audio.unmute")
            try task.receiveMicReceipt()
            await task.drainMain()
            await deliver([["type": "session.input_audio.unmuted", "client_event_id": "foreign"]])
            await deliver(commonV3DelegationEvents("early", offset: 7))
            XCTAssertTrue(call.paused)
            XCTAssertEqual(phase, "stopped")
            XCTAssertEqual(audio.inputMutes, [true])
            XCTAssertEqual(requested, [old])

            try task.push(["type": "session.input_audio.unmuted", "client_event_id": XCTUnwrap(call.liveUnmuteID)])
            await fulfillment(of: [resumed], timeout: 1)
            // Only the matched receipt opens the microphone and publishes listening for this call.
            XCTAssertFalse(call.paused)
            XCTAssertEqual(phase, "listening")
            XCTAssertEqual(audio.starts, previousStarts)
            XCTAssertEqual(audio.inputMutes, [true, false])
            XCTAssertTrue(call.ownsManagedV3(owner))
            // The cancelled read and the calls that arrived while muted each get one short answer.
            for answered in ["function-first", "function-muted", "function-early"] {
                XCTAssertEqual(task.frames.last, answered)
                try task.receiveMicReceipt()
                await task.drainMain()
            }
            XCTAssertEqual(requested, [old])
            XCTAssertFalse(call.ownsManagedV3(.init(callID: id, sessionID: "replacement", epoch: owner.epoch)))
            await deliver(original)
            transport.settleBridge(callId: id, challenge: old, exact: output) { XCTAssertFalse($0) }
            await deliver(commonV3DelegationEvents("next", offset: 10))
            XCTAssertEqual(requested.count, 2)
            let next = try XCTUnwrap(requested.last)
            XCTAssertNotEqual(next, old)
            XCTAssertTrue(pins.claim(id, next, output))
            let settled = expectation(description: "only the new result and continuation receive exact wire receipts")
            transport.settleBridge(callId: id, challenge: next, exact: output) { XCTAssertTrue($0); settled.fulfill() }
            await task.drainMain()
            try task.receiveMicReceipt()
            await task.drainMain()
            try task.receiveMicReceipt()
            await fulfillment(of: [settled], timeout: 1)
            XCTAssertEqual(task.frames, ["session.start", "session.input_audio.mute", "session.input_audio.unmute",
                                         "function-first", "function-muted", "function-early", "function-next", "response.create"])
            try call.pause(id)
            XCTAssertTrue(call.ownsManagedV3(owner))
            var observedPausedClose = false
            try call.stop(id, graceful: true, observedClose: { caption in
                observedPausedClose = true
                XCTAssertNil(caption)
            })
            XCTAssertTrue(observedPausedClose)
            XCTAssertEqual(task.frames.last, "session.input_audio.mute")
            XCTAssertFalse(call.ownsManagedV3(owner))
            XCTAssertFalse(pins.claim(id, next, output))
        }

        @MainActor
        func assertCommonV3BargeInSupersedesUnsentStockReadWithoutClosingCall() async throws {
            for mode in ["control", "exact", "changed", "malformed", "foreign-response", "foreign-delegation", "unknown"] {
                let f = try CommonV3RepeatFixture()
                defer { f.close() }
                let firstRequested = expectation(description: "first finished native delegation, \(mode)")
                f.onRequest = { firstRequested.fulfill() }
                let initial = commonV3DelegationEvents("first", offset: 5)
                initial.forEach(f.submit)
                await fulfillment(of: [firstRequested], timeout: 1)
                let first = try XCTUnwrap(f.challenge)
                f.submit(["type": "session.input_transcript.delta", "event_id": "speech", "start_ms": 10])
                XCTAssertFalse(f.pins.claim(f.owner.callID, first, f.output))
                // Only the short status of the cancelled read leaves, without a continuation.
                await f.task.drainMain()
                XCTAssertEqual(f.task.frames, ["function-first"])
                f.task.completions.removeFirst()(nil)
                await f.task.drainMain()

                var replay = initial[2]
                var event = try XCTUnwrap(replay["event"] as? [String: Any])
                var item = try XCTUnwrap(event["item"] as? [String: Any])
                switch mode {
                case "changed": item["arguments"] = #"{"topics":["sleep"]}"#
                case "malformed": item.removeValue(forKey: "arguments")
                case "foreign-response": replay["response_id"] = "foreign-response"
                case "foreign-delegation": replay["delegation_id"] = "foreign-delegation"
                case "unknown": replay["event_id"] = "unseen-old-item"
                default: break
                }
                event["item"] = item
                replay["event"] = event
                if mode != "control" {
                    f.submit(replay)
                }

                if ["changed", "malformed", "foreign-response", "foreign-delegation"].contains(mode) {
                    f.onRequest = { XCTFail("Conflicting response frame must retire the bridge: \(mode)") }
                    f.delegate("second", offset: 10)
                    XCTAssertEqual(f.challenge, first)
                    XCTAssertEqual(f.task.frames, ["function-first"])
                    continue
                }
                let secondRequested = expectation(description: "second native delegation, \(mode)")
                f.onRequest = { secondRequested.fulfill() }
                f.delegate("second", offset: 10)
                await fulfillment(of: [secondRequested], timeout: 1)
                let second = try XCTUnwrap(f.challenge)
                XCTAssertNotEqual(first, second)
                let settled = expectation(description: "successor exact wire receipt, \(mode)")
                f.settle(second) { XCTAssertTrue($0); settled.fulfill() }
                await f.task.drainMain()
                XCTAssertEqual(f.task.frames, ["function-first", "function-second"])
                f.task.completions.removeFirst()(nil)
                await f.task.drainMain()
                XCTAssertEqual(f.task.frames, ["function-first", "function-second", "response.create"])
                f.task.completions.removeFirst()(nil)
                await fulfillment(of: [settled], timeout: 1)
                XCTAssertTrue(f.task.canReceive)
            }
        }
    }

    /// Produce exact native delegation and response envelopes for the networkless V3 fixtures.
    func commonV3DelegationEvents(_ label: String, offset: Int, function: String? = nil) -> [[String: Any]] {
        let delegation = "delegation-" + label, response = "response-" + label
        let item: [String: Any] = ["type": "function_call", "call_id": function ?? "function-" + label,
                                   "name": "local-health-context", "arguments": "{}"]
        func wrap(_ id: String, _ event: [String: Any]) -> [String: Any] {
            ["type": "response.event", "event_id": label + id, "delegation_id": delegation, "event": event]
        }
        return [
            ["type": "session.delegation.created", "event_id": label + "-delegation", "offset_ms": offset,
             "delegation": ["type": "delegation", "id": delegation, "target": "responses", "response_id": response]],
            wrap("-created", ["type": "response.created", "response": ["id": response]]),
            wrap("-done", ["type": "response.output_item.done", "item": item]),
            wrap("-completed", ["type": "response.completed", "response": ["id": response, "status": "completed"]]),
        ]
    }
#endif

extension RealtimeVoiceNativeRegistryAssertions {
    static func assertPreparedAdmission(_ item: [String: String], pins: LiveCommonV3SourcePins,
                                        owner: LiveResponsesAdmission.Owner, challenge: String, output: String) throws
    {
        XCTAssertFalse(pins.claim(owner.callID, challenge, output))
        let catalog = try preparedCatalog()
        XCTAssertFalse(pins.attest(call: owner.callID, session: owner.sessionID, delegation: "delegation-a",
                                   response: "stale-response", challenge: challenge, function: "function-a", catalog: catalog))
        XCTAssertFalse(pins.attest(call: owner.callID, session: owner.sessionID, delegation: "delegation-a",
                                   response: "response-a", challenge: challenge, function: "function-a", catalog: "[]"))
        XCTAssertTrue(try attest(item, pins: pins))
        XCTAssertFalse(try attest(item, pins: pins))
        XCTAssertFalse(pins.claim("other-call", challenge, output))
        XCTAssertTrue(pins.claim(owner.callID, challenge, output))
        XCTAssertFalse(pins.claim(owner.callID, challenge, output + " "))
    }
}
