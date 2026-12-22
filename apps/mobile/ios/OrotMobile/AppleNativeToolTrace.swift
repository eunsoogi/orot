import Foundation
#if canImport(FoundationModels) && !OROT_HOST_SWIFT_TESTS && !(OROT_TESTS && targetEnvironment(simulator))
    import FoundationModels
#endif

/// Opt-in numeric context diagnostics and Simulator-only lifecycle evidence.
/// Never log prompts, arguments, results, credentials, or source content;
/// lifecycle correlation IDs belong to the bridge, not the SDK.
enum AppleNativeToolTrace {
    enum FailureStage: String {
        case availability, generate, stream
        case generatePreflight = "generate_preflight"
        case streamPreflight = "stream_preflight"
    }

    /// Classify a request without inspecting its instructions, evidence or raw schema.
    static func requestLane(_ request: NSDictionary) -> String {
        if !(request["nativeTools"] as? [Any] ?? []).isEmpty ||
            !(request["nativeToolResults"] as? [Any] ?? []).isEmpty
        {
            return request["nativeToolChoice"] as? String == "required" ? "native_required" : "native_optional"
        }
        switch request["mode"] as? String {
        case "text": return "text"
        case "structured", "mixed", "tools": return "guided"
        default: return "none"
        }
    }

    static func closedAvailability(_ status: String) -> String {
        switch status {
        case "disabled", "modelNotReady", "unsupportedDevice", "unsupportedLanguage",
             "unsupportedOS", "entitlementRequired", "quotaExceeded", "unavailable":
            status
        default: "other"
        }
    }

    static func closedRoute(_ request: NSDictionary) -> String {
        switch request["modelRoute"] as? String {
        case nil, "on-device": "on_device"
        case "private-cloud-compute": "pcc"
        default: "unknown"
        }
    }

    static func reportFailure(_ request: NSDictionary, stage: FailureStage, category: @autoclosure () -> String) {
        guard ProcessInfo.processInfo.arguments.contains("-OROT_PROVIDER_DIAGNOSTICS") else { return }
        NSLog("OROT_PROVIDER_DIAGNOSTIC provider=apple stage=%@ route=%@ lane=%@ category=%@",
              stage.rawValue, closedRoute(request), requestLane(request), category())
    }

    // Host lifecycle tests exercise injected producers, not SDK token measurement.
    #if canImport(FoundationModels) && !OROT_HOST_SWIFT_TESTS && !(OROT_TESTS && targetEnvironment(simulator))
        /// Measure only the four SDK inputs actually used by this invocation. The guided
        /// compatibility envelope is not another input once the native tool route is selected.
        @available(iOS 26.4, macOS 26.4, *)
        private static func measureContext(
            prompt: String, instructions: String, tools: [any Tool], schema: GenerationSchema?,
        ) async throws -> (capacity: Int, prompt: Int, instructions: Int, tools: Int, schema: Int) {
            try await (SystemLanguageModel.default.contextSize,
                       AppleNativeTokenCount.prompt(prompt), AppleNativeTokenCount.instructions(instructions),
                       AppleNativeTokenCount.tools(tools), AppleNativeTokenCount.schema(schema))
        }

        /// Admission shares the exact structured/plain SDK formatting used for response.
        @available(iOS 26.0, macOS 26.0, *)
        static func requireAnalysisFit(
            _ request: [String: Any], prompt: String, instructions: String, schema: GenerationSchema?,
        ) async throws {
            guard let window = request["analysisContextWindow"] as? Int else { return }
            guard #available(iOS 26.4, macOS 26.4, *), request["modelRoute"] == nil, request["profile"] == nil else {
                throw appleContextLimitFailure()
            }
            _ = try await context(
                prompt: prompt, instructions: instructions, tools: [], schema: schema,
                analysisWindow: window, outputLimit: request["maxOutputTokens"] as? Int,
            )
        }

        /// Use the selected local SDK to certify admission for an explicitly budgeted
        /// analysis. Ordinary requests keep their former diagnostics-only behavior.
        @available(iOS 26.4, macOS 26.4, *)
        static func context(
            prompt: String, instructions: String, tools: [any Tool], schema: GenerationSchema?,
            analysisWindow: Int? = nil, outputLimit: Int? = nil,
        ) async throws -> Int? {
            let diagnostic = ProcessInfo.processInfo.arguments.contains("-OROT_PROVIDER_DIAGNOSTICS")
            guard analysisWindow != nil || diagnostic else { return nil }
            let usage: (capacity: Int, prompt: Int, instructions: Int, tools: Int, schema: Int)
            do {
                usage = try await measureContext(prompt: prompt, instructions: instructions, tools: tools, schema: schema)
            } catch {
                try Task.checkCancellation()
                if analysisWindow != nil {
                    throw appleFoundationModelsFailure("APPLE_MODEL_UNAVAILABLE", "The selected model context could not be measured.", "unavailable")
                }
                if diagnostic {
                    NSLog("OROT_PROVIDER_DIAGNOSTIC provider=apple category=context_measurement_unavailable")
                }
                return nil
            }
            try Task.checkCancellation()
            var callbackRoom: Int?
            if let analysisWindow {
                guard let outputLimit, (1 ... 8192).contains(analysisWindow), (1 ... analysisWindow).contains(outputLimit)
                else { throw appleContextLimitFailure() }
                let occupied = usage.prompt + usage.instructions + usage.tools + usage.schema + outputLimit + 256
                let room = min(usage.capacity, analysisWindow) - occupied
                // A measured zero is a late readiness loss, not proof of a too-large request.
                // Preserve the old terminal code outside the live owning route.
                guard room >= 0 else { throw appleContextLimitFailure(nativeWindowUnready: usage.capacity == 0) }
                callbackRoom = room
            }
            if diagnostic {
                NSLog("OROT_PROVIDER_DIAGNOSTIC provider=apple context_capacity=%d prompt_tokens=%d instruction_tokens=%d tool_tokens=%d schema_tokens=%d",
                      usage.capacity, usage.prompt, usage.instructions, usage.tools, usage.schema)
            }
            return callbackRoom
        }

        /// Count the original callback's exact JSON text before feeding it to its held SDK session.
        @available(iOS 26.4, macOS 26.4, *)
        static func requireCallbackFit(_ text: String, room: Int) async throws {
            let tokens: Int
            do { tokens = try await SystemLanguageModel.default.tokenCount(for: Prompt(text)) }
            catch {
                try Task.checkCancellation()
                throw appleFoundationModelsFailure("APPLE_MODEL_UNAVAILABLE", "The selected model callback could not be measured.", "unavailable")
            }
            try Task.checkCancellation()
            guard tokens <= room else { throw appleContextLimitFailure() }
        }
    #endif

    static func record(_ event: String, generation: AppleNativeToolGeneration, bytes: Int? = nil) {
        #if targetEnvironment(simulator)
            guard ProcessInfo.processInfo.arguments.contains("-OROT_NATIVE_TOOL_TRACE") else { return }
            var value: [String: Any] = [
                "event": event, "requestId": generation.requestId,
                "bridgeCallId": generation.callId, "identityOrigin": "bridge",
                "sdkCallId": "unavailable", "time": Date().timeIntervalSince1970,
            ]
            if let bytes {
                value["bytes"] = bytes
            }
            guard let data = try? JSONSerialization.data(withJSONObject: value, options: [.sortedKeys]),
                  let text = String(data: data, encoding: .utf8) else { return }
            NSLog("[OROT_NATIVE_TOOL] %@", text)
        #endif
    }
}

