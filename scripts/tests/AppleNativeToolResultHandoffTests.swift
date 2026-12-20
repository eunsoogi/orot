import Foundation
import XCTest
#if canImport(Orot)
    @testable import Orot
#elseif OROT_HOST_SWIFT_TESTS
    @testable import NativeSwiftRegressions
#endif

private final class MockToolSession: Sendable {
    let callback = AppleNativeToolCallback()

    func bind(_ generation: AppleNativeToolGeneration, instructions: String = "synthetic",
              names: [String] = ["search", "nominate"], reusable: Bool = true) throws -> MockToolSession
    {
        callback.bind(generation)
        return try AppleNativeToolHandoff.bind(
            generation: generation, instructions: instructions, definitions: names.map { ["name": $0] },
            callback: callback, canResume: { _ in reusable },
        ) { self }
    }
}

/// Inject the SDK output boundary. Any code reached after the hook represents tokens
/// the SDK would spend on an answer the common runtime would discard.
extension AppleNativeToolLifecycleTests {
    private func resultRequest(_ response: [String: Any], result: [String: Any] = ["evidenceIds": ["new-id"]]) throws -> [String: Any] {
        XCTAssertEqual(response["finishReason"] as? String, "tool_calls")
        let calls = try XCTUnwrap(response["toolCalls"] as? [[String: Any]])
        XCTAssertEqual(calls.count, 1)
        let id = try XCTUnwrap(calls.first?["id"] as? String)
        return ["nativeToolCalls": calls, "nativeToolResults": [["toolCallId": id, "result": result]]]
    }

