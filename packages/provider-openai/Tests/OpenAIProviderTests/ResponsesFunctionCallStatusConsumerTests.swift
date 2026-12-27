import Foundation
@_spi(SelectedEncounterNative) @testable import OpenAIProvider
import XCTest

/// The steering connection and the selected visit page consume the same decoder.
final class ResponsesFunctionCallStatusConsumerTests: XCTestCase {
    private typealias Wire = FunctionCallStatusWire

    func testSteeredResponsesRejectAnUnfinishedCallBeforeAndAfterASubmission() throws {
        for status in Wire.unfinishedStatuses {
            for submitted in [false, true] {
                var state = ResponsesSteeringState()
                _ = try state.consume(Wire.object("response.created", #""response":{"id":"original","status":"in_progress"}"#))
                if submitted {
                    _ = try state.prepareSteer(submissionID: "local", text: "Update")
                }
                _ = try state.consume(Wire.addedObject)
                XCTAssertEqual(try state.consume(Wire.argumentsDoneObject), [])
                let terminal = Wire.object(
                    "response.completed", #""response":{"id":"original","status":"completed","output":[\#(Wire.item(status))]}"#,
                )
                XCTAssertThrowsError(try state.consume(terminal), status) {
                    XCTAssertEqual($0 as? ChatGPTResponsesError, .malformedEvent)
                }
                XCTAssertFalse(state.finished)
                XCTAssertFalse(state.canReuseConnection)
            }
        }
    }

    /// A steer interrupts the original response, whose open call is then unfinished.
    func testSteeredSuccessorStillCompletesAfterAnInterruptedCall() throws {
        var state = ResponsesSteeringState()
        _ = try state.consume(Wire.object("response.created", #""response":{"id":"original","status":"in_progress"}"#))
        _ = try state.prepareSteer(submissionID: "local", text: "Update")
        let steer = #""steer":{"id":"server","previous_response_id":"original"}"#
        _ = try state.consume(Wire.object("response.steer.accepted", steer))
        _ = try state.consume(Wire.addedObject)
        _ = try state.consume(Wire.doneObject(#""incomplete""#))
        _ = try state.consume(Wire.object(
            "response.incomplete", #""response":{"id":"original","incomplete_details":{"reason":"steered"}}"#,
        ))
        _ = try state.consume(Wire.object("response.created", #""response":{"id":"next","status":"in_progress"}"#))
        let events = try state.consume(Wire.object(
            "response.completed", #""response":{"id":"next","status":"completed","output":[\#(Wire.item(nil))]}"#,
        ))
        guard case let .response(.completed(result)) = events.last else { return XCTFail("Expected completion") }
        XCTAssertEqual(result.toolCalls, [Wire.call])
    }

    func testSelectedVisitPageReturnsNoResultForAnUnfinishedCall() async throws {
        for early in ["", Wire.argumentsDone] {
            for status in Wire.unfinishedStatuses {
                let (result, starts) = try await selectedVisitResult(
                    Wire.added() + early + Wire.completed([Wire.item(status)]),
                )
                XCTAssertThrowsError(try result.get(), status) {
                    XCTAssertEqual($0 as? ChatGPTResponsesError, .malformedEvent)
                }
                XCTAssertEqual(starts, 1)
            }
            for status in Wire.finishedStatuses {
                let (result, _) = try await selectedVisitResult(Wire.added() + early + Wire.completed([Wire.item(status)]))
                XCTAssertEqual(try result.get().toolCalls, [Wire.call])
            }
        }
    }

    private func selectedVisitResult(_ stream: String) async throws -> (Result<ChatGPTResponsesResult, Error>, Int) {
        StatusStreamProtocol.reset(stream)
        let client = try responsesClient(URLSessionChatGPTResponsesHTTPTransport(
            session: .shared, encounterProtocolClasses: [StatusStreamProtocol.self],
        ))
        let account = accountAccess()
        let prepared = try await client.prepareSelectedEncounterPage(.init(
            accountID: account.issuedClientID, subject: account.subject, model: "selected-model",
            instruction: "Synthetic instruction", transcript: "Synthetic transcript",
            citations: "Synthetic citations", schema: "Synthetic schema", tools: Wire.request.tools,
        ), admitted: { true })
        let resumed = await MainActor.run { prepared.admitAndResume(admitted: { true }) }
        XCTAssertTrue(resumed)
        do {
            return try await (.success(prepared.terminal()), StatusStreamProtocol.starts)
        } catch {
            return (.failure(error), StatusStreamProtocol.starts)
        }
    }
}

/// Answers the selected visit task locally; no request leaves the process.
private final class StatusStreamProtocol: URLProtocol {
    private static let lock = NSLock()
    private nonisolated(unsafe) static var stream = ""
    private nonisolated(unsafe) static var startCount = 0

    static var starts: Int {
        lock.withLock { startCount }
    }

    static func reset(_ value: String) {
        lock.withLock {
            stream = value
            startCount = 0
        }
    }

    override class func canInit(with _: URLRequest) -> Bool {
        true
    }

    override class func canonicalRequest(for request: URLRequest) -> URLRequest {
        request
    }

    override func startLoading() {
        let body = Self.lock.withLock {
            Self.startCount += 1
            return Self.stream
        }
        guard let url = request.url,
              let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1",
                                             headerFields: ["Content-Type": "text/event-stream"])
        else {
            client?.urlProtocol(self, didFailWithError: URLError(.badURL))
            return
        }
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(body.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}
}
