import Foundation
import React
#if canImport(FoundationModels) && !(OROT_TESTS && targetEnvironment(simulator))
    import FoundationModels
#endif

/// Keep bridge NSError metadata and event packets consistent across request paths.
func appleFoundationModelsPacket(_ type: String, _ code: String?, _ message: String?, _ status: String?) -> NSDictionary {
    var value: [String: Any] = ["type": type]
    if let code {
        value["code"] = code
    }
    if let message {
        value["message"] = message
    }
    if let status {
        value["status"] = status
    }
    return value as NSDictionary
}

func appleFoundationModelsFailure(_ code: String, _ message: String, _ status: String?) -> NSError {
    var info: [String: Any] = [NSLocalizedDescriptionKey: message, "code": code]
    if let status {
        info["status"] = status
    }
    return NSError(domain: "AppleFoundationModels", code: 1, userInfo: info)
}

func appleFoundationModelsNativeFailure(_ error: Error) -> NSError {
    // Simulator tests use the mock call boundary, so classify SDK-specific refusals only in production.
    // Preserve native safety refusals separately from app input errors and missing records.
    #if canImport(FoundationModels) && !(OROT_TESTS && targetEnvironment(simulator))
        if #available(iOS 27.0, *), let cloudError = error as? PrivateCloudComputeLanguageModel.Error {
            switch cloudError {
            case .quotaLimitReached:
                return appleFoundationModelsFailure("PCC_QUOTA_EXCEEDED", "Apple's daily PCC quota has been reached.", "quotaExceeded")
            case .networkFailure:
                return appleFoundationModelsFailure("PCC_NETWORK_UNAVAILABLE", "Private Cloud Compute could not be reached.", nil)
            case .serviceUnavailable:
                return appleFoundationModelsFailure("PCC_SERVICE_UNAVAILABLE", "Private Cloud Compute is temporarily unavailable.", "unavailable")
            @unknown default: break
            }
        }
        if #available(iOS 27.0, *),
           case .assetsUnavailable? = error as? SystemLanguageModel.Error
        {
            return appleModelAssetsUnavailable()
        }
        if #available(iOS 27.0, *), let modelError = error as? LanguageModelError {
            switch modelError {
            case .contextSizeExceeded:
                return appleContextLimitFailure()
            case .refusal, .guardrailViolation:
                return appleFoundationModelsFailure("SAFETY_REFUSAL", "The selected model declined this request.", nil)
            default: break
            }
        }
        if #available(iOS 26.0, *), let modelError = error as? LanguageModelSession.GenerationError {
            switch modelError {
            case .exceededContextWindowSize:
                return appleContextLimitFailure()
            case .refusal, .guardrailViolation:
                return appleFoundationModelsFailure("SAFETY_REFUSAL", "The selected model declined this request.", nil)
            case .assetsUnavailable:
                return appleModelAssetsUnavailable()
            default: break
            }
        }
    #endif
    let value = error as NSError
    if value.domain == "AppleFoundationModels", value.userInfo["code"] != nil {
        return value
    }
    return appleFoundationModelsFailure("GENERATION_FAILED", value.localizedDescription, nil)
}

/// Share one closed failure without retaining SDK debug data or token counts.
func appleContextLimitFailure(nativeWindowUnready: Bool = false) -> NSError {
    appleFoundationModelsFailure("CONTEXT_LIMIT_EXCEEDED", "The selected Apple model context was exceeded.", nativeWindowUnready ? "modelNotReady" : nil)
}

#if canImport(FoundationModels) && !(OROT_TESTS && targetEnvironment(simulator))
    /// Preflight is not durable: local assets can disappear during generation.
    /// Do not guess whether this was a download, disablement or storage condition.
    private func appleModelAssetsUnavailable() -> NSError {
        appleFoundationModelsFailure("APPLE_MODEL_UNAVAILABLE", "Apple's on-device model assets are unavailable.", "unavailable")
    }
#endif

/// Streaming and one-shot calls preserve the same safety, capability and availability decisions.
func appleFoundationModelsErrorPacket(_ error: Error) -> NSDictionary {
    let failure = appleFoundationModelsNativeFailure(error)
    return appleFoundationModelsPacket("error", failure.userInfo["code"] as? String,
                                       failure.localizedDescription, failure.userInfo["status"] as? String)
}

