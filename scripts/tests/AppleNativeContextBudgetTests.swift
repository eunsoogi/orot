import Foundation
@testable import NativeSwiftRegressions
import XCTest

/// An injected counter tests producer handoff, without SDK generation or personal data.
final class AppleNativeContextBudgetTests: XCTestCase {
    private enum Refusal: Error { case syntheticContextLimit }

    func testHeldCallbackChecksExactResultBeforeResumingProducer() async throws {
        for shouldFit in [true, false] {
            let registry = AppleNativeToolRegistry()
            let first = try await registry.run([:], requestId: "previous") { generation in
                XCTAssertTrue(generation.bindAnalysisCallbackCheck { text in
                    XCTAssertEqual(text, "{\"result\":\"synthetic\"}")
                    if !shouldFit {
                        throw Refusal.syntheticContextLimit
                    }
                })
                let result = try await generation.invoke(name: "lookup", arguments: [:])
                XCTAssertTrue(shouldFit, "A refused result must never reach the old producer")
                XCTAssertEqual(result, "{\"result\":\"synthetic\"}")
                return [:]
            }
            let call = try XCTUnwrap((first["toolCalls"] as? [[String: Any]])?.first)
            let id = try XCTUnwrap(call["id"] as? String)
            let next: [String: Any] = [
                "nativeToolCalls": [call],
                "nativeToolResults": [["toolCallId": id, "result": ["result": "synthetic"]]],
            ]
            do {
                let answer = try await registry.run(next, requestId: "next") { _ in
                    XCTAssertTrue(shouldFit, "A refused callback must not start a fresh generation")
                    return ["text": "continuation"]
                }
                XCTAssertTrue(shouldFit)
                XCTAssertEqual(answer["text"] as? String, "continuation")
            } catch Refusal.syntheticContextLimit {
                XCTAssertFalse(shouldFit)
            }
        }
    }
}
