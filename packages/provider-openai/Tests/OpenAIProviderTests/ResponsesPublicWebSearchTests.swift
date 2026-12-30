import Foundation
@testable import OpenAIProvider
import XCTest

final class ResponsesPublicWebSearchTests: XCTestCase {
    func testPublicRequestContainsOnlyItsQueryAndSelectedModel() throws {
        let input = try ChatGPTResponsesRequestDecoder.decode([
            "model": "gpt-6-luna", "publicWebQuery": "혈압과 운동의 관계",
        ])
        let request = try ChatGPTResponsesRequestBuilder.build(input, accessToken: "synthetic-token")
        let data = try XCTUnwrap(request.httpBody)
        let body = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        XCTAssertEqual(body["model"] as? String, "gpt-6-luna")
        XCTAssertEqual(body["store"] as? Bool, false)
        XCTAssertEqual(body["stream"] as? Bool, true)
        XCTAssertEqual(body["tool_choice"] as? String, "required")
        XCTAssertNil(body["max_tool_calls"])
        XCTAssertNil(body["max_output_tokens"])
        XCTAssertNil(body["previous_response_id"])
        let messages = try XCTUnwrap(body["input"] as? [[String: String]])
        XCTAssertEqual(messages, [["role": "user", "content": "혈압과 운동의 관계"]])
        let tools = try XCTUnwrap(body["tools"] as? [[String: String]])
        XCTAssertEqual(tools, [["type": "web_search", "search_context_size": "low"]])
    }

    func testPublicBoundaryRejectsHistoryToolsAndInvalidQueries() {
        for query in ["", " query", "query\nidentity", String(repeating: "a", count: 241)] {
            XCTAssertThrowsError(try ChatGPTResponsesRequestDecoder.decode([
                "model": "gpt-6-luna", "publicWebQuery": query,
            ]))
        }
        for key in ["messages", "tools", "toolChoice", "continuationItems"] {
            XCTAssertThrowsError(try ChatGPTResponsesRequestDecoder.decode([
                "model": "gpt-6-luna", "publicWebQuery": "public concept", key: [],
            ]))
        }
        XCTAssertThrowsError(try ChatGPTResponsesRequestBuilder.build(
            ChatGPTResponsesRequest(model: "gpt-6-luna", messages: [.user("private history")], publicWebQuery: "public concept"),
            accessToken: "synthetic-token",
        ))
    }

    func testOptedInSearchReturnsCitationsWithoutReusableContinuationHistory() throws {
        var normalizer = ResponsesEventNormalizer(requestID: nil, publicWebSearch: true)
        try PublicWebSearchTestSupport.addSearch(&normalizer, id: "ws_1")
        _ = try normalizer.consume(PublicWebSearchTestSupport.frame("response.output_text.delta", ["delta": "A public explanation."]))
        let event = try normalizer.consume(PublicWebSearchTestSupport.completion())
        guard case let .completed(result) = event else { return XCTFail("Expected completed public search") }
        XCTAssertEqual(result.text, "A public explanation.")
        XCTAssertEqual(result.webSearch?.callCount, 1)
        XCTAssertEqual(result.webSearch?.citations, [ChatGPTWebCitation(url: "https://example.org/source", title: "Synthetic public source")])
        XCTAssertTrue(result.toolCalls.isEmpty)
        XCTAssertTrue(result.continuationItems.isEmpty)
    }

    func testOrdinaryPrivateResponseStillRejectsHostedSearch() {
        var normalizer = ResponsesEventNormalizer(requestID: nil)
        XCTAssertThrowsError(try PublicWebSearchTestSupport.addSearch(&normalizer, id: "ws_1"))
        XCTAssertThrowsError(try normalizer.consume(PublicWebSearchTestSupport.completion()))
    }

    func testAdditionalSearchRequestsAreAllowedButDuplicateIdentitiesFail() throws {
        var normalizer = ResponsesEventNormalizer(requestID: nil, publicWebSearch: true)
        try PublicWebSearchTestSupport.addSearch(&normalizer, id: "ws_1")
        try PublicWebSearchTestSupport.addSearch(&normalizer, id: "ws_2")
        try PublicWebSearchTestSupport.addSearch(&normalizer, id: "ws_3")
        var duplicate = ResponsesEventNormalizer(requestID: nil, publicWebSearch: true)
        try PublicWebSearchTestSupport.addSearch(&duplicate, id: "ws_1")
        XCTAssertThrowsError(try PublicWebSearchTestSupport.addSearch(&duplicate, id: "ws_1"))
    }

    func testLargePublicTextAndAdditionalCitationsRemainComplete() throws {
        var search = ResponsesPublicWebSearch(enabled: true)
        let calls: [[String: Any]] = (0 ..< 12).map { index in
            ["type": "web_search_call", "id": "ws_\(index)", "status": "completed", "action": ["type": "search"]]
        }
        for call in calls {
            try search.recordAdded(call)
        }
        let annotations: [[String: Any]] = (0 ..< 16).map { index in
            ["type": "url_citation", "url": "https://example.org/\(index)", "title": "Source \(index)", "start_index": 0, "end_index": 1]
        }
        let text = String(repeating: "한", count: 20000)
        let result = try search.result(calls + [["type": "message", "content": [[
            "type": "output_text", "text": text, "annotations": annotations,
        ]]]])
        XCTAssertEqual(result?.callCount, 12)
        XCTAssertEqual(result?.citations.count, 16)
        var normalizer = ResponsesEventNormalizer(requestID: nil, publicWebSearch: true)
        let delta = try normalizer.consume(PublicWebSearchTestSupport.frame("response.output_text.delta", ["delta": text]))
        guard case let .textDelta(value) = delta else { return XCTFail("Expected intact text") }
        XCTAssertEqual(value, text)
    }

