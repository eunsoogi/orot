import Foundation
#if canImport(FoundationModels)
    import FoundationModels

    /// Simulator test products use scripted guided responses; production tool requests
    /// retain real SDK callbacks through AppleNativeToolRegistry. Mock tests do not prove that path.
    @available(iOS 26.0, *)
    enum AppleFoundationModelsSession {
        static func availability() -> [String: Any] {
            #if OROT_TESTS && targetEnvironment(simulator)
                return AppleFoundationModelsMock.shared.availability()
            #else
                let model = SystemLanguageModel.default
                switch model.availability {
                case .available:
                    guard model.supportsLocale(Locale(identifier: "ko-KR")) else { return ["status": "unsupportedLanguage"] }
                    // A capability of the selected local system model, not a measured request size.
                    if #available(iOS 26.4, macOS 26.4, *) {
                        var value: [String: Any] = ["status": "available", "contextWindowTokens": model.contextSize, "nativeContextAdmission": true]
                        if #available(iOS 27.0, macOS 27.0, *) {
                            value["keepsConversationSession"] = true
                        }
                        return value
                    }
                    return ["status": "available"]
                case let .unavailable(reason):
                    switch reason {
                    case .deviceNotEligible: return ["status": "unsupportedDevice"]
                    case .appleIntelligenceNotEnabled: return ["status": "disabled"]
                    case .modelNotReady: return ["status": "modelNotReady"]
                    @unknown default:
                        // Keep future unavailable reasons truthful without guessing their cause.
                        return ["status": "unavailable"]
                    }
                }
            #endif
        }

        /// A release must opt in only after managed entitlement provisioning is approved.
        /// This flag is not proof of entitlement: the OS still owns admission and quotas.
        static func privateCloudAvailability() -> [String: Any] {
            guard #available(iOS 27.0, *) else { return ["status": "unsupportedOS"] }
            #if OROT_PCC_ENABLED && !(OROT_TESTS && targetEnvironment(simulator))
                let model = PrivateCloudComputeLanguageModel()
                switch model.availability {
                case .available:
                    return ["status": model.quotaUsage.isLimitReached ? "quotaExceeded" : "available"]
                case .unavailable(.deviceNotEligible): return ["status": "unsupportedDevice"]
                case .unavailable(.systemNotReady): return ["status": "modelNotReady"]
                case .unavailable: return ["status": "unavailable"]
                }
            #else
                // Mock products must not advertise real PCC access through their local fixture.
                return ["status": "entitlementRequired"]
            #endif
        }

        static func validateRoute(_ request: [String: Any]) throws {
            if request["analysisContextWindow"] != nil {
                guard #available(iOS 26.4, macOS 26.4, *), request["modelRoute"] == nil, request["profile"] == nil,
                      let window = request["analysisContextWindow"] as? Int, (1 ... 8192).contains(window)
                else { throw appleContextLimitFailure() }
            }
            guard request["modelRoute"] == nil || request["modelRoute"] as? String == "on-device" ||
                request["modelRoute"] as? String == "private-cloud-compute"
            else { throw appleFoundationModelsFailure("INVALID_REQUEST", "Unknown Apple model route.", nil) }
            if request["modelRoute"] as? String == "private-cloud-compute" {
                guard request["profile"] == nil else {
                    throw appleFoundationModelsFailure("INVALID_REQUEST", "Recap transformations must remain on device.", nil)
                }
                let status = privateCloudAvailability()["status"] as? String ?? "unavailable"
                guard status == "available" else {
                    throw appleFoundationModelsFailure("APPLE_MODEL_UNAVAILABLE", "Private Cloud Compute is unavailable.", status)
                }
            }
        }

        #if !(OROT_TESTS && targetEnvironment(simulator))
            /// A requested remote route never silently falls back to a different privacy boundary.
            static func session(_ request: [String: Any], instructions: String) throws -> LanguageModelSession {
                try validateRoute(request)
                if request["modelRoute"] as? String == "private-cloud-compute" {
                    if #available(iOS 27.0, *) {
                        return LanguageModelSession(model: PrivateCloudComputeLanguageModel(), instructions: instructions)
                    }
                    throw appleFoundationModelsFailure("APPLE_MODEL_UNAVAILABLE", "PCC requires iOS 27.", "unsupportedOS")
                }
                return LanguageModelSession(instructions: instructions)
            }
        #endif

        static func generate(_ payload: NSDictionary, requestId: String, pageOwner: Data? = nil,
                             admission: (@MainActor (Bool) -> Bool)? = nil) async throws -> [String: Any]
        {
            guard let request = payload as? [String: Any], let prompt = request["prompt"] as? String,
                  let instructions = request["instructions"] as? String
            else { throw appleFoundationModelsFailure("INVALID_REQUEST", "Prompt and instructions are required.", nil) }
            try validateRoute(request)
            if let profile = request["profile"] {
                guard let name = profile as? String, name == "recap-transformation",
                      request["mode"] as? String == "text", request["schema"] == nil,
                      request["nativeResponseSchema"] == nil,
                      !AppleFoundationModelsCodec.usesNativeTools(request), (request["toolNames"] as? [Any] ?? []).isEmpty,
                      (request["nativeToolCalls"] as? [Any] ?? []).isEmpty,
                      request["nativeToolChoice"] as? String != "required"
                else { throw appleFoundationModelsFailure("INVALID_REQUEST", "Invalid Recap transformation request.", nil) }
                #if OROT_TESTS && targetEnvironment(simulator)
                    let text = try await AppleFoundationModelsMock.shared.respond(request)
                #else
                    // This profile is selected before generation and never retries a refused request.
                    appleModelUsedOutsideKeptConversation()
                    let model = SystemLanguageModel(guardrails: .permissiveContentTransformations)
                    let session = LanguageModelSession(model: model, instructions: instructions)
                    let options = GenerationOptions(temperature: request["temperature"] as? Double, maximumResponseTokens: request["maxOutputTokens"] as? Int)
                    let reply = try await session.respond(to: prompt, options: options)
                    let text = try AppleFoundationModelsCodec.completeText(reply.content, of: reply.rawContent)
                #endif
                return ["text": text, "toolCalls": [], "finishReason": "complete"]
            }
            #if !(OROT_TESTS && targetEnvironment(simulator))
                if #available(iOS 27.0, macOS 27.0, *), let kept = request["keptAside"] as? String {
                    return try await AppleKeptConversation.aside(request, session: kept, requestId: requestId)
                }
                appleModelUsedOutsideKeptConversation(request)
                if AppleFoundationModelsCodec.usesNativeTools(request) {
                    if let admission {
                        guard pageOwner != nil, await admission(true) else { throw CancellationError() }
                    }
                    return try await AppleNativeToolRegistry.shared.run(request, requestId: requestId, pageOwner: pageOwner, protectionEpoch: { OrotAppleProtectionEpoch() }) { generation in
                        if let admission, await !admission(false) {
                            throw CancellationError()
                        }
                        return try await AppleNativeToolSession.respond(request, generation: generation, snapshot: nil)
                    }
                }
            #endif
            let raw = request["schema"] as? [String: Any]
            if raw == nil, request["mode"] as? String != "text" {
                throw appleFoundationModelsFailure("INVALID_REQUEST", "Guided generation needs a schema.", nil)
            }
            // Construct the real SDK schema even in tests; malformed guided requests must not bypass codec validation.
            let schema = try raw.map { try GenerationSchema(root: AppleFoundationModelsCodec.schema($0), dependencies: []) }
            let text: String, count: Int?
            #if OROT_TESTS && targetEnvironment(simulator)
                count = nil
                if let admission {
                    text = try await respondProtected(admission) {
                        try await AppleFoundationModelsMock.shared.respond(request)
                    }
                } else {
                    text = try await AppleFoundationModelsMock.shared.respond(request)
                }
            #else
                try await AppleNativeToolTrace.requireAnalysisFit(request, prompt: prompt, instructions: instructions, schema: schema)
                let session = try session(request, instructions: instructions)
                let options = GenerationOptions(temperature: request["temperature"] as? Double, maximumResponseTokens: request["maxOutputTokens"] as? Int)
                if let admission, let schema {
                    text = try await respondProtected(admission) {
                        try await AppleFoundationModelsCodec.completeText(session.respond(to: prompt, schema: schema, options: options).content)
                    }
                } else if let schema {
                    text = try await AppleFoundationModelsCodec.completeText(session.respond(to: prompt, schema: schema, options: options).content)
                } else {
                    let reply = try await session.respond(to: prompt, options: options)
                    text = try AppleFoundationModelsCodec.completeText(reply.content, of: reply.rawContent)
                }
                count = AppleFoundationModelsCodec.outputTokens(session)
            #endif
            let reply = try schema == nil ? ["text": text, "toolCalls": [], "finishReason": "complete"]
                : AppleFoundationModelsCodec.normalize(text, request, requestId: requestId)
            return AppleFoundationModelsCodec.counted(reply, from: 0, to: count)
        }

        /// Prepare the session first, then consume the one-shot native permit
        /// at the SDK invocation and validate again after its suspension.
        @MainActor
        private static func respondProtected(_ admission: @MainActor (Bool) -> Bool,
                                             respond: @MainActor () async throws -> String) async throws -> String
        {
            guard !Task.isCancelled, admission(true) else {
                throw appleFoundationModelsFailure("INVALID_REQUEST", "Protected page retired.", nil)
            }
            let result = try await respond()
            guard !Task.isCancelled, admission(false) else {
                throw appleFoundationModelsFailure("INVALID_REQUEST", "Protected page retired.", nil)
            }
            return result
        }

        /** Structured streams may revise partial JSON; normalize only the final snapshot before returning to callers. */
        static func stream(_ payload: NSDictionary, requestId: String,
                           snapshot: @escaping (String) -> Bool) async throws -> [String: Any]?
        {
            guard let request = payload as? [String: Any],
                  let mode = request["mode"] as? String,
                  let prompt = request["prompt"] as? String,
                  let instructions = request["instructions"] as? String
            else { throw appleFoundationModelsFailure("INVALID_REQUEST", "Prompt, mode and instructions are required.", nil) }
            try validateRoute(request)
            if request["profile"] != nil {
                throw appleFoundationModelsFailure("INVALID_REQUEST", "Transformation requests cannot stream.", nil)
            }
            #if !(OROT_TESTS && targetEnvironment(simulator))
                appleModelUsedOutsideKeptConversation(request)
                if AppleFoundationModelsCodec.usesNativeTools(request) {
                    return try await AppleNativeToolRegistry.shared.run(request, requestId: requestId, protectionEpoch: { OrotAppleProtectionEpoch() }) { generation in
                        try await AppleNativeToolSession.respond(request, generation: generation, snapshot: snapshot)
                    }
                }
            #endif
            let raw = request["schema"] as? [String: Any]
            if raw == nil, mode != "text" {
                throw appleFoundationModelsFailure("INVALID_REQUEST", "Guided streaming needs a schema.", nil)
            }
            let schema = try raw.map { try GenerationSchema(root: AppleFoundationModelsCodec.schema($0), dependencies: []) }
            let finalText: String?, count: Int?
            #if OROT_TESTS && targetEnvironment(simulator)
                (finalText, count) = try await (AppleFoundationModelsMock.shared.stream(request, snapshot: snapshot), nil)
            #else
                try await AppleNativeToolTrace.requireAnalysisFit(request, prompt: prompt, instructions: instructions, schema: schema)
                let session = try session(request, instructions: instructions)
                let options = GenerationOptions(temperature: request["temperature"] as? Double, maximumResponseTokens: request["maxOutputTokens"] as? Int)
                var last: GeneratedContent?, latest = ""
                if let schema {
                    for try await value in session.streamResponse(to: prompt, schema: schema, options: options) {
                        (last, latest) = (value.rawContent, value.rawContent.jsonString)
                        if Task.isCancelled || !snapshot(latest) {
                            return nil
                        }
                    }
                } else {
                    for try await value in session.streamResponse(to: prompt, options: options) {
                        (last, latest) = (value.rawContent, value.content)
                        if Task.isCancelled || !snapshot(latest) {
                            return nil
                        }
                    }
                }
                finalText = try last.map { try AppleFoundationModelsCodec.completeText(latest, of: $0) }
                count = AppleFoundationModelsCodec.outputTokens(session)
            #endif
            guard let finalText else {
                throw appleFoundationModelsFailure("GENERATION_FAILED", "Apple Foundation Models ended its stream without a final response.", nil)
            }
            let reply = try schema == nil ? ["text": finalText, "toolCalls": [], "finishReason": "complete"]
                : AppleFoundationModelsCodec.normalize(finalText, request, requestId: requestId)
            return AppleFoundationModelsCodec.counted(reply, from: 0, to: count)
        }
    }
#endif
