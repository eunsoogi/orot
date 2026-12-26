import CoreFoundation
import Foundation

/// Omit a compatibility inventory only when its entire suffix is the exact inventory
/// already registered with the real SDK. Missing or inconsistent wire data keeps full guidance.
func appleInstructionsForRegisteredTools(
    full: String, short: String?, registered: [(name: String, description: String)],
) -> String {
    guard let short, !short.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
          !registered.isEmpty,
          registered.allSatisfy({
              !$0.name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty &&
                  !$0.description.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
          })
    else { return full }
    let inventory = registered.map { "\($0.name): \($0.description)" }.joined(separator: "\n")
    // Compare UTF-8 bytes to prevent Swift's canonical Unicode equivalence from hiding a mismatch.
    let expected = short + "\n\nAvailable tools:\n" + inventory
    return full.utf8.elementsEqual(expected.utf8) ? short : full
}

#if canImport(FoundationModels)
    import FoundationModels

    @available(iOS 26.0, *)
    enum AppleFoundationModelsCodec {
        static func usesNativeTools(_ request: [String: Any]) -> Bool {
            // A fresh Daily stage may have drained its last tool callback.
            // Its native protection receipt must still go through the registry.
            request["dailyOwner"] != nil || request["dailyProtection"] != nil || request["kept"] != nil ||
                !(request["nativeTools"] as? [Any] ?? []).isEmpty ||
                !(request["nativeToolResults"] as? [Any] ?? []).isEmpty
        }

        /// Keep request limits intact when adapting the common tool-choice contract to the SDK.
        static func nativeToolOptions(_ request: [String: Any], hasInvokedTool: Bool = false) -> GenerationOptions {
            var options = GenerationOptions(temperature: request["temperature"] as? Double,
                                            maximumResponseTokens: request["maxOutputTokens"] as? Int)
            if #available(iOS 27.0, macOS 27.0, *) {
                // A required SDK mode needs an exit condition. After this generation's accepted
                // callback, only its acknowledgement may drain; fresh runtime requests decide later searches.
                options.toolCallingMode = hasInvokedTool ? .disallowed : request["nativeToolChoice"] as? String == "required" ? .required : .allowed
            }
            return options
        }

        #if !(OROT_TESTS && targetEnvironment(simulator))
            /// Every output token of the session so far, delivered or not. The SDK ends a reply at
            /// `maximumResponseTokens` without an error and reports it as complete, so only this
            /// count shows that a reply was cut. Reasoning is no part of a reply and is left out.
            /// Before 27.0 there is no such count.
            static func outputTokens(_ session: LanguageModelSession) -> Int? {
                guard #available(iOS 27.0, macOS 27.0, *) else { return nil }
                let output = session.usage.output
                return output.totalTokenCount - output.reasoningTokenCount
            }
        #endif

        /// Adds the tokens of one reply. A reused session also counts its earlier replies.
        static func counted(_ reply: [String: Any], from before: Int?, to after: Int?) -> [String: Any] {
            guard let before, let after else { return reply }
            return reply.merging(["outputTokenCount": after - before]) { $1 }
        }

        /// The SDK closes the JSON of a reply that it ended early, so the text alone looks finished
        /// and can hold fewer entries, a shorter number or half a sentence. Such a reply fails here,
        /// for every kind of request, and its text goes no further.
        static func completeText(_ content: GeneratedContent) throws -> String {
            try completeText(content.jsonString, of: content)
        }

        /// A plain text reply carries the same mark in the content that the SDK built it from.
        static func completeText(_ text: String, of content: GeneratedContent) throws -> String {
            guard content.isComplete else {
                throw appleFoundationModelsFailure("INCOMPLETE_REPLY", "The Apple model reply is not complete.", nil)
            }
            return text
        }

        static func schema(_ value: [String: Any]) throws -> DynamicGenerationSchema {
            let name = value["name"] as? String ?? "AppleSchema"
            let description = value["description"] as? String
            switch value["kind"] as? String {
            case "string":
                guard let rawGuide = value["guide"] else {
                    return DynamicGenerationSchema(type: String.self)
                }
                guard rawGuide as? String == "visitIsoInstant" else { throw schemaError() }
                let instant = try Regex(#"^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(?::[0-9]{2}(?:[.][0-9]+)?)?(?:Z|[+-][0-9]{2}:?[0-9]{2})$"#)
                return DynamicGenerationSchema(type: String.self, guides: [.pattern(instant)])
            case "integer":
                guard let rawMinimum = value["minimum"] else {
                    return DynamicGenerationSchema(type: Int.self)
                }
                let minimum = try integerMinimum(rawMinimum)
                return DynamicGenerationSchema(type: Int.self, guides: [.minimum(minimum)])
            case "number": return DynamicGenerationSchema(type: Double.self)
            case "boolean": return DynamicGenerationSchema(type: Bool.self)
            case "enum":
                guard let values = value["values"] as? [String], !values.isEmpty else { throw schemaError() }
                return DynamicGenerationSchema(name: name, description: description, anyOf: values)
            case "array":
                guard let item = value["item"] as? [String: Any] else { throw schemaError() }
                return try DynamicGenerationSchema(arrayOf: schema(item),
                                                   minimumElements: value["minimumElements"] as? Int, maximumElements: value["maximumElements"] as? Int)
            case "object":
                guard let raw = value["properties"] as? [[String: Any]] else { throw schemaError() }
                let properties = try raw.map { property -> DynamicGenerationSchema.Property in
                    guard let key = property["name"] as? String,
                          let child = property["schema"] as? [String: Any] else { throw schemaError() }
                    return try DynamicGenerationSchema.Property(name: key,
                                                                description: property["description"] as? String, schema: schema(child),
                                                                isOptional: property["optional"] as? Bool ?? false)
                }
                return DynamicGenerationSchema(name: name, description: description, properties: properties)
            case "union":
                guard let choices = value["choices"] as? [[String: Any]], !choices.isEmpty else { throw schemaError() }
                return try DynamicGenerationSchema(name: name, description: description,
                                                   anyOf: choices.map { try schema($0) })
            default: throw schemaError()
            }
        }

        static func normalize(_ json: String, _ request: [String: Any], requestId: String) throws -> [String: Any] {
            guard let data = json.data(using: .utf8) else { throw failure("Invalid generated text.") }
            let value = try JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed])
            let mode = request["mode"] as? String ?? "text"
            if mode == "structured" {
                return ["text": jsonText(value), "structuredOutput": value, "toolCalls": [], "finishReason": "complete"]
            }
            guard let output = value as? [String: Any], let kind = output["kind"] as? String else {
                throw failure("Model returned an invalid guided response.")
            }
            if kind == "structured" {
                let result = output["value"] ?? NSNull()
                return ["text": jsonText(result), "structuredOutput": result, "toolCalls": [], "finishReason": "complete"]
            }
            if kind == "text" {
                return ["text": output["text"] as? String ?? "", "toolCalls": [], "finishReason": "complete"]
            }
            guard kind == "tool_calls", let values = output["toolCalls"] as? [[String: Any]] else {
                throw failure("Model returned an invalid tool response.")
            }
            let allowed = Set(request["toolNames"] as? [String] ?? [])
            let calls = try values.enumerated().map { index, call -> [String: Any] in
                guard let name = call["name"] as? String, allowed.contains(name),
                      let arguments = call["arguments"] as? [String: Any]
                else {
                    throw failure("Model returned an invalid tool call.")
                }
                return ["id": requestId + "-tool-" + String(index), "name": name, "arguments": arguments]
            }
            return ["text": "", "toolCalls": calls, "finishReason": "tool_calls"]
        }

        private static func jsonText(_ value: Any) -> String {
            guard let data = try? JSONSerialization.data(withJSONObject: value, options: [.fragmentsAllowed, .sortedKeys]) else {
                return String(describing: value)
            }
            return String(data: data, encoding: .utf8) ?? ""
        }

        private static func integerMinimum(_ raw: Any) throws -> Int {
            // The JS bridge may box an integral value as either an integer or a Double.
            // NSNumber also boxes booleans, which do not satisfy the integer schema.
            guard let number = raw as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID(),
                  let integer = Int(exactly: number.doubleValue),
                  (-9_007_199_254_740_991 ... 9_007_199_254_740_991).contains(integer)
            else { throw schemaError() }
            if let decimal = number as? NSDecimalNumber, decimal.decimalValue != Decimal(integer) {
                throw schemaError()
            }
            return integer
        }

        private static func schemaError() -> NSError {
            NSError(domain: "AppleFoundationModels", code: 1, userInfo: [
                NSLocalizedDescriptionKey: "Apple Foundation Models could not represent this schema.",
                "code": "UNSUPPORTED_CAPABILITY",
            ])
        }

        private static func failure(_ message: String) -> NSError {
            NSError(domain: "AppleFoundationModels", code: 1, userInfo: [
                NSLocalizedDescriptionKey: message, "code": "GENERATION_FAILED",
            ])
        }
    }
#endif
