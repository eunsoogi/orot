import Foundation
@testable import OpenAIProvider

/// Synthetic streams only. A status is written as raw JSON so that an explicit
/// `null` and an absent field reach the decoder exactly as they would on the wire.
enum FunctionCallStatusWire {
    static let unfinishedStatuses = [
        #""incomplete""#, #""in_progress""#, "null", #""unrecognized""#, #""""#, #""Completed""#, "true", "1", "{}",
    ]
    static let finishedStatuses: [String?] = [#""completed""#, nil]
    static let call = ChatGPTResponsesFunctionCall(
        id: "call_synthetic", name: "lookup_source", argumentsJSON: #"{"sourceId":"source-42"}"#,
    )
    static let request = ChatGPTResponsesRequest(
        model: "model-slug", messages: [.user("Look up source-42.")],
        tools: [ChatGPTResponsesToolDefinition(name: "lookup_source", parametersJSON: #"{"type":"object"}"#)],
    )

    static func item(_ status: String?, suffix: String = "", arguments: String = #"{\"sourceId\":\"source-42\"}"#) -> String {
        let field = status.map { #","status":\#($0)"# } ?? ""
        return #"{"type":"function_call","id":"fc_synthetic\#(suffix)","call_id":"call_synthetic\#(suffix)","name":"lookup_source","arguments":"\#(arguments)"\#(field)}"#
    }

    static func object(_ type: String, _ fields: String) -> Data {
        Data(#"{"type":"\#(type)",\#(fields)}"#.utf8)
    }

    static func event(_ type: String, _ fields: String) -> String {
        "event: \(type)\ndata: \(String(decoding: object(type, fields), as: UTF8.self))\n\n"
    }

    static let addedFields = #""output_index":0,"item":\#(item(#""in_progress""#, arguments: ""))"#
    static let argumentsDoneFields = #""item_id":"fc_synthetic","arguments":"{\"sourceId\":\"source-42\"}""#
    static let addedObject = object("response.output_item.added", addedFields)
    static let argumentsDoneObject = object("response.function_call_arguments.done", argumentsDoneFields)
    static func doneObject(_ status: String?) -> Data {
        object("response.output_item.done", #""output_index":0,"item":\#(item(status))"#)
    }

    static func added() -> String {
        event("response.output_item.added", addedFields)
    }

    static let argumentsDone = event(
        "response.function_call_arguments.delta", #""item_id":"fc_synthetic","delta":"{\"sourceId\":\"source-42\"}""#,
    ) + event("response.function_call_arguments.done", argumentsDoneFields)

    static func done(_ status: String?) -> String {
        event("response.output_item.done", #""output_index":0,"item":\#(item(status))"#)
    }

    static func completed(_ items: [String]) -> String {
        event("response.completed", #""response":{"status":"completed","output":[\#(items.joined(separator: ","))]}"#)
    }
}

/// Counts dispatches around the shared stub so a hidden second request is visible.
actor StatusStreamTransport: ChatGPTResponsesHTTPTransport {
    private let stub: StubChatGPTResponsesHTTPTransport
    private(set) var requestCount = 0

    init(_ stream: String) {
        stub = StubChatGPTResponsesHTTPTransport(chunks: sseChunks(stream, chunkSize: 64))
    }

    func stream(for request: URLRequest) async throws -> (URLResponse, AsyncThrowingStream<Data, Error>) {
        requestCount += 1
        return try await stub.stream(for: request)
    }
}
