import Foundation
import XCTest
#if canImport(Orot)
    @testable import Orot
#elseif OROT_HOST_SWIFT_TESTS
    @testable import NativeSwiftRegressions
#endif

#if OROT_HOST_SWIFT_TESTS
    /// The host has no XCTest invocation-based iOS fail-fast infrastructure.
    typealias AppleNativeToolLifecycleTestCase = XCTestCase
#else
    typealias AppleNativeToolLifecycleTestCase = OrotFailFastTestCase
#endif

/// Exercises callback ownership with injected producers, not the Foundation Models SDK.
final class AppleNativeToolLifecycleTests: AppleNativeToolLifecycleTestCase {
    func testDailyCallbackCannotCrossRunOrProtectionChange() async throws {
        for next in ["other", "daily"] {
            let registry = AppleNativeToolRegistry()
            var epoch = "1"
            let first = try await registry.run(["dailyOwner": "daily", "dailyProtection": epoch], requestId: "offer", protectionEpoch: { epoch }) { generation in
                _ = try await generation.invoke(name: "local-medical-documents", arguments: ["index": 0])
                XCTFail("Retired producer received a result"); return [:]
            }
            let call = try XCTUnwrap((first["toolCalls"] as? [[String: Any]])?.first)
            epoch = next == "daily" ? "3" : "1"
            do {
                _ = try await registry.run(["dailyOwner": next, "dailyProtection": epoch, "nativeToolCalls": [call],
                                            "nativeToolResults": [["toolCallId": XCTUnwrap(call["id"]), "result": "synthetic"]]],
                                           requestId: "result", protectionEpoch: { epoch }) { _ in XCTFail(); return [:] }
                XCTFail("Unexpected continuation")
            } catch {}
        }
    }

    func testCallbackResultDrainsBeforeFreshGeneration() async throws {
        let registry = AppleNativeToolRegistry()
        let first = try await registry.run([:], requestId: "first") { generation in
            let result = try await generation.invoke(name: "search", arguments: ["query": "synthetic"])
            XCTAssertEqual(result, "{\"sourceIds\":[\"source-1\"]}")
            return ["text": "obsolete acknowledgement"]
        }
        XCTAssertEqual(first["finishReason"] as? String, "tool_calls")
        let call = try XCTUnwrap((first["toolCalls"] as? [[String: Any]])?.first)
        let id = try XCTUnwrap(call["id"] as? String)
        XCTAssertTrue(id.contains("-bridge-tool-"))
        let updated: [String: Any] = ["nativeToolCalls": [call], "nativeToolResults": [
            ["toolCallId": id, "result": ["sourceIds": ["source-1"]]],
        ]]
        let second = try await registry.run(updated, requestId: "second") { _ in
            ["text": "fresh answer", "structuredOutput": ["sourceIds": ["source-1"]]]
        }
        XCTAssertEqual(second["text"] as? String, "fresh answer")
        do {
            _ = try await registry.run(updated, requestId: "duplicate") { _ in
                XCTFail("A consumed tool result cannot start another generation"); return [:]
            }
            XCTFail("Expected duplicate rejection")
        } catch {}
    }

    func testPrivateCloudToolResultResumesOnlyItsMatchingProducer() async throws {
        let registry = AppleNativeToolRegistry()
        let response = try await registry.run(["modelRoute": "private-cloud-compute"], requestId: "pcc-first") { generation in
            let result = try await generation.invoke(name: "search", arguments: [:])
            XCTAssertEqual(result, "{\"sourceIds\":[\"synthetic-source\"]}")
            return ["text": "acknowledged"]
        }
        let call = try XCTUnwrap((response["toolCalls"] as? [[String: Any]])?.first)
        let id = try XCTUnwrap(call["id"] as? String)
        let next = try await registry.run([
            "modelRoute": "private-cloud-compute", "nativeToolCalls": [call],
            "nativeToolResults": [["toolCallId": id, "result": ["sourceIds": ["synthetic-source"]]]],
        ], requestId: "pcc-next") { _ in ["text": "fresh PCC answer"] }
        XCTAssertEqual(next["text"] as? String, "fresh PCC answer")
    }