    private func lookup(_ registry: AppleNativeToolRegistry, session: MockToolSession?) async throws -> [String: Any] {
        let response = try await registry.run(["nativeToolChoice": "auto"], requestId: "lookup") { generation in
            if let session {
                let bound = try session.bind(generation)
                XCTAssertTrue(bound === session)
            }
            let result = try await generation.invoke(name: "search", arguments: [:])
            XCTAssertEqual(result, #"{"evidenceIds":["new-id"]}"#)
            try generation.didReturnToolOutput()
            XCTFail("Automatic mode must stop before writing answer text")
            return ["text": "discarded"]
        }
        return try resultRequest(response)
    }

    func testAutomaticResultStopsBeforeTextAndRebindsToolsForTheNextCall() async throws {
        let registry = AppleNativeToolRegistry()
        let session = MockToolSession()
        let request = try await lookup(registry, session: session)
        let original = try XCTUnwrap(session.callback.generation)
        let response = try await registry.run(request, requestId: "sidecar") { generation in
            let bound = try MockToolSession().bind(generation)
            XCTAssertTrue(bound === session)
            XCTAssertFalse(original.hasInvokedTool())
            let current = try XCTUnwrap(bound.callback.generation)
            XCTAssertTrue(current === generation)
            let receipt = try await current.invoke(name: "nominate", arguments: [:])
            XCTAssertEqual(receipt, #"{"status":"staged"}"#)
            try current.didReturnToolOutput()
            XCTFail("A host-sidecar receipt must not drain an answer")
            return [:]
        }
        let receipt = try resultRequest(response, result: ["status": "staged"])
        let answer = try await registry.run(receipt, requestId: "answer") { generation in
            let bound = try MockToolSession().bind(generation)
            XCTAssertTrue(bound === session)
            XCTAssertTrue(bound.callback.generation === generation)
            XCTAssertTrue(generation.permitsSnapshot())
            return ["text": "answer"]
        }
        XCTAssertEqual(answer["text"] as? String, "answer")
        _ = try await registry.run([:], requestId: "unrelated") { generation in
            let bound = try MockToolSession().bind(generation)
            XCTAssertFalse(bound === session)
            return [:]
        }
    }

    func testParallelAndLateProposalsDoNotPublishOrStopTheWaitingCallback() async throws {
        let generation = AppleNativeToolGeneration(requestId: "lookup", stopAfterResult: true, onTermination: {})
        let response = try await generation.start {
            let result = try await generation.invoke(name: "search", arguments: [:])
            XCTAssertEqual(result, "{}")
            let late = try await generation.invoke(name: "other", arguments: [:])
            XCTAssertTrue(late.contains("not_executed"))
            try generation.didReturnToolOutput()
            XCTFail("Unexpected answer")
            return [:]
        }
        let parallel = try await generation.invoke(name: "other", arguments: [:])
        XCTAssertTrue(parallel.contains("not_executed"))
        try generation.didReturnToolOutput()
        let call = try XCTUnwrap((response["toolCalls"] as? [[String: Any]])?.first)
        try await generation.consume(call: call, result: [:])
        XCTAssertFalse(generation.hasInvokedTool())
    }

    func testFreshLookupStillConsumesCallbackAndStopsOriginalBeforeAnswerText() async throws {
        let registry = AppleNativeToolRegistry()
        let prior = MockToolSession()
        var request = try await lookup(registry, session: prior)
        request["freshLookupSession"] = true
        let original = try XCTUnwrap(prior.callback.generation)
        _ = try await registry.run(request, requestId: "fresh-answer") { generation in
            XCTAssertFalse(original.hasInvokedTool())
            let next = MockToolSession()
            let bound = try next.bind(generation)
            XCTAssertTrue(bound === next)
            XCTAssertTrue(bound.callback.generation === generation)
            return ["text": "answer"]
        }
    }

    func testFreshSessionWhenPrefixChangesHistoryWouldNotFitOrSessionIsMissing() async throws {
        for reason in ["instructions", "tool-order", "history", "missing", "no-tools"] {
            let registry = AppleNativeToolRegistry()
            let previous = MockToolSession()
            let request = try await lookup(registry, session: reason == "missing" ? nil : previous)
            _ = try await registry.run(request, requestId: "answer") { generation in
                let next = MockToolSession()
                let tools = reason == "tool-order" ? ["nominate", "search"] : ["search", "nominate"]
                let bound = try next.bind(generation, instructions: reason == "instructions" ? "changed" : "synthetic",
                                          names: reason == "no-tools" ? [] : tools, reusable: reason != "history")
                XCTAssertTrue(bound === next, reason)
                XCTAssertTrue(bound.callback.generation === generation)
                return [:]
            }
        }
    }

    func testRequiredAcknowledgementAndPrivateCloudStillDrainBeforeFreshSession() async throws {
        for route in [["nativeToolChoice": "required"], ["modelRoute": "private-cloud-compute"]] {
            let registry = AppleNativeToolRegistry()
            let previous = MockToolSession()
            let drained = expectation(description: "Original SDK response completed")
            let first = try await registry.run(route, requestId: "lookup") { generation in
                XCTAssertFalse(generation.stopAfterResult)
                _ = try previous.bind(generation)
                _ = try await generation.invoke(name: "search", arguments: [:])
                try generation.didReturnToolOutput()
                drained.fulfill()
                return ["text": #"{"acknowledged":true}"#]
            }
            var request = try resultRequest(first)
            request["modelRoute"] = route["modelRoute"]
            _ = try await registry.run(request, requestId: "answer") { generation in
                let session = try MockToolSession().bind(generation)
                XCTAssertFalse(session === previous)
                return [:]
            }
            await fulfillment(of: [drained], timeout: 2)
        }
    }

    func testCallerCancellationWhileReturningTheResultDoesNotStartAnAnswer() async throws {
        let registry = AppleNativeToolRegistry()
        let delivered = expectation(description: "Result reached the suspended callback")
        let ended = expectation(description: "Cancelled producer released")
        let (stream, gate) = AsyncStream<Void>.makeStream()
        defer { gate.finish() }
        let response = try await registry.run([:], requestId: "lookup") { generation in
            defer { ended.fulfill() }
            _ = try MockToolSession().bind(generation)
            _ = try await generation.invoke(name: "search", arguments: [:])
            delivered.fulfill()
            for await _ in stream {}
            try generation.didReturnToolOutput()
            XCTFail("A cancelled producer wrote text")
            return [:]
        }
        let next = try resultRequest(response)
        let transfer = Task {
            try await registry.run(next, requestId: "answer") { _ in
                XCTFail("Caller cancellation transferred the session")
                return [:]
            }
        }
        await fulfillment(of: [delivered], timeout: 2)
        transfer.cancel()
        do {
            _ = try await transfer.value
            XCTFail("Caller cancellation was treated as the normal output stop")
        } catch is CancellationError {}
        await fulfillment(of: [ended], timeout: 2)
    }

    func testCancellationDuringReusedSessionEndsTheContinuation() async throws {
        let registry = AppleNativeToolRegistry()
        let previous = MockToolSession()
        let request = try await lookup(registry, session: previous)
        let started = expectation(description: "Answer started")
        let ended = expectation(description: "SDK producer exited")
        let (stream, gate) = AsyncStream<Void>.makeStream()
        defer { gate.finish() }
        let answer = Task {
            try await registry.run(request, requestId: "answer") { generation in
                defer { ended.fulfill() }
                let bound = try MockToolSession().bind(generation)
                XCTAssertTrue(bound === previous)
                started.fulfill()
                for await _ in stream {}
                try Task.checkCancellation()
                XCTFail("Cancelled answer returned text")
                return [:]
            }
        }
        await fulfillment(of: [started], timeout: 2)
        registry.cancel("answer")
        do {
            _ = try await answer.value
            XCTFail("Cancellation was swallowed")
        } catch is CancellationError {}
        await fulfillment(of: [ended], timeout: 2)
        do {
            _ = try await registry.run(request, requestId: "duplicate") { _ in XCTFail(); return [:] }
            XCTFail("A cancelled continuation must not replay the result")
        } catch {
            XCTAssertTrue(error.localizedDescription.contains("No pending native callback"))
        }
    }

    func testExactRetirementWaitsForTheOriginalRequiredLocalProducer() async throws {
        let registry = AppleNativeToolRegistry()
        defer { registry.cancelAll() }
        let ended = expectation(description: "Original native producer exited")
        let reply = try await registry.run(["nativeToolChoice": "required"], requestId: "owned") { generation in
            defer { ended.fulfill() }
            _ = try await generation.invoke(name: "search", arguments: [:])
            XCTFail("Retirement must not deliver tool output or start an answer")
            return [:]
        }
        let calls = try XCTUnwrap(reply["toolCalls"] as? [[String: Any]])
        let call = try XCTUnwrap(calls.first?["id"] as? String)
        let foreign = await registry.retireAndWait("foreign", callId: call)
        XCTAssertEqual(foreign, "unverified")
        let wrongCall = await registry.retireAndWait("owned", callId: "wrong")
        XCTAssertEqual(wrongCall, "unverified")
        let exact = await registry.retireAndWait("owned", callId: call)
        XCTAssertEqual(exact, "drained")
        await fulfillment(of: [ended], timeout: 2)
        let duplicate = await registry.retireAndWait("owned", callId: call)
        XCTAssertEqual(duplicate, "unverified")
    }
}