    func testMalformedAndMissingCitationDataCannotBecomeSearchEvidence() throws {
        let invalid: [[String: Any]] = [
            ["url": "file:///private/source"], ["url": "https://user:secret@example.org"],
            ["title": ""], ["start_index": true], ["end_index": 1000], ["end_index": 0],
        ]
        for patch in invalid {
            var normalizer = ResponsesEventNormalizer(requestID: nil, publicWebSearch: true)
            _ = try normalizer.consume(PublicWebSearchTestSupport.frame("response.output_text.delta", ["delta": "A public explanation."]))
            XCTAssertThrowsError(try normalizer.consume(PublicWebSearchTestSupport.completion(citationPatch: patch)))
        }
        var normalizer = ResponsesEventNormalizer(requestID: nil, publicWebSearch: true)
        _ = try normalizer.consume(PublicWebSearchTestSupport.frame("response.output_text.delta", ["delta": "A public explanation."]))
        XCTAssertThrowsError(try normalizer.consume(PublicWebSearchTestSupport.completion(annotations: [])))
    }

    func testPublicSearchRejectsFunctionCallsButUsesFinalAnnotatedBody() throws {
        var normalizer = ResponsesEventNormalizer(requestID: nil, publicWebSearch: true)
        XCTAssertThrowsError(try normalizer.consume(PublicWebSearchTestSupport.frame("response.output_item.added", [
            "item": ["type": "function_call", "id": "private-call"],
        ])))
        var mismatched = ResponsesEventNormalizer(requestID: nil, publicWebSearch: true)
        _ = try mismatched.consume(PublicWebSearchTestSupport.frame("response.output_text.delta", ["delta": "Different text"]))
        try PublicWebSearchTestSupport.addSearch(&mismatched, id: "ws_1")
        let event = try mismatched.consume(PublicWebSearchTestSupport.completion())
        guard case let .completed(result) = event else { return XCTFail("Expected final public evidence") }
        XCTAssertEqual(result.text, "A public explanation.")
        XCTAssertEqual(result.webSearch?.citations.count, 1)
    }

    func testCompletedCallMayOmitActionWhenPublicCitationsAreValid() throws {
        var normalizer = ResponsesEventNormalizer(requestID: nil, publicWebSearch: true)
        try PublicWebSearchTestSupport.addSearch(&normalizer, id: "ws_1")
        _ = try normalizer.consume(PublicWebSearchTestSupport.frame("response.output_text.delta", ["delta": "A public explanation."]))
        let event = try normalizer.consume(PublicWebSearchTestSupport.completion(action: nil))
        guard case let .completed(result) = event else { return XCTFail("Expected completed public search") }
        XCTAssertEqual(result.webSearch?.callCount, 1)
        XCTAssertEqual(result.webSearch?.citations, [
            ChatGPTWebCitation(url: "https://example.org/source", title: "Synthetic public source"),
        ])
        XCTAssertTrue(result.toolCalls.isEmpty)
        XCTAssertTrue(result.continuationItems.isEmpty)
    }

    func testOmittedActionCannotBypassStatusIdentityScopeOrCitationChecks() throws {
        let invalidFrames = [
            PublicWebSearchTestSupport.completion(annotations: [], action: nil),
            PublicWebSearchTestSupport.completion(action: nil, status: "in_progress"),
            PublicWebSearchTestSupport.completion(action: nil, status: NSNull()),
            PublicWebSearchTestSupport.completion(action: nil, id: "unobserved"),
            PublicWebSearchTestSupport.completion(action: nil, id: ""),
            PublicWebSearchTestSupport.completion(citationPatch: ["url": "file:///private/source"], action: nil),
        ]
        for completionFrame in invalidFrames {
            var normalizer = ResponsesEventNormalizer(requestID: nil, publicWebSearch: true)
            try PublicWebSearchTestSupport.addSearch(&normalizer, id: "ws_1")
            _ = try normalizer.consume(PublicWebSearchTestSupport.frame("response.output_text.delta", ["delta": "A public explanation."]))
            XCTAssertThrowsError(try normalizer.consume(completionFrame))
        }
        var privateResponse = ResponsesEventNormalizer(requestID: nil)
        _ = try privateResponse.consume(PublicWebSearchTestSupport.frame("response.output_text.delta", ["delta": "A public explanation."]))
        XCTAssertThrowsError(try privateResponse.consume(PublicWebSearchTestSupport.completion(action: nil)))
    }

    func testExplicitMalformedOrUnknownActionsRemainInvalid() throws {
        let actions: [Any] = [NSNull(), "search", [], ["type": NSNull()], ["type": "not_supported"], ["query": "synthetic"]]
        for action in actions {
            var normalizer = ResponsesEventNormalizer(requestID: nil, publicWebSearch: true)
            try PublicWebSearchTestSupport.addSearch(&normalizer, id: "ws_1")
            _ = try normalizer.consume(PublicWebSearchTestSupport.frame("response.output_text.delta", ["delta": "A public explanation."]))
            XCTAssertThrowsError(try normalizer.consume(PublicWebSearchTestSupport.completion(action: action)))
        }
    }
}