    func testToolResultsCannotCrossModelRoutes() async throws {
        // Synthetic producers prove ownership only, not PCC inference or entitlement access.
        for (original, incoming) in [("on-device", "private-cloud-compute"), ("private-cloud-compute", "on-device")] {
            let registry = AppleNativeToolRegistry()
            let response = try await registry.run(["modelRoute": original], requestId: original) { generation in
                _ = try await generation.invoke(name: "search", arguments: [:])
                XCTFail("A different model must not receive the callback result")
                return [:]
            }
            let call = try XCTUnwrap((response["toolCalls"] as? [[String: Any]])?.first)
            let id = try XCTUnwrap(call["id"] as? String)
            do {
                _ = try await registry.run(["modelRoute": incoming, "nativeToolCalls": [call], "nativeToolResults": [
                    ["toolCallId": id, "result": ["synthetic": true]],
                ]], requestId: incoming) { _ in
                    XCTFail("A mismatched route must not start another generation"); return [:]
                }
                XCTFail("Expected model ownership rejection")
            } catch {
                XCTAssertTrue(error.localizedDescription.contains("model route"))
            }
            registry.cancelAll()
        }
    }

    func testCancellationReleasesWaitingCallback() async throws {
        let registry = AppleNativeToolRegistry()
        let first = try await registry.run([:], requestId: "cancelled") { generation in
            _ = try await generation.invoke(name: "search", arguments: [:])
            XCTFail("Cancelled callback must not receive a result")
            return [:]
        }
        XCTAssertEqual(first["finishReason"] as? String, "tool_calls")
        registry.cancel("cancelled")
        registry.cancel("cancelled")
    }

    func testDrainFailureDoesNotStartFreshGeneration() async throws {
        let registry = AppleNativeToolRegistry()
        let first = try await registry.run([:], requestId: "error") { generation in
            _ = try await generation.invoke(name: "search", arguments: [:])
            throw AppleNativeToolGeneration.failure("Synthetic SDK failure after result")
        }
        let call = try XCTUnwrap((first["toolCalls"] as? [[String: Any]])?.first)
        let id = try XCTUnwrap(call["id"] as? String)
        do {
            _ = try await registry.run(["nativeToolCalls": [call], "nativeToolResults": [
                ["toolCallId": id, "result": [:]],
            ]], requestId: "fresh") { _ in XCTFail("Drain errors cannot be swallowed"); return [:] }
            XCTFail("Expected drain failure")
        } catch {
            XCTAssertTrue(error.localizedDescription.contains("Synthetic SDK failure"))
        }
    }

    func testSecondCallbackDuringDrainIsRejected() async throws {
        let generation = AppleNativeToolGeneration(requestId: "extra", onTermination: {})
        let response = try await generation.start {
            _ = try await generation.invoke(name: "search", arguments: [:])
            let rejected = try await generation.invoke(name: "search", arguments: [:])
            XCTAssertTrue(rejected.contains("not_executed"))
            return [:]
        }
        let call = try XCTUnwrap((response["toolCalls"] as? [[String: Any]])?.first)
        // Refusing an extra SDK proposal must not cancel the accepted call or prevent draining.
        try await generation.consume(call: call, result: [:])
        XCTAssertEqual((response["toolCalls"] as? [[String: Any]])?.count, 1)
    }

    func testCancellationDuringDrainReleasesTheNextRequest() async throws {
        let enteredDrain = expectation(description: "Tool result returned to producer")
        let generation = AppleNativeToolGeneration(requestId: "drain-cancel", onTermination: {})
        let response = try await generation.start {
            _ = try await generation.invoke(name: "search", arguments: [:])
            enteredDrain.fulfill()
            try await Task.sleep(nanoseconds: 30_000_000_000)
            return [:]
        }
        let call = try XCTUnwrap((response["toolCalls"] as? [[String: Any]])?.first)
        let drain = Task { _ = try await generation.consume(call: call, result: [:]) }
        await fulfillment(of: [enteredDrain], timeout: 1)
        XCTAssertFalse(generation.permitsSnapshot())
        generation.cancel()
        do { try await drain.value; XCTFail("Cancelled drain must fail") }
        catch { XCTAssertTrue(error is CancellationError) }
    }

