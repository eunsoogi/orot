import Foundation
@testable import Orot
import XCTest

#if OROT_TESTS && targetEnvironment(simulator)
    extension RealtimeVoiceLifecycleTests {
        @MainActor
        func testV3BatchContinuationRequiresAllOwnedWireReceipts() async throws {
            for mode in ["success", "first-failed", "second-failed", "continuation-failed", "partial", "stop", "replaced"] {
                let wire = V3BatchFixtureWire()
                let socket = RealtimeVoiceSocket(endpoint: RealtimeVoiceSocketEndpoint(networklessTask: { wire }))
                let owner = LiveResponsesAdmission.Owner(callID: "fixture-call", sessionID: "fixture-session", epoch: UUID())
                let selected = LiveConversationToolsSettingsWitness(backendModel: "gpt-6-luna", credentialEpoch: "synthetic-account",
                                                                    generation: "synthetic-grant", grantID: "synthetic-grant-model", voiceGeneration: "synthetic-voice")
                var bridge: LiveResponsesToolBridge?
                var approvals: [String] = [], executed: [String] = []
                var active = true, currentSource = true, releases = 0
                let queued = expectation(description: "the observed V3 response authorized a native batch")
                let transport = try XCTUnwrap(LiveCanonicalContextV3Transport(
                    call: owner.callID, requested: LiveCanonicalContextV3Transport.registration(selected), witness: { selected },
                    startupCurrent: { $0 == owner.callID && active }, owns: { $0 == owner && active },
                    ownsRequest: { bridge?.ownsCompleted($0) == true }, sourceTicketCurrent: { _, _ in false },
                ))
                let base = transport.bridge(pins: LiveCommonV3SourcePins()) { _, _ in XCTFail("No production bridge tool event") }
                var admission = LiveResponsesAdmission(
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
                admission.useFixtureBatch(owner: owner, mode: "owned", currentRecipient: { recipient },
                                          sourceCurrent: { currentSource }, release: { releases += 1 })
                let registry = try XCTUnwrap(LiveNativeToolRegistry(admission: admission))
                XCTAssertNotNil(registry.configuration(for: admission))
                bridge = LiveResponsesToolBridge(admission: admission, registry: registry, sendBatch: {
                    let accepted = socket.sendTicketedToolBatch($0)
                    queued.fulfill()
                    return accepted
                }, discard: { _ = socket.discardManagedToolFrames() })
                defer { bridge?.retire(); bridge = nil; socket.close() }
                socket.failed = { [weak socket] in socket?.close() }
                socket.received = { event in
                    bridge?.receive(event, owner: owner, current: { active }) { _, _, _ in
                        XCTFail("A V3 batch cannot use single-result settlement")
                    }
                }
                XCTAssertTrue(socket.admitResponsesTransport(admission.backendAllowed))
                socket.open(model: "gpt-live-1.1", key: "synthetic")
                XCTAssertNotNil(transport.acknowledge(owner))

                var events = managedEvents()
                var second = events[2], nested = try XCTUnwrap(second["event"] as? [String: Any])
                var item = try XCTUnwrap(nested["item"] as? [String: Any])
                item["call_id"] = "function-b"; nested["item"] = item
                second["event"] = nested; second["event_id"] = "second-function"
                events.insert(second, at: events.count - 1)
                events.forEach { socket.received?($0) }
                await fulfillment(of: [queued], timeout: 1)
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
                if ["success", "second-failed", "continuation-failed"].contains(mode) {
                    XCTAssertEqual(wire.types, ["response.item.create", "response.item.create"])
                    try await wire.complete(1, fails: mode == "second-failed")
                }
                if ["success", "continuation-failed"].contains(mode) {
                    XCTAssertEqual(wire.types, ["response.item.create", "response.item.create", "response.create"])
                    let command = try XCTUnwrap(wire.frames.last?["event_id"] as? String)
                    let successor: [String: Any] = ["type": "response.event", "event_id": "successor",
                                                    "delegation_id": "delegation-a", "client_event_id": command,
                                                    "event": ["type": "response.created", "response": ["id": "response-b"]]]
                    try await wire.deliver(successor)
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
                    try await wire.deliver(["type": "response.event", "event_id": "successor-tool",
                                            "delegation_id": "delegation-a", "client_event_id": command,
                                            "event": ["type": "response.output_item.done", "item": [
                                                "type": "function_call", "name": "local-health-context", "call_id": "function-c", "arguments": "{}",
                                            ]]])
                    try await wire.deliver(["type": "response.event", "event_id": "successor-ended",
                                            "delegation_id": "delegation-a", "client_event_id": command,
                                            "event": ["type": "response.completed", "response": ["id": "response-b", "status": "completed"]]])
                    XCTAssertEqual(approvals, ["response-a", "response-b"])
                } else {
                    XCTAssertFalse(wire.types.contains("response.create"))
                }
                events.forEach { socket.received?($0) }
                try await wire.complete(0)
                XCTAssertEqual(executed, ["function-a", "function-b"])
                XCTAssertEqual(releases, 2)
            }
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

        @MainActor
        func deliver(_ frame: [String: Any]) async throws {
            try XCTUnwrap(input)(.success(.data(JSONSerialization.data(withJSONObject: frame))))
            await drain()
        }

        @MainActor
        private func drain() async {
            await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
                DispatchQueue.main.async { continuation.resume() }
            }
        }
    }
#endif
