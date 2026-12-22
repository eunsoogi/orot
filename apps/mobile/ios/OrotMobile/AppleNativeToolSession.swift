import Foundation

// Exclude the SDK implementation itself from mock Simulator products, including
// Debug builds where uncalled functions can retain real model-session symbols.
#if canImport(FoundationModels) && !(OROT_TESTS && targetEnvironment(simulator))
    import FoundationModels

    /// Native tool registration is available on iOS 26. No guided-JSON tool choice is
    /// accepted here: only entry into Tool.call produces a common-runtime tool response.
    @available(iOS 26.0, macOS 26.0, *)
    enum AppleNativeToolSession {
        private struct BridgeTool: Tool {
            let name: String
            let description: String
            let parameters: GenerationSchema
            let callback: AppleNativeToolCallback

            func call(arguments: GeneratedContent) async throws -> String {
                guard let generation = callback.generation else { throw CancellationError() }
                guard let data = arguments.jsonString.data(using: .utf8),
                      let value = try JSONSerialization.jsonObject(with: data) as? [String: Any]
                else { throw AppleNativeToolGeneration.failure("Tool arguments must be an object.", category: .toolArguments) }
                AppleNativeToolTrace.record("sdk_callback_entered", generation: generation, bytes: data.count)
                let result = try await generation.invoke(name: name, arguments: value)
                AppleNativeToolTrace.record("sdk_callback_returned", generation: generation, bytes: result.utf8.count)
                // iOS 26 has no output hook or transcript rollback. End inside the
                // callback after receipt, and let the next request use a fresh session.
                if #unavailable(iOS 27.0, macOS 27.0) {
                    try generation.didReturnToolOutput()
                }
                return result
            }
        }

        @available(iOS 27.0, macOS 27.0, *)
        private struct CallbackProfile: LanguageModelSession.DynamicProfile {
            let tools: [any Tool]
            let instructions: String
            let callback: AppleNativeToolCallback
            let required: Bool
            let privateCloud: Bool

            var body: some LanguageModelSession.DynamicProfile {
                if privateCloud {
                    content.model(PrivateCloudComputeLanguageModel())
                } else if required {
                    content
                } else {
                    // The JS request following a lookup contains the entire revised prompt
                    // and citation schema. Roll back just this unfinished response, so the
                    // session can reuse the common prefix without retaining stale evidence.
                    content.transcriptErrorHandlingPolicy(.revertTranscript)
                        .onToolOutput {
                            guard let generation = callback.generation else { throw CancellationError() }
                            try generation.didReturnToolOutput()
                        }
                }
            }

            private var content: some LanguageModelSession.DynamicProfile {
                Profile {
                    Instructions(instructions)
                    tools
                }
                // Re-evaluated after the callback: never leave the SDK in required mode
                // while the common runtime is waiting for the obsolete acknowledgement.
                .toolCallingMode(AppleFoundationModelsCodec.nativeToolOptions(
                    ["nativeToolChoice": required ? "required" : "auto"],
                    hasInvokedTool: !callback.permitsCalls || callback.generation?.hasInvokedTool() ?? true,
                ).toolCallingMode)
            }
        }

        static func respond(_ request: [String: Any], generation: AppleNativeToolGeneration,
                            snapshot: ((String) -> Bool)?) async throws -> [String: Any]
        {
            try AppleFoundationModelsSession.validateRoute(request)
            let definitions = request["nativeTools"] as? [[String: Any]] ?? []
            let callback = AppleNativeToolCallback()
            callback.bind(generation)
            let tools = try definitions.map { definition -> BridgeTool in
                guard let name = definition["name"] as? String,
                      let description = definition["description"] as? String,
                      let parameters = definition["parameters"] as? [String: Any]
                else { throw AppleNativeToolGeneration.failure("Native tool definition was invalid.") }
                return try BridgeTool(name: name, description: description,
                                      parameters: GenerationSchema(root: AppleFoundationModelsCodec.schema(parameters), dependencies: []),
                                      callback: callback)
            }
            let required = request["nativeToolChoice"] as? String == "required"
            guard !required || !tools.isEmpty,
                  let prompt = request["prompt"] as? String,
                  var instructions = request["instructions"] as? String
            else { throw AppleNativeToolGeneration.failure("Native tool request was invalid.") }
            instructions = appleInstructionsForRegisteredTools(
                full: instructions, short: request["nativeToolInstructions"] as? String,
                registered: tools.map { (name: $0.name, description: $0.description) },
            )
            if required {
                instructions += "\nCall exactly one provided tool before responding. After receiving its result, acknowledge completion only."
            }
            let raw = request["nativeResponseSchema"] as? [String: Any]
            if #available(iOS 27.0, macOS 27.0, *), let kept = request["kept"] as? [String: Any] {
                guard !required, let raw else { throw AppleNativeToolGeneration.failure("Kept session request was invalid.") }
                return try await AppleKeptConversation.respond(
                    request, kept, schema: GenerationSchema(root: AppleFoundationModelsCodec.schema(raw), dependencies: []),
                    generation: generation, snapshot: snapshot,
                ) {
                    (LanguageModelSession(profile: CallbackProfile(
                        tools: tools, instructions: instructions, callback: callback, required: false, privateCloud: false,
                    )), callback)
                }
            }
            let session: LanguageModelSession
            var options = AppleFoundationModelsCodec.nativeToolOptions(request)
            let privateCloud = request["modelRoute"] as? String == "private-cloud-compute"
            if #available(iOS 27.0, macOS 27.0, *) {
                // An empty rolled-back history leaves exactly the same room as a fresh
                // session. Never send twice or retry an over-budget or refused request.
                session = try AppleNativeToolHandoff.bind(
                    generation: generation, instructions: instructions, definitions: definitions,
                    callback: callback, canResume: { !$0.isResponding && $0.transcript.history.isEmpty },
                ) {
                    LanguageModelSession(profile: CallbackProfile(
                        tools: tools, instructions: instructions, callback: callback, required: required,
                        privateCloud: privateCloud,
                    ))
                }
                // Per-request options must not override the profile's dynamic exit condition.
                options.toolCallingMode = nil
            } else {
                session = LanguageModelSession(tools: tools, instructions: instructions)
            }
            if !tools.isEmpty {
                AppleNativeToolTrace.record("sdk_tools_registered", generation: generation)
            }
            // Never reuse an earlier citation schema: the lookup may have introduced IDs.
            let schema: GenerationSchema? = if required {
                try GenerationSchema(root: DynamicGenerationSchema(name: "ToolAcknowledgement", properties: [
                    DynamicGenerationSchema.Property(name: "acknowledged", schema: DynamicGenerationSchema(type: Bool.self)),
                ]), dependencies: [])
            } else {
                try raw.map { try GenerationSchema(root: AppleFoundationModelsCodec.schema($0), dependencies: []) }
            }
            if #available(iOS 26.4, macOS 26.4, *) {
                let localWindow = request["modelRoute"] as? String == "private-cloud-compute"
                    ? nil : request["analysisContextWindow"] as? Int
                let callbackRoom = try await AppleNativeToolTrace.context(
                    prompt: prompt, instructions: instructions, tools: tools, schema: schema,
                    analysisWindow: localWindow, outputLimit: request["maxOutputTokens"] as? Int,
                )
                if let callbackRoom {
                    guard generation.bindAnalysisCallbackCheck({ text in
                        try await AppleNativeToolTrace.requireCallbackFit(text, room: callbackRoom)
                    }) else { throw CancellationError() }
                }
            }
            try Task.checkCancellation()
            let finalText = try await generate(session, prompt, schema: schema, options: options, snapshot: snapshot.map { snapshot in
                { required || !generation.permitsSnapshot() || snapshot($0) }
            })
            guard !required || generation.hasInvokedTool() else {
                throw AppleNativeToolGeneration.failure("Apple model completed without the required native tool call.", category: .requiredToolMissing)
            }
            AppleNativeToolTrace.record("sdk_generation_completed", generation: generation, bytes: finalText.utf8.count)
            if schema != nil {
                return try AppleFoundationModelsCodec.normalize(finalText, ["mode": "structured"], requestId: generation.requestId)
            }
            return ["text": finalText, "toolCalls": [], "finishReason": "complete"]
        }

        static func generate(
            _ session: LanguageModelSession, _ prompt: String, schema: GenerationSchema?, inPrompt: Bool = true,
            options: GenerationOptions, snapshot: ((String) -> Bool)?,
        ) async throws -> String {
            var finalText: String?
            do {
                if let snapshot {
                    if let schema {
                        for try await value in session.streamResponse(to: prompt, schema: schema, includeSchemaInPrompt: inPrompt, options: options) {
                            let text = value.rawContent.jsonString
                            finalText = text
                            if !snapshot(text) {
                                throw CancellationError()
                            }
                        }
                    } else {
                        for try await value in session.streamResponse(to: prompt, options: options) {
                            finalText = value.content
                            if !snapshot(value.content) {
                                throw CancellationError()
                            }
                        }
                    }
                } else if let schema {
                    finalText = try await session.respond(to: prompt, schema: schema, includeSchemaInPrompt: inPrompt, options: options).content.jsonString
                } else {
                    finalText = try await session.respond(to: prompt, options: options).content
                }
            } catch let failure as LanguageModelSession.ToolCallError where failure.underlyingError is AppleNativeToolGeneration.ResultDelivered {
                // Legacy SDKs wrap errors thrown by Tool.call. Unwrap only our private exit.
                throw failure.underlyingError
            }
            guard let finalText else { throw AppleNativeToolGeneration.failure("Native generation ended without a response.") }
            return finalText
        }
    }
#endif
