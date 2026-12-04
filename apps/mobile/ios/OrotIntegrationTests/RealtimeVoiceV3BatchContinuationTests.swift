import Foundation
@testable import Orot
import XCTest

#if OROT_TESTS && targetEnvironment(simulator)
    extension RealtimeVoiceLifecycleTests {
        @MainActor
        func testV3BatchContinuationRequiresAllOwnedWireReceipts() async throws {
            let rejected = ["missing-announcement", "missing-done", "output-gap", "duplicate-output", "conflicting-replay",
                            "foreign-output", "foreign-terminal", "cancel-before-close", "replace-before-close", "no-terminal-call-list"]
            for mode in ["success", "conflicting-continuation-replay", "first-failed", "second-failed", "continuation-failed", "partial", "stop", "replaced"] + rejected {
                let wire = V3BatchFixtureWire(), replacement = V3BatchFixtureWire()
                var replaceSocket = false
                let socket = RealtimeVoiceSocket(endpoint: RealtimeVoiceSocketEndpoint(networklessTask: { replaceSocket ? replacement : wire }))
                let owner = LiveResponsesAdmission.Owner(callID: "fixture-call", sessionID: "fixture-session", epoch: UUID())
                let selected = LiveConversationToolsSettingsWitness(backendModel: "gpt-6-luna", credentialEpoch: "synthetic-account",
                                                                    generation: "synthetic-grant", grantID: "synthetic-grant-model", voiceGeneration: "synthetic-voice")
                var bridge: LiveResponsesToolBridge?
                var approvals: [String] = [], executed: [String] = []; var decoded: [[String: Any]] = []
                var active = true, currentSource = true, releases = 0
                let queued = rejected.contains(mode) ? nil : expectation(description: "the observed V3 response authorized a native batch")
                let transport = try XCTUnwrap(LiveCanonicalContextV3Transport(
                    call: owner.callID, requested: LiveCanonicalContextV3Transport.registration(selected), witness: { selected },
                    startupCurrent: { $0 == owner.callID && active }, owns: { $0 == owner && active },
                    ownsRequest: { bridge?.ownsCompleted($0) == true }, sourceTicketCurrent: { _, _ in false },
                ))
                let base = transport.bridge(pins: LiveCommonV3SourcePins()) { _, _ in XCTFail("No production bridge tool event") }
                var admission = mode == "no-terminal-call-list" ? base : LiveResponsesAdmission(
                    backendModel: base.backendModel, functionName: base.functionName, backendAllowed: base.backendAllowed,
                    mayRun: base.mayRun, approve: { requests, finish in
                        let response = requests[0].responseID
                        approvals.append(response)
                        finish(response == "response-a")
                        return {}
                    },
                    execute: { request, finish in
                        executed.append(request.functionID)
                        finish("synthetic-" + request.functionID)
                        return {}
                    },
                    mayDisclose: { request, output in active && output == "synthetic-" + request.functionID },
                    dispatchTicket: base.dispatchTicket, retireDispatch: base.retireDispatch,
                    canonicalConfiguration: base.canonicalConfiguration, serialV3: base.serialV3,
                )
                let recipient = LiveNativeResultBatch.Recipient(provider: "openai-live-responses", model: selected.backendModel,
                                                                accountEpoch: selected.credentialEpoch, grantGeneration: selected.generation)
                if mode != "no-terminal-call-list" {
                    admission.useFixtureBatch(owner: owner, mode: "owned", currentRecipient: { recipient },
                                              sourceCurrent: { currentSource }, release: { releases += 1 })
                }
                let registry = try XCTUnwrap(LiveNativeToolRegistry(admission: admission))
                XCTAssertNotNil(registry.configuration(for: admission))
                bridge = LiveResponsesToolBridge(admission: admission, registry: registry, sendBatch: {
                    let accepted = socket.sendTicketedToolBatch($0)
                    queued?.fulfill()
                    return accepted
                }, discard: { _ = socket.discardManagedToolFrames() })
                defer { bridge?.retire(); bridge = nil; socket.close() }
                socket.failed = { [weak socket] in socket?.close() }
                socket.received = { event in
                    decoded.append(event)
                    bridge?.receive(event, owner: owner, current: { active }) { _, _, _ in
                        XCTFail("A V3 batch cannot use single-result settlement")
                    }
                }
                XCTAssertTrue(socket.admitResponsesTransport(admission.backendAllowed))
                socket.open(model: "gpt-live-1.1", key: "synthetic")
                XCTAssertNotNil(transport.acknowledge(owner))

                let events = try indexedResponseEvents(mode)
                for event in events where (event["event_id"] as? String)?.hasSuffix("-function-tail") != true {
                    if let nested = event["event"] as? [String: Any], nested["type"] as? String == "response.completed" {
                        if mode == "cancel-before-close" {
                            bridge?.retire()
                        }
                        if mode == "replace-before-close" {
                            let late = try wire.heldDelivery(event)
                            socket.close()
                            replaceSocket = true
                            socket.open(model: "gpt-live-1.1", key: "synthetic")
                            late()
                            await wire.drain()
                            XCTAssertTrue(replacement.frames.isEmpty)
                            continue
                        }
                    }
                    try await wire.deliver(event)
                }
                if rejected.contains(mode) {
                    XCTAssertTrue(approvals.isEmpty && executed.isEmpty && wire.frames.isEmpty, mode)
                    try assertRejectedV3Batch(mode: mode, generated: events, decoded: decoded, releases: releases, hasProof: base.batchProof != nil)
                    continue
                }
                try await fulfillment(of: [XCTUnwrap(queued)], timeout: 1)
                XCTAssertEqual(executed, ["function-a", "function-b"])
                XCTAssertEqual(wire.types, ["response.item.create"])
                if mode == "partial" {
                    currentSource = false
                }
                if mode == "replaced" {
                    active = false
                }
                if mode == "stop" {
                    active = false; bridge?.retire()
                }
                try await wire.complete(0, fails: mode == "first-failed")
                if ["success", "conflicting-continuation-replay", "second-failed", "continuation-failed"].contains(mode) {
                    XCTAssertEqual(wire.types, ["response.item.create", "response.item.create"])
                    try await wire.complete(1, fails: mode == "second-failed")
                }
                if ["success", "conflicting-continuation-replay", "continuation-failed"].contains(mode) {
                    XCTAssertEqual(wire.types, ["response.item.create", "response.item.create", "response.create"])
                    let command = try XCTUnwrap(wire.frames.last?["event_id"] as? String)
                    let successor: [String: Any] = ["type": "response.event", "event_id": "successor",
                                                    "delegation_id": "delegation-a", "client_event_id": command,
                                                    "event": ["type": "response.created", "response": ["id": "response-b"]]]
                    try await wire.deliver(successor)
                    try await wire.deliver(indexedOutput("added", index: 0, function: "function-c", response: "response-b", echo: command))
                    XCTAssertEqual(releases, 0)
                    try await wire.complete(2, fails: mode == "continuation-failed")
                    if mode == "continuation-failed" {
                        XCTAssertEqual(approvals, ["response-a"])
                        XCTAssertEqual(releases, 2)
                        try await wire.complete(2)
                        XCTAssertEqual(approvals, ["response-a"])
                        XCTAssertEqual(wire.types.count, 3)
                        continue
                    }
                    let done = indexedOutput("done", index: 0, function: "function-c", response: "response-b", echo: command)
                    try await wire.deliver(done)
                    let conflicts = mode == "conflicting-continuation-replay"
                    var replay = done
                    replay["client_event_id"] = conflicts ? command + "-different" : command
                    try await wire.deliver(replay)
                    try await wire.deliver(["type": "response.event", "event_id": "successor-ended",
                                            "delegation_id": "delegation-a", "client_event_id": command,
                                            "event": ["type": "response.completed", "response": ["id": "response-b", "status": "completed"]]])
                    XCTAssertEqual(approvals, conflicts ? ["response-a"] : ["response-a", "response-b"])
                    if conflicts {
                        XCTAssertEqual(executed, ["function-a", "function-b"])
                        XCTAssertEqual(wire.types.count, 3)
                    }
                } else {
                    XCTAssertFalse(wire.types.contains("response.create"))
                }
                events.forEach { socket.received?($0) }
                try await wire.complete(0)
                XCTAssertEqual(executed, ["function-a", "function-b"])
                XCTAssertEqual(releases, 2)
            }
        }

        private func indexedResponseEvents(_ mode: String) throws -> [[String: Any]] {
            let base = managedEvents()
            var events = Array(base.prefix(2))
            let secondIndex = mode == "output-gap" ? 2 : 1
            events.append(indexedOutput("added", index: 0, function: "function-a"))
            if mode != "missing-announcement" {
                events.append(indexedOutput("added", index: secondIndex, function: "function-b"))
            }
            if mode != "missing-done" {
                events.append(indexedOutput("done", index: secondIndex, function: "function-b",
                                            response: mode == "foreign-output" ? "foreign-response" : "response-a"))
            }
            let first = indexedOutput("done", index: 0, function: "function-a")
            events.append(first)
            var duplicate = first
            if mode == "duplicate-output" {
                duplicate["event_id"] = "duplicate"
            }
            if mode == "conflicting-replay" {
                var payload = try XCTUnwrap(first["event"] as? [String: Any])
                payload["output_index"] = 2
                duplicate["event"] = payload
            }
            events.append(duplicate)
            var terminal = try XCTUnwrap(base.last)
            if ["foreign-terminal", "no-terminal-call-list"].contains(mode) {
                let response = mode == "foreign-terminal" ? "foreign-response" : "response-a"
                terminal["event"] = ["type": "response.completed", "response": ["id": response, "status": "completed", "output": [] as [String]]]
                events += ["added", "done"].map { indexedOutput($0, index: 2, function: "function-tail") }
            }
            events.append(terminal)
            return events
        }

        private func indexedOutput(_ phase: String, index: Int, function: String, response: String = "response-a",
                                   echo: String? = nil) -> [String: Any]
        {
            let item = ["id": "item-" + function, "type": "function_call", "call_id": function,
                        "name": "local-health-context", "arguments": "{}"]
            var envelope: [String: Any] = ["type": "response.event", "delegation_id": "delegation-a",
                                           "event_id": phase + "-" + function,
                                           "event": ["type": "response.output_item." + phase,
                                                     "response_id": response, "output_index": index, "item": item]]
            envelope["client_event_id"] = echo
            return envelope
        }
    }

    private final class V3BatchFixtureWire: RealtimeVoiceSocketTask {
        var frames: [[String: Any]] = []
        private var callbacks: [@Sendable (Error?) -> Void] = []
        private var input: (@Sendable (Result<URLSessionWebSocketTask.Message, Error>) -> Void)?
        var types: [String] {
            frames.compactMap { $0["type"] as? String }
        }

        func resume() {}

        func send(_ message: URLSessionWebSocketTask.Message, completionHandler: @escaping @Sendable (Error?) -> Void) {
            frames.append(RealtimeVoiceSocket.decodeSocketEvent(message) ?? [:])
            callbacks.append(completionHandler)
        }

        func receive(completionHandler: @escaping @Sendable (Result<URLSessionWebSocketTask.Message, Error>) -> Void) {
            input = completionHandler
        }

        func cancel(with _: URLSessionWebSocketTask.CloseCode, reason _: Data?) {
            input = nil
        }

        @MainActor
        func complete(_ index: Int, fails: Bool = false) async throws {
            let callback = try XCTUnwrap(callbacks.indices.contains(index) ? callbacks[index] : nil)
            callback(fails ? URLError(.networkConnectionLost) : nil)
            await drain()
        }

        func heldDelivery(_ frame: [String: Any]) throws -> () -> Void {
            let callback = try XCTUnwrap(input)
            let bytes = try JSONSerialization.data(withJSONObject: frame)
            return { callback(.success(.data(bytes))) }
        }

        @MainActor
        func deliver(_ frame: [String: Any]) async throws {
            try heldDelivery(frame)()
            await drain()
        }

        @MainActor
        func drain() async {
            await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
                DispatchQueue.main.async { continuation.resume() }
            }
        }
    }
#endif
