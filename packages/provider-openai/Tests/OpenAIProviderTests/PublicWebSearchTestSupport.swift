import Foundation
@testable import OpenAIProvider

/// Builds synthetic public-only Responses packets shared by the search regressions.
enum PublicWebSearchTestSupport {
    static func addSearch(_ normalizer: inout ResponsesEventNormalizer, id: String) throws {
        _ = try normalizer.consume(frame("response.output_item.added", [
            "output_index": id == "ws_1" ? 0 : 1,
            "item": ["type": "web_search_call", "id": id, "status": "in_progress"],
        ]))
    }

    static func completion(
        citationPatch: [String: Any] = [:],
        annotations: [[String: Any]]? = nil,
        action: Any? = ["type": "search"],
        status: Any = "completed",
        id: String = "ws_1",
    ) -> ResponsesSSEFrame {
        var citation: [String: Any] = [
            "type": "url_citation", "url": "https://example.org/source", "title": "Synthetic public source",
            "start_index": 0, "end_index": 10,
        ]
        citation.merge(citationPatch) { _, new in new }
        var call: [String: Any] = ["type": "web_search_call", "id": id, "status": status]
        // Assigning nil removes the key, while NSNull preserves an explicit JSON null.
        call["action"] = action
        return frame("response.completed", ["response": [
            "status": "completed", "output": [
                call,
                ["type": "message", "content": [[
                    "type": "output_text", "text": "A public explanation.", "annotations": annotations ?? [citation],
                ]]],
            ],
        ]])
    }

    static func frame(_ type: String, _ fields: [String: Any]) -> ResponsesSSEFrame {
        var object = fields
        object["type"] = type
        let data = try! JSONSerialization.data(withJSONObject: object)
        return ResponsesSSEFrame(event: type, data: String(decoding: data, as: UTF8.self))
    }
}
