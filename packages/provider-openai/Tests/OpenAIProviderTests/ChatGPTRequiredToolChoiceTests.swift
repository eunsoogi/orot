import Foundation
@testable import OpenAIProvider
import XCTest

final class ChatGPTRequiredToolChoiceTests: XCTestCase {
    /// Verify the bridge and HTTP body, not merely the TypeScript request shape.
    func testRequiredSelectionReachesHTTPAndDisablesParallelCalls() throws {
        let payload: NSDictionary = [
            "model": "synthetic",
            "messages": [["role": "user", "content": "Read synthetic records."]],
            "toolChoice": "required",
            "tools": [["type": "function", "name": "read_records", "strict": false,
                       "parameters": ["type": "object", "properties": [:]]]],
        ]
        let decoded = try ChatGPTResponsesRequestDecoder.decode(payload)
        let request = try ChatGPTResponsesRequestBuilder.build(decoded, accessToken: "synthetic-token")
        let body = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(request.httpBody)) as? [String: Any])
        XCTAssertEqual(body["tool_choice"] as? String, "required")
        XCTAssertEqual(body["parallel_tool_calls"] as? Bool, false)
    }

    /// A follow-up may answer or request another tool, but the runtime executes only one call per turn.
    func testContinuationWithoutRequiredChoiceDisablesParallelCalls() throws {
        let payload: NSDictionary = [
            "model": "synthetic",
            "messages": [
                ["role": "user", "content": "Read synthetic records."],
                ["type": "function_call", "callID": "call_1", "name": "read_records", "arguments": "{}"],
                ["type": "function_call_output", "callID": "call_1", "output": #"{"found":true}"#],
            ],
            "tools": [["type": "function", "name": "read_records", "strict": false,
                       "parameters": ["type": "object", "properties": [:]]]],
        ]
        let decoded = try ChatGPTResponsesRequestDecoder.decode(payload)
        let request = try ChatGPTResponsesRequestBuilder.build(decoded, accessToken: "synthetic-token")
        let body = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(request.httpBody)) as? [String: Any])
        XCTAssertNil(body["tool_choice"])
        XCTAssertEqual(body["parallel_tool_calls"] as? Bool, false)
        let input = try XCTUnwrap(body["input"] as? [[String: Any]])
        XCTAssertEqual(input.last?["type"] as? String, "function_call_output")
        XCTAssertEqual(input.last?["call_id"] as? String, "call_1")
        XCTAssertEqual(input.last?["output"] as? String, #"{"found":true}"#)
    }

    func testRequiredSelectionWithoutToolsIsRejected() {
        XCTAssertThrowsError(try ChatGPTResponsesRequestDecoder.decode([
            "model": "synthetic", "messages": [["role": "user", "content": "Synthetic"]],
            "toolChoice": "required",
        ]))
    }

    func testStableWireBytesBeforeLookupContinuationAndNextTurn() throws {
        let tools = [["type": "function", "name": "read_records", "strict": false,
                      "parameters": ["type": "object", "properties": ["day": ["type": "string"]]]]] as [[String: Any]]
        let history = ["role": "user", "content": "합성 이력"]
        let question = ["role": "user", "content": "첫 질문"]
        let lookup = [
            ["type": "function_call", "callID": "one", "name": "read_records", "arguments": "{}"],
            ["type": "function_call_output", "callID": "one", "output": "{}"],
        ]
        let system = ["role": "system", "content": "공통 지시"]
        let second = ["role": "user", "content": "둘째 질문"]
        let cases = [[question], [question] + lookup, [history, second]]
        var baseline: Data?
        for webSocket in [false, true] {
            for (index, messages) in cases.enumerated() {
                var value: [String: Any] = ["model": "test", "messages": [system] + messages, "tools": tools]
                if index == 1 {
                    value["toolChoice"] = "none"
                }
                let decoded = try ChatGPTResponsesRequestDecoder.decode(value as NSDictionary)
                let request = try ChatGPTResponsesRequestBuilder.build(decoded, accessToken: "synthetic", webSocket: webSocket)
                let data = try XCTUnwrap(request.httpBody)
                let input = try XCTUnwrap(data.range(of: Data(#""input":["#.utf8)))
                let prefix = data.prefix(upTo: input.lowerBound)
                XCTAssertNotNil(prefix.range(of: Data(#""instructions":"공통 지시""#.utf8)))
                XCTAssertNotNil(prefix.range(of: Data(#""tools":["#.utf8)))
                if let baseline {
                    XCTAssertEqual(prefix, baseline)
                } else {
                    baseline = prefix
                }
                let body = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
                XCTAssertEqual(body["store"] as? Bool, false)
                XCTAssertEqual(body["tool_choice"] as? String, index == 1 ? "none" : nil)
                XCTAssertEqual(body["type"] as? String, webSocket ? "response.create" : nil)
                XCTAssertEqual(body["stream"] as? Bool, webSocket ? nil : true)
                XCTAssertNil(body["previous_response_id"])
                XCTAssertNil(body["prompt_cache_key"])
                XCTAssertEqual((body["input"] as? [Any])?.count, messages.count)
            }
        }
    }
}
