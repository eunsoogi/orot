import Foundation

struct ResponsesEventNormalizer {
    private struct FunctionCallState {
        let callID: String
        let name: String
        var arguments: String
    }

    let requestID: String?
    private(set) var accumulatedText = ""
    private(set) var completed = false
    private var functionCallsByItemID = [String: FunctionCallState]()
    private var emittedFunctionCalls = [String: ChatGPTResponsesFunctionCall]()
    private var callStatus = ResponsesFunctionCallStatus()
    private var completedOutput = ResponsesCompletedOutput()
    private var responseStart = ResponsesStartObservation()
    private var webSearch: ResponsesPublicWebSearch

    /// Creates a normalizer while preserving the request identifier for diagnostics.
    ///
    /// Private stream state makes the synthesized memberwise initializer private.
    init(requestID: String?, publicWebSearch: Bool = false) {
        self.requestID = requestID
        webSearch = ResponsesPublicWebSearch(enabled: publicWebSearch)
    }

    /// Metadata never advances the lifecycle. Validate even while a completed
    /// original response is held pending a steering acknowledgement.
    mutating func validateConnectionMetadata(_ object: [String: Any]) throws {
        try ResponsesSafetyRefusal.validate(object, type: "codex.response.metadata")
        _ = try responseStart.observe(object, type: "codex.response.metadata")
    }

    mutating func consume(_ frame: ResponsesSSEFrame) throws -> ChatGPTResponsesEvent? {
        guard !completed else { return nil }
        if frame.data == "[DONE]" {
            return nil
        }
        guard let data = frame.data.data(using: .utf8),
              let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let type = object["type"] as? String ?? frame.event
        else {
            throw Self.malformed("frame_json")
        }
        if let frameEvent = frame.event, frameEvent != type {
            throw Self.malformed(frameEvent == "message" ? "event_message" : "event_mismatch")
        }

        try ResponsesSafetyRefusal.validate(object, type: type)
        if let id = try responseStart.observe(object, type: type) {
            return .responseStarted(id)
        }
        switch type {
        case "response.output_text.delta":
            guard let delta = object["delta"] as? String else { throw Self.malformed("text_delta") }
            accumulatedText.append(delta)
            return delta.isEmpty ? nil : .textDelta(delta)
        case "response.output_item.added":
            completedOutput.recordAdded(object)
            try webSearch.recordAdded(object["item"] as? [String: Any])
            try recordFunctionCallItem(object["item"] as? [String: Any])
            return nil
        case "response.output_item.done":
            completedOutput.recordDone(object)
            callStatus.recordDone(object["item"] as? [String: Any])
            return nil
        case "response.function_call_arguments.delta":
            guard let itemID = object["item_id"] as? String,
                  let delta = object["delta"] as? String,
                  var call = functionCallsByItemID[itemID]
            else {
                throw Self.malformed("call_delta")
            }
            call.arguments.append(delta)
            functionCallsByItemID[itemID] = call
            return delta.isEmpty ? nil : .progress(.toolArguments)
        case "response.reasoning_summary_text.delta", "response.reasoning_text.delta":
            // Reasoning is never shown or retained here. It only proves the reply is alive.
            guard let delta = object["delta"] as? String else { return nil }
            return delta.isEmpty ? nil : .progress(.reasoning)
        case "response.function_call_arguments.done":
            guard let itemID = object["item_id"] as? String,
                  let arguments = object["arguments"] as? String,
                  var call = functionCallsByItemID[itemID],
                  call.arguments.isEmpty || call.arguments == arguments,
                  Self.isJSONObject(arguments)
            else {
                throw Self.malformed("call_done")
            }
            call.arguments = arguments
            functionCallsByItemID[itemID] = call
            let normalized = ChatGPTResponsesFunctionCall(id: call.callID, name: call.name, argumentsJSON: arguments)
            guard emittedFunctionCalls[call.callID] == nil else { throw Self.malformed("call_duplicate") }
            emittedFunctionCalls[call.callID] = normalized
            return .toolCall(normalized)
        case "response.completed":
            guard var response = object["response"] as? [String: Any],
                  response["status"] as? String == "completed"
            else {
                throw Self.malformed("completion_state")
            }
            let output = try completedOutput.resolve(Self.responseOutput(response, publicWebSearch: webSearch.enabled))
            try ResponsesSafetyRefusal.validateOutput(output)
            response["output"] = output
            let finalText = try ResponsesOutputText.resolve(
                response, fallback: accumulatedText, publicWebSearch: webSearch.enabled,
            )
            // Deltas are previews; public annotations are bound to the completed message itself.
            let functionCalls = try Self.functionCalls(in: output, status: callStatus)
            guard Self.emittedCallsMatch(emittedFunctionCalls, final: functionCalls),
                  Self.functionCallItemsMatch(functionCallsByItemID, final: functionCalls)
            else {
                throw Self.malformed("completion_calls")
            }
            // Only private function flows retain opaque continuation context; public
            // search results can never seed a later private or public conversation.
            let continuationItems = try (webSearch.enabled ? [] : output.map(Self.serialize))
            let publicResult = try webSearch.result(output)
            let usage = try ChatGPTResponsesUsage.decode(response["usage"])
            completed = true
            return .completed(ChatGPTResponsesResult(
                text: finalText,
                toolCalls: functionCalls,
                continuationItems: continuationItems,
                webSearch: publicResult,
                usage: usage,
            ))
        case "response.incomplete":
            let response = object["response"] as? [String: Any]
            let details = response?["incomplete_details"] as? [String: Any]
            throw ChatGPTResponsesError.incomplete(
                ChatGPTResponsesDiagnostics(requestID: requestID, reason: details?["reason"] as? String),
            )
        case "response.failed", "error":
            let response = object["response"] as? [String: Any]
            let error = (response?["error"] as? [String: Any]) ?? (object["error"] as? [String: Any])
            let code = error?["code"] as? String ?? (type == "error" ? object["code"] as? String : nil)
            let parameter = error?["param"] as? String ?? (type == "error" ? object["param"] as? String : nil)
            throw ChatGPTResponsesError.responseFailure(
                ChatGPTResponsesDiagnostics(
                    bodyShape: error == nil ? "error_event" : "error_object",
                    code: code,
                    parameter: parameter,
                    requestID: requestID,
                ),
            )
        default:
            return nil
        }
    }