#if canImport(FoundationModels) && !OROT_HOST_SWIFT_TESTS && !(OROT_TESTS && targetEnvironment(simulator))
    /// Packing counts and the send-time check share these SDK calls, so the count
    /// used to choose content equals the count admission computes for the same input.
    @available(iOS 26.4, macOS 26.4, *)
    enum AppleNativeTokenCount {
        private struct CountedTool: Tool {
            let name: String
            let description: String
            let parameters: GenerationSchema

            func call(arguments _: GeneratedContent) async throws -> String {
                throw AppleNativeToolGeneration.failure("A counted tool is never called.")
            }
        }

        static func prompt(_ text: String) async throws -> Int {
            try await SystemLanguageModel.default.tokenCount(for: Prompt(text))
        }

        static func instructions(_ text: String) async throws -> Int {
            try await SystemLanguageModel.default.tokenCount(for: Instructions(text))
        }

        static func tools(_ tools: [any Tool]) async throws -> Int {
            try await SystemLanguageModel.default.tokenCount(for: tools)
        }

        static func schema(_ schema: GenerationSchema?) async throws -> Int {
            guard let schema else { return 0 }
            return try await SystemLanguageModel.default.tokenCount(for: schema)
        }

        /// Pieces come from the JS wire: prompt or instructions text, native tool
        /// definitions, or a response schema in the shared codec form.
        static func count(_ pieces: [[String: Any]]) async throws -> [Int] {
            var counts: [Int] = []
            appleModelUsedOutsideKeptConversation()
            for piece in pieces {
                switch (piece["kind"] as? String, piece["text"] as? String) {
                case let ("prompt", text?): try await counts.append(prompt(text))
                case let ("instructions", text?): try await counts.append(instructions(text))
                case ("tools", nil):
                    guard let values = piece["value"] as? [[String: Any]] else { throw invalid() }
                    let counted = try values.map { value -> any Tool in
                        guard let name = value["name"] as? String, let description = value["description"] as? String,
                              let parameters = value["parameters"] as? [String: Any] else { throw invalid() }
                        return try CountedTool(name: name, description: description, parameters: GenerationSchema(
                            root: AppleFoundationModelsCodec.schema(parameters), dependencies: [],
                        ))
                    }
                    try await counts.append(tools(counted))
                case ("schema", nil):
                    guard let value = piece["value"] as? [String: Any] else { throw invalid() }
                    try await counts.append(schema(GenerationSchema(root: AppleFoundationModelsCodec.schema(value), dependencies: [])))
                default: throw invalid()
                }
                try Task.checkCancellation()
            }
            return counts
        }

        private static func invalid() -> NSError {
            appleFoundationModelsFailure("INVALID_REQUEST", "Invalid token count piece.", nil)
        }
    }
#endif

extension AppleNativeToolGeneration {
    enum FailureCategory: String {
        case requiredToolMissing = "required_tool_missing"
        case callbackConflict = "callback_conflict"
        case toolArguments = "tool_arguments"
        case bridgeState = "bridge_state"
    }

    static func failure(_ message: String, category: FailureCategory = .bridgeState) -> NSError {
        NSError(domain: "AppleFoundationModels", code: 1,
                userInfo: [NSLocalizedDescriptionKey: message, "code": "GENERATION_FAILED", "diagnosticCategory": category.rawValue])
    }
}