/// Classify only known error types and bridge tags; never inspect generated content or error messages.
func appleFoundationModelsFailureCategory(_ error: Error) -> String {
    let value = error as NSError
    if value.domain == "FoundationModels.GeneratedContent.ParsingError" {
        return "decoding"
    }
    if value.domain == "FoundationModels.LanguageModelSession.Error" {
        return value.code == 0 ? "concurrent_requests" : value.code == 1 ? "transcript_mutation" : "other"
    }
    if value.domain == "AppleFoundationModels" {
        let tag = value.userInfo["diagnosticCategory"] as? String
        if let tag, ["required_tool_missing", "callback_conflict", "tool_arguments", "bridge_state"].contains(tag) {
            return tag
        }
        return "bridge_failure"
    }
    var category = "other"
    #if canImport(FoundationModels) && !(OROT_TESTS && targetEnvironment(simulator))
        if #available(iOS 26.0, *), error is LanguageModelSession.ToolCallError {
            category = "tool_callback"
        } else if #available(iOS 27.0, *), let failure = error as? LanguageModelError {
            switch failure {
            case .contextSizeExceeded: category = "context_size"
            case .refusal, .guardrailViolation: category = "safety_refusal"
            case .unsupportedGenerationGuide: category = "unsupported_guide"
            case .unsupportedLanguageOrLocale: category = "unsupported_language"
            case .unsupportedCapability: category = "unsupported_capability"
            case .unsupportedTranscriptContent: category = "unsupported_transcript"
            case .rateLimited: category = "rate_limited"
            case .timeout: category = "timeout"
            default: break
            }
        } else if #available(iOS 27.0, *), error is SystemLanguageModel.Error {
            category = "assets_unavailable"
        } else if #available(iOS 26.0, *), error is GenerationSchema.SchemaError {
            category = "schema"
        } else if #available(iOS 26.0, *), let failure = error as? LanguageModelSession.GenerationError {
            switch failure {
            case .exceededContextWindowSize: category = "context_size"
            case .refusal, .guardrailViolation: category = "safety_refusal"
            case .unsupportedGuide: category = "unsupported_guide"
            case .unsupportedLanguageOrLocale: category = "unsupported_language"
            case .decodingFailure: category = "decoding"
            case .assetsUnavailable: category = "assets_unavailable"
            case .concurrentRequests: category = "concurrent_requests"
            case .rateLimited: category = "rate_limited"
            default: break
            }
        }
    #endif
    return category
}

func rejectApplePromise(_ reject: RCTPromiseRejectBlock, _ error: NSError) {
    reject(error.userInfo["code"] as? String ?? "APPLE_MODEL_ERROR", error.localizedDescription, error)
}

public extension AppleFoundationModelsModule {
    /// The bridge exposes only a terminal acknowledgement for the original owned producer.
    @objc(retireToolCallback:callId:resolver:rejecter:)
    func retireToolCallback(_ requestId: String, callId: String,
                            resolver resolve: @escaping RCTPromiseResolveBlock,
                            rejecter _: @escaping RCTPromiseRejectBlock)
    {
        Task { await resolve(AppleNativeToolRegistry.shared.retireAndWait(requestId, callId: callId)) }
    }

    /// Native counts for on-device packing. Any failure leaves JS on its estimate;
    /// the send-time check still certifies the request that is actually sent.
    @objc(countTokens:resolver:rejecter:)
    func countTokens(_ pieces: [Any], resolver resolve: @escaping RCTPromiseResolveBlock,
                     rejecter reject: @escaping RCTPromiseRejectBlock)
    {
        #if canImport(FoundationModels) && !(OROT_TESTS && targetEnvironment(simulator))
            if #available(iOS 26.4, *), let values = pieces as? [[String: Any]] {
                Task {
                    do { try await resolve(AppleNativeTokenCount.count(values)) }
                    catch { rejectApplePromise(reject, appleFoundationModelsNativeFailure(error)) }
                }
                return
            }
        #endif
        rejectApplePromise(reject, appleFoundationModelsFailure("APPLE_MODEL_UNAVAILABLE", "Native token counting is unavailable.", "unsupportedOS"))
    }
}

public extension AppleFoundationModelsModule {
    @objc func dailyProtectionEpoch() -> NSString {
        OrotAppleProtectionEpoch() as NSString
    }
}

#if os(iOS)
    public extension AppleFoundationModelsModule {
        @objc(generateEncounterPage:requestId:receipt:page:resolver:rejecter:)
        func generateEncounterPage(_ payload: NSDictionary, requestId: String, receipt: [AnyHashable: Any],
                                   page: Int, resolver resolve: @escaping RCTPromiseResolveBlock,
                                   rejecter reject: @escaping RCTPromiseRejectBlock)
        {
            guard payload["modelRoute"] == nil, payload["profile"] == nil,
                  payload["dailyOwner"] == nil, payload["dailyProtection"] == nil,
                  let mode = payload["mode"] as? String, ["structured", "mixed"].contains(mode),
                  let owner = try? JSONSerialization.data(withJSONObject: [receipt, page], options: [.sortedKeys]), let prompt = payload["prompt"] as? String
            else {
                rejectApplePromise(reject, appleFoundationModelsFailure("INVALID_REQUEST", "Invalid protected page request.", nil))
                return
            }
            let results = payload["nativeToolResults"] as? [[String: Any]] ?? []
            let calls = payload["nativeToolCalls"] as? [[String: Any]] ?? []
            guard results.count == calls.count, calls.count <= 1,
                  calls.isEmpty || (mode == "mixed" && AppleTranscriptPageProjection.admits(
                      tool: calls.first?["name"] as? String ?? "", result: results.first?["result"],
                  ))
            else {
                rejectApplePromise(reject, appleFoundationModelsFailure("INVALID_REQUEST", "Invalid page continuation.", nil))
                return
            }
            let turn = NSMutableDictionary(dictionary: payload as? [String: Any] ?? [:])
            if let output = results.first?["result"], let bytes = try? JSONSerialization.data(withJSONObject: output) {
                turn["prompt"] = prompt + "\nTool result: " + String(decoding: bytes, as: UTF8.self)
            }
            generateBound(turn, requestId: requestId, resolve: resolve, reject: reject, pageOwner: owner) { [weak self] consume in
                guard let registry = self?.moduleRegistry else { return false }
                return OrotAppleTranscriptPages.validateModelReceipt(
                    receipt, page: page, consume: consume && results.isEmpty, moduleRegistry: registry,
                ) { rows, source in
                    AppleTranscriptPageProjection.matches(prompt: prompt, rows: rows, source: source, results: results)
                }
            }
        }
    }
#endif
