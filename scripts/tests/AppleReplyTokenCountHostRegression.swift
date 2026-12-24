import Foundation
import FoundationModels

/// The shipping sources extend the React module, which this check does not load.
public final class AppleFoundationModelsModule: NSObject {}

typealias SDKSession = FoundationModels.LanguageModelSession

func OrotAppleProtectionEpoch() -> String {
    "synthetic"
}

/// Stands in for the SDK session under the unchanged shipping bridge. It behaves as the
/// recorded device model did when `maximumResponseTokens` cut a reply: the reply is valid
/// JSON, no error is thrown, and only the usage shows how much was generated.
@available(macOS 26.0, *)
final class LanguageModelSession: @unchecked Sendable {
    typealias DynamicProfile = SDKSession.DynamicProfile
    typealias Profile = SDKSession.Profile
    typealias GenerationError = SDKSession.GenerationError
    typealias ToolCallError = SDKSession.ToolCallError
    struct Usage {
        struct Output {
            var totalTokenCount: Int
            var reasoningTokenCount: Int
        }

        var output: Output
    }

    struct Reply<Content> {
        let content: Content
    }

    struct GuidedSnapshot {
        let rawContent: GeneratedContent
    }

    static let text = #"{"answer":"Synthetic."}"#
    static let replyTokens = 1028
    static let reasoningTokens = 300
    /// Output of an earlier reply in a session that the bridge keeps after a lookup.
    static let earlierTokens = 500
    nonisolated(unsafe) static var limits: [Int?] = []

    private(set) var usage = Usage(output: .init(totalTokenCount: 0, reasoningTokenCount: 0))
    let isResponding = false
    let transcript = Transcript()

    init(instructions _: String) {}
    init(model _: some LanguageModel, instructions _: String) {}

    init(tools _: [any Tool], instructions _: String) {
        usage.output.totalTokenCount = Self.earlierTokens
    }

    @available(macOS 27.0, *)
    init(profile _: some DynamicProfile) {
        usage.output.totalTokenCount = Self.earlierTokens
    }

    private func generate(_ options: GenerationOptions) {
        Self.limits.append(options.maximumResponseTokens)
        usage.output.totalTokenCount += Self.replyTokens + Self.reasoningTokens
        usage.output.reasoningTokenCount += Self.reasoningTokens
    }

    func respond(to _: String, options: GenerationOptions) async throws -> Reply<String> {
        generate(options)
        return Reply(content: Self.text)
    }

    func respond(to _: String, schema _: GenerationSchema, options: GenerationOptions) async throws -> Reply<GeneratedContent> {
        generate(options)
        return try Reply(content: GeneratedContent(json: Self.text))
    }

    func streamResponse(to _: String, options: GenerationOptions) -> AsyncThrowingStream<Reply<String>, Error> {
        generate(options)
        return AsyncThrowingStream { $0.yield(Reply(content: Self.text)); $0.finish() }
    }

    func streamResponse(to _: String, schema _: GenerationSchema, options: GenerationOptions) -> AsyncThrowingStream<GuidedSnapshot, Error> {
        generate(options)
        return AsyncThrowingStream { continuation in
            do {
                try continuation.yield(GuidedSnapshot(rawContent: GeneratedContent(json: Self.text)))
                continuation.finish()
            } catch {
                continuation.finish(throwing: error)
            }
        }
    }
}

@main
enum AppleReplyTokenCountHostRegression {
    static func main() async throws {
        guard #available(macOS 26.0, *) else {
            print("Skipped: the Apple model session needs macOS 26.")
            return
        }
        let schema: [String: Any] = ["kind": "object", "name": "Reply", "properties": [
            ["name": "answer", "schema": ["kind": "string"]],
        ]]
        let base: [String: Any] = ["prompt": "Synthetic question.", "instructions": "Synthetic.", "maxOutputTokens": 1024]
        let plain = base.merging(["mode": "text"]) { $1 }
        let guided = base.merging(["mode": "structured", "schema": schema]) { $1 }
        let tools = base.merging([
            "mode": "structured", "nativeResponseSchema": schema, "nativeToolChoice": "auto",
            "nativeTools": [["name": "read_records", "description": "Synthetic.", "parameters": schema]],
        ]) { $1 }
        for (name, request) in [("plain", plain), ("guided", guided), ("tools", tools)] {
            let generated = try await AppleFoundationModelsSession.generate(request as NSDictionary, requestId: "generate-\(name)")
            try check(generated, "\(name) generate")
            let streamed = try await AppleFoundationModelsSession.stream(request as NSDictionary, requestId: "stream-\(name)") { _ in true }
            try check(streamed ?? [:], "\(name) stream")
        }
        // The SDK gets the limit of the request on every path.
        guard LanguageModelSession.limits == Array(repeating: 1024, count: 6) else {
            throw Failure(message: "limits: \(LanguageModelSession.limits)")
        }
        print("Apple reply token count: 6 paths passed")
    }

    /// The count of this reply alone: neither an earlier reply nor reasoning belongs to it.
    @available(macOS 26.0, *)
    static func check(_ reply: [String: Any], _ path: String) throws {
        let expected: Int? = if #available(macOS 27.0, *) {
            LanguageModelSession.replyTokens
        } else {
            nil
        }
        guard reply["outputTokenCount"] as? Int == expected, reply["finishReason"] as? String == "complete" else {
            throw Failure(message: "\(path): \(reply)")
        }
    }

    struct Failure: Error {
        let message: String
    }
}
