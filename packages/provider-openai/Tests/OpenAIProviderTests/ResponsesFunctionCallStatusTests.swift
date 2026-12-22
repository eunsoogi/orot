import Foundation
@testable import OpenAIProvider
import XCTest

final class ResponsesFunctionCallStatusTests: XCTestCase {
    private typealias Wire = FunctionCallStatusWire

    func testJSONDecodingDistinguishesNullStatusFromAnOmittedStatus() throws {
        func decoded(_ status: String?) throws -> [String: Any] {
            try XCTUnwrap(JSONSerialization.jsonObject(with: Data(Wire.item(status).utf8)) as? [String: Any])
        }
        XCTAssertTrue(try decoded("null")["status"] is NSNull)
        XCTAssertNil(try decoded(nil)["status"])
    }

    func testTerminalOutputRejectsEveryExplicitUnfinishedStatus() async throws {
        for status in Wire.unfinishedStatuses {
            try await assertRejected(Wire.completed([Wire.item(status)]), "terminal status \(status)")
        }
    }

    func testCompletedItemReplacementRejectsEveryExplicitUnfinishedStatus() async throws {
        for status in Wire.unfinishedStatuses {
            let stream = Wire.added() + Wire.done(status) + Wire.completed([])
            try await assertRejected(stream, "replacement status \(status)")
        }
    }

    func testOneUnfinishedCallRejectsTheWholeTerminalOutput() async throws {
        let finished = Wire.item(#""completed""#, suffix: "_first")
        try await assertRejected(Wire.completed([finished, Wire.item(#""incomplete""#)]), "second call")
    }

    func testCompletedAndOmittedStatusKeepTheSameResult() async throws {
        for status in Wire.finishedStatuses {
            let streams = [
                Wire.completed([Wire.item(status)]),
                Wire.added() + Wire.done(status) + Wire.completed([]),
                Wire.added() + Wire.done(status) + Wire.completed([Wire.item(status)]),
            ]
            for stream in streams {
                let transport = StatusStreamTransport(stream)
                let result = try await responsesClient(transport).generateResponse(Wire.request, for: accountAccess())
                XCTAssertEqual(result.toolCalls, [Wire.call])
                XCTAssertEqual(result.text, "")
                // The continuation keeps the received item; a missing status is never filled in.
                XCTAssertEqual(result.continuationItems.count, 1)
                let kept = try XCTUnwrap(
                    JSONSerialization.jsonObject(with: Data(XCTUnwrap(result.continuationItems.first).utf8)) as? [String: Any],
                )
                XCTAssertEqual(kept["status"] as? String, status == nil ? nil : "completed")
                XCTAssertEqual(kept.keys.contains("status"), status != nil)
                let requests = await transport.requestCount
                XCTAssertEqual(requests, 1)
            }
        }
    }

    func testAcceptedCallKeepsItsEarlyEventAndOrder() async throws {
        for status in Wire.finishedStatuses {
            let stream = Wire.added() + Wire.argumentsDone + Wire.done(status) + Wire.completed([Wire.item(status)])
            let (events, error) = try await receive(StatusStreamTransport(stream))
            XCTAssertNil(error)
            XCTAssertEqual(events.count, 3)
            XCTAssertEqual(Array(events.prefix(2)), [.progress(.toolArguments), .toolCall(Wire.call)])
            guard case let .completed(result) = events.last else { return XCTFail("Expected completion") }
            XCTAssertEqual(result.toolCalls, [Wire.call])
        }
    }

    /// The early event is a preview. The stream must then fail, so a consumer that
    /// waits for completion never receives a call it may run.
    func testEarlyCallEventIsFollowedByFailureWhenTheTerminalReportsItUnfinished() async throws {
        for status in Wire.unfinishedStatuses {
            for ending in [Wire.completed([Wire.item(status)]), Wire.done(status) + Wire.completed([])] {
                let transport = StatusStreamTransport(Wire.added() + Wire.argumentsDone + ending)
                let (events, error) = try await receive(transport)
                XCTAssertEqual(events, [.progress(.toolArguments), .toolCall(Wire.call)], status)
                XCTAssertEqual(error as? ChatGPTResponsesError, .malformedEvent, status)
                let requests = await transport.requestCount
                XCTAssertEqual(requests, 1)
            }
        }
    }

    func testOmittedTerminalStatusCannotHideAnUnfinishedStreamedItem() async throws {
        for status in Wire.unfinishedStatuses {
            let stream = Wire.added() + Wire.done(status) + Wire.completed([Wire.item(nil)])
            try await assertRejected(stream, "streamed status \(status)")
        }
    }

    /// Unfinished items are normal in a response that ends as incomplete, so the
    /// item itself must not replace the reason the service gives for the response.
    func testUnfinishedStreamedItemKeepsTheIncompleteResponseReason() async throws {
        let ending = Wire.event("response.incomplete", #""response":{"status":"incomplete","incomplete_details":{"reason":"max_output_tokens"}}"#)
        let transport = StatusStreamTransport(Wire.added() + Wire.done(#""incomplete""#) + ending)
        let (_, error) = try await receive(transport)
        guard case let .incomplete(diagnostics) = error as? ChatGPTResponsesError else {
            return XCTFail("Expected the incomplete response error.")
        }
        XCTAssertEqual(diagnostics.reason, "max_output_tokens")
    }

    private func assertRejected(_ stream: String, _ message: String) async throws {
        let transport = StatusStreamTransport(stream)
        do {
            _ = try await responsesClient(transport).generateResponse(Wire.request, for: accountAccess())
            XCTFail("Accepted an unfinished call: \(message)")
        } catch {
            XCTAssertEqual(error as? ChatGPTResponsesError, .malformedEvent, message)
        }
        let requests = await transport.requestCount
        XCTAssertEqual(requests, 1, message)
    }

    private func receive(_ transport: StatusStreamTransport) async throws -> ([ChatGPTResponsesEvent], Error?) {
        var events = [ChatGPTResponsesEvent]()
        do {
            for try await event in try await responsesClient(transport).streamResponse(Wire.request, for: accountAccess()) {
                events.append(event)
            }
            return (events, nil)
        } catch {
            return (events, error)
        }
    }
}