    func testWatchdogReleasesAnOrphanedCallback() async throws {
        let ended = expectation(description: "Native watchdog terminated")
        let generation = AppleNativeToolGeneration(requestId: "orphan", timeoutSeconds: 0.02) { ended.fulfill() }
        let response = try await generation.start {
            _ = try await generation.invoke(name: "search", arguments: [:])
            XCTFail("An orphaned callback cannot complete successfully")
            return [:]
        }
        XCTAssertEqual(response["finishReason"] as? String, "tool_calls")
        XCTAssertFalse(generation.permitsSnapshot())
        await fulfillment(of: [ended], timeout: 1)
        generation.cancel()

        // Interactive requests have no elapsed cutoff while a user reviews consent or a tool result.
        let clock = ManualWatchdogScheduler()
        let interactive = AppleNativeToolGeneration(requestId: "interactive", watchdogScheduler: { item, interval in
            clock.schedule(item, after: interval)
        }, onTermination: {})
        defer { interactive.cancel() }
        _ = try await interactive.start {
            _ = try await interactive.invoke(name: "search", arguments: [:])
            return [:]
        }
        XCTAssertEqual(clock.scheduledCount, 0, "A default generation must not schedule an elapsed deadline")
        clock.advance(by: 91)
        XCTAssertTrue(interactive.hasInvokedTool(), "A default generation must remain owned until caller cancellation")

        let deadlineClock = ManualWatchdogScheduler()
        let finite = AppleNativeToolGeneration(requestId: "virtual-deadline", timeoutSeconds: 90,
                                               watchdogScheduler: { item, interval in
                                                   deadlineClock.schedule(item, after: interval)
                                               }, onTermination: {})
        defer { finite.cancel() }
        let finiteResponse = try await finite.start {
            _ = try await finite.invoke(name: "search", arguments: [:])
            return [:]
        }
        XCTAssertEqual(finiteResponse["finishReason"] as? String, "tool_calls")
        XCTAssertEqual(deadlineClock.scheduledCount, 1)
        deadlineClock.advance(by: 91)
        XCTAssertFalse(finite.hasInvokedTool(), "The virtual clock must fire a configured 90-second deadline")
    }

    func testParallelCallbackFailsWithoutPublishingAnotherTool() async throws {
        let generation = AppleNativeToolGeneration(requestId: "parallel", onTermination: {})
        let response = try await generation.start {
            _ = try await generation.invoke(name: "search", arguments: [:])
            return [:]
        }
        let rejected = try await generation.invoke(name: "second", arguments: [:])
        XCTAssertTrue(rejected.contains("not_executed"))
        XCTAssertEqual((response["toolCalls"] as? [[String: Any]])?.count, 1)
        let call = try XCTUnwrap((response["toolCalls"] as? [[String: Any]])?.first)
        XCTAssertTrue(generation.hasInvokedTool(), "The accepted callback must remain owned")
        try await generation.consume(call: call, result: ["sourceIds": ["source-1"]])
    }
}

/// Advances scheduled watchdogs deterministically without making tests wait on wall-clock time.
private final class ManualWatchdogScheduler {
    private let lock = NSLock()
    private var elapsedTime: TimeInterval = 0
    private var scheduled: [(deadline: TimeInterval, item: DispatchWorkItem)] = []

    var scheduledCount: Int {
        lock.lock()
        defer { lock.unlock() }
        return scheduled.count
    }

    func schedule(_ item: DispatchWorkItem, after interval: TimeInterval) {
        lock.lock()
        scheduled.append((deadline: elapsedTime + interval, item: item))
        lock.unlock()
    }

    func advance(by interval: TimeInterval) {
        lock.lock()
        elapsedTime += interval
        let due = scheduled.filter { $0.deadline <= elapsedTime }.map(\.item)
        scheduled.removeAll { $0.deadline <= elapsedTime }
        lock.unlock()
        due.forEach { $0.perform() }
    }
}