    private mutating func recordFunctionCallItem(_ item: [String: Any]?) throws {
        guard let item, let type = item["type"] as? String else { throw Self.malformed("item_type") }
        switch type {
        case "message", "reasoning":
            return
        case "web_search_call" where webSearch.enabled:
            return
        case "function_call":
            guard let itemID = item["id"] as? String, !itemID.isEmpty,
                  let callID = item["call_id"] as? String, !callID.isEmpty,
                  let name = item["name"] as? String, !name.isEmpty,
                  let arguments = item["arguments"] as? String,
                  functionCallsByItemID[itemID] == nil,
                  !functionCallsByItemID.values.contains(where: { $0.callID == callID })
            else {
                throw Self.malformed("item_fields")
            }
            functionCallsByItemID[itemID] = FunctionCallState(callID: callID, name: name, arguments: arguments)
        default:
            throw ChatGPTResponsesError.unsupportedCapability("hosted tools")
        }
    }

    private static func responseOutput(_ response: [String: Any], publicWebSearch: Bool) throws -> [[String: Any]] {
        guard let rawOutput = response["output"] else { return [] }
        guard let output = rawOutput as? [[String: Any]] else { throw Self.malformed("output_array") }
        for item in output {
            guard let type = item["type"] as? String else { throw Self.malformed("output_type") }
            guard ["function_call", "message", "reasoning"].contains(type) || (publicWebSearch && type == "web_search_call") else {
                throw ChatGPTResponsesError.unsupportedCapability("hosted tools")
            }
        }
        return output
    }

    private static func functionCalls(in output: [[String: Any]], status: ResponsesFunctionCallStatus) throws -> [ChatGPTResponsesFunctionCall] {
        var calls = [ChatGPTResponsesFunctionCall]()
        var seen = Set<String>()
        for item in output where item["type"] as? String == "function_call" {
            guard let itemID = item["id"] as? String, !itemID.isEmpty,
                  let callID = item["call_id"] as? String, !callID.isEmpty,
                  let name = item["name"] as? String, !name.isEmpty,
                  let arguments = item["arguments"] as? String,
                  isJSONObject(arguments), seen.insert(callID).inserted
            else {
                throw Self.malformed("output_call")
            }
            guard status.accepts(item, callID: callID) else { throw Self.malformed("call_status") }
            calls.append(ChatGPTResponsesFunctionCall(id: callID, name: name, argumentsJSON: arguments))
        }
        return calls
    }

    private static func emittedCallsMatch(
        _ emitted: [String: ChatGPTResponsesFunctionCall],
        final: [ChatGPTResponsesFunctionCall],
    ) -> Bool {
        guard emitted.count <= final.count else { return false }
        return emitted.values.allSatisfy { call in final.contains(call) }
    }

    private static func functionCallItemsMatch(
        _ items: [String: FunctionCallState],
        final: [ChatGPTResponsesFunctionCall],
    ) -> Bool {
        guard items.count <= final.count else { return false }
        return items.values.allSatisfy { item in
            guard let call = final.first(where: { $0.id == item.callID }) else { return false }
            return item.name == call.name && (item.arguments.isEmpty || item.arguments == call.argumentsJSON)
        }
    }

    private static func isJSONObject(_ json: String) -> Bool {
        guard let data = json.data(using: .utf8),
              let value = try? JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed]) else { return false }
        return value is [String: Any]
    }

    private static func serialize(_ item: [String: Any]) throws -> String {
        guard let data = try? JSONSerialization.data(withJSONObject: item, options: [.sortedKeys]),
              let value = String(data: data, encoding: .utf8)
        else {
            throw malformed("continuation_encoding")
        }
        return value
    }

    /// Call sites supply fixed structural categories, never stream data or provider messages.
    private static func malformed(_ category: String) -> ChatGPTResponsesError {
        if ProcessInfo.processInfo.arguments.contains("-OROT_PROVIDER_DIAGNOSTICS") {
            NSLog("OROT_PROVIDER_DIAGNOSTIC provider=openai stage=event_validation category=%@", category)
        }
        return .malformedEvent
    }
}
