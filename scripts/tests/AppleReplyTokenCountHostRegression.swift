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

        struct Input {
            var cachedTokenCount = 0
        }

        var output: Output
        var input = Input()
    }

    struct Reply<Content> {
        let content: Content
        let rawContent: GeneratedContent
    }

    struct GuidedSnapshot {
        let rawContent: GeneratedContent
    }

    nonisolated(unsafe) static var text = #"{"answer":"Synthetic."}"#
    static let replyTokens = 1028
    static let reasoningTokens = 300
    /// Output of an earlier reply in a session that the bridge keeps after a lookup.
    static let earlierTokens = 500
    nonisolated(unsafe) static var limits: [Int?] = []
    /// The SDK builds plain text from this content. A test takes a cut one to end the reply early.
    nonisolated(unsafe) static var plainContent: GeneratedContent?

    private(set) var usage = Usage(output: .init(totalTokenCount: 0, reasoningTokenCount: 0))
    let isResponding = false
    var transcript = Transcript()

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
        return plainReply()
    }

    private func plainReply() -> Reply<String> {
        Reply(content: Self.text, rawContent: Self.plainContent ?? GeneratedContent(Self.text))
    }

    func respond(to _: String, schema _: GenerationSchema, includeSchemaInPrompt _: Bool = true, options: GenerationOptions) async throws -> Reply<GeneratedContent> {
        generate(options)
        let content = try GeneratedContent(json: Self.text)
        return Reply(content: content, rawContent: content)
    }

    func streamResponse(to _: String, options: GenerationOptions) -> AsyncThrowingStream<Reply<String>, Error> {
        generate(options)
        return AsyncThrowingStream { $0.yield(self.plainReply()); $0.finish() }
    }

    func streamResponse(to _: String, schema _: GenerationSchema, includeSchemaInPrompt _: Bool = true, options: GenerationOptions) -> AsyncThrowingStream<GuidedSnapshot, Error> {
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
        let requests = [("plain", plain), ("guided", guided), ("tools", tools)]
        for (name, request) in requests {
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
        let kept = tools.merging([
            "kept": ["session": "synthetic", "base": "Synthetic format.", "examples": [[String]](), "history": ["Synthetic."]],
        ]) { $1 }
        try await checkKept(kept)
        let guidedRequests = if #available(macOS 27.0, *) {
            requests.dropFirst() + [("kept", kept)]
        } else {
            requests.dropFirst()
        }
        for (reply, text) in cutReplies {
            LanguageModelSession.text = text
            for (name, request) in guidedRequests {
                try await refuses("\(reply), \(name) generate") {
                    _ = try await AppleFoundationModelsSession.generate(request as NSDictionary, requestId: UUID().uuidString)
                }
                try await refuses("\(reply), \(name) stream") {
                    _ = try await AppleFoundationModelsSession.stream(request as NSDictionary, requestId: UUID().uuidString) { _ in true }
                }
            }
        }
        print("Apple reply completeness: \(cutReplies.count) cut replies refused on \(guidedRequests.count * 2) paths")
        try await checkPlainText(plain, tools: tools, recap: base)
    }

    /// Two turns of one kept session. The session first reads its fixed part with a reply of one
    /// token; each turn gets its own limit and reports its own reply alone.
    @available(macOS 26.0, *)
    static func checkKept(_ kept: [String: Any]) async throws {
        guard #available(macOS 27.0, *) else { return }
        LanguageModelSession.limits = []
        try await check(AppleFoundationModelsSession.generate(kept as NSDictionary, requestId: "generate-kept"), "kept generate")
        try await check(AppleFoundationModelsSession.stream(kept as NSDictionary, requestId: "stream-kept") { _ in true } ?? [:], "kept stream")
        guard LanguageModelSession.limits == [1, 1024, 1, 1024] else {
            throw Failure(message: "kept limits: \(LanguageModelSession.limits)")
        }
        print("Apple reply token count: 2 kept session paths passed")
    }

    /// Plain text on every path that returns it, with and without registered tools.
    @available(macOS 26.0, *)
    static func checkPlainText(_ plain: [String: Any], tools: [String: Any], recap: [String: Any]) async throws {
        var freeText = tools.merging(["mode": "tools"]) { $1 }
        freeText["nativeResponseSchema"] = nil
        let recap = recap.merging(["mode": "text", "profile": "recap-transformation"]) { $1 }
        LanguageModelSession.text = "Half a senten"
        for complete in [true, false] {
            LanguageModelSession.plainContent = complete ? nil : try GeneratedContent(json: #""Half a senten"#)
            for (name, request) in [("plain", plain), ("tools without a format", freeText), ("recap", recap)] {
                let generate = {
                    let reply = try await AppleFoundationModelsSession.generate(request as NSDictionary, requestId: UUID().uuidString)
                    guard reply["text"] as? String == "Half a senten" else { throw Failure(message: "\(name): \(reply)") }
                }
                let stream = {
                    let reply = try await AppleFoundationModelsSession.stream(request as NSDictionary, requestId: UUID().uuidString) { _ in true }
                    guard reply?["text"] as? String == "Half a senten" else { throw Failure(message: "\(name): \(reply ?? [:])") }
                }
                // The recap profile never streams.
                for work in name == "recap" ? [generate] : [generate, stream] {
                    if complete {
                        try await work()
                    } else {
                        try await refuses("cut \(name)", work)
                    }
                }
            }
        }
        print("Apple plain text completeness: 5 paths passed")
    }

    /// Report replies that ended early. The SDK closes each one into JSON that fits its format:
    /// with fewer entries, with source 1 instead of 12, with half a sentence, with fewer questions.
    static let cutReplies = [
        ("Daily Summary between two entries",
         #"{"type":"result","value":{"indexes":[0,12],"analysis":[{"kind":"interpretation","text":"Synthetic.","evidenceIndexes":[0,12]}"#),
        ("Daily Summary inside a number", #"{"type":"result","value":{"indexes":[0,1"#),
        ("Disease Possibility inside its last section",
         #"{"type":"result","value":{"answerKind":"grounded","observations":"Synthetic.","nextSteps":"Synthetic next st"#),
        ("Visit Questions between two questions",
         #"{"type":"result","value":{"status":"suggestions","questions":[{"kind":"confirmed_fact","questionText":"Synthetic?","evidenceIds":["e1"]}"#),
    ]

    @available(macOS 26.0, *)
    static func refuses(_ path: String, _ work: () async throws -> Void) async throws {
        do {
            try await work()
        } catch {
            let code = appleFoundationModelsNativeFailure(error).userInfo["code"] as? String
            guard code == "INCOMPLETE_REPLY" else { throw Failure(message: "\(path): \(code ?? "none")") }
            return
        }
        throw Failure(message: "\(path): a cut reply was taken for complete")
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
