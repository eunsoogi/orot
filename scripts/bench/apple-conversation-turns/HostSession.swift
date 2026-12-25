import Foundation
import FoundationModels

typealias SDKSession = FoundationModels.LanguageModelSession

/// Shadows the SDK session for the unchanged shipping bridge sources compiled into this
/// host. The bridge owns the real session's lifetime, including reuse after a lookup.
/// The proxy records time, usage and the four inputs at each invocation.
/// One-shot `respond` runs through the SDK stream so time to first token is observable.
@available(macOS 27.0, *)
final class LanguageModelSession: @unchecked Sendable {
    typealias DynamicProfile = SDKSession.DynamicProfile
    typealias Profile = SDKSession.Profile
    typealias GenerationError = SDKSession.GenerationError
    typealias ToolCallError = SDKSession.ToolCallError

    private let base: SDKSession
    private let inputs: HostSessionInputs

    var isResponding: Bool {
        base.isResponding
    }

    var usage: SDKSession.Usage {
        base.usage
    }

    var transcript: Transcript {
        get { base.transcript }
        set { base.transcript = newValue }
    }

    init(instructions: String) {
        base = SDKSession(instructions: instructions)
        inputs = HostSessionInputs(instructions: instructions, tools: [], route: "plain")
    }

    init(model: some LanguageModel, instructions: String) {
        base = SDKSession(model: model, instructions: instructions)
        inputs = HostSessionInputs(instructions: instructions, tools: [], route: "plain")
    }

    init(tools: [any Tool], instructions: String) {
        base = SDKSession(tools: tools, instructions: instructions)
        inputs = HostSessionInputs(instructions: instructions, tools: tools, route: "native_tools")
    }

    /// The bridge's private callback profile keeps its instructions and tools as stored
    /// properties; reflection reads them for counting without changing the profile.
    init(profile: some DynamicProfile) {
        let fields = Dictionary(Mirror(reflecting: profile).children.compactMap { child in
            child.label.map { ($0, child.value) }
        }, uniquingKeysWith: { first, _ in first })
        base = SDKSession(profile: profile)
        inputs = HostSessionInputs(
            instructions: fields["instructions"] as? String,
            tools: fields["tools"] as? [any Tool] ?? [],
            route: (fields["required"] as? Bool) == true ? "native_required" : "native_tools",
        )
    }

    func respond(to prompt: String, options: GenerationOptions) async throws -> HostReply<String> {
        var last: HostReply<String>?
        for try await value in streamResponse(to: prompt, options: options) {
            last = HostReply(content: value.content, rawContent: value.rawContent)
        }
        guard let last else { throw HostProbe.emptyResponse }
        return last
    }

    func respond(to prompt: String, schema: GenerationSchema, includeSchemaInPrompt: Bool = true, options: GenerationOptions) async throws -> HostReply<GeneratedContent> {
        var last: GeneratedContent?
        for try await value in streamResponse(to: prompt, schema: schema, includeSchemaInPrompt: includeSchemaInPrompt, options: options) {
            last = value.rawContent
        }
        guard let last else { throw HostProbe.emptyResponse }
        return HostReply(content: last, rawContent: last)
    }

    func streamResponse(to prompt: String, options: GenerationOptions)
        -> AsyncThrowingStream<SDKSession.ResponseStream<String>.Snapshot, Error>
    {
        let record = HostProbe.open(session: inputs, prompt: prompt, schema: nil, schemaInPrompt: false, prior: base.usage)
        return relay(base.streamResponse(to: prompt, options: options), record: record)
    }

    func streamResponse(to prompt: String, schema: GenerationSchema, includeSchemaInPrompt: Bool = true, options: GenerationOptions)
        -> AsyncThrowingStream<SDKSession.ResponseStream<GeneratedContent>.Snapshot, Error>
    {
        let record = HostProbe.open(session: inputs, prompt: prompt, schema: schema, schemaInPrompt: includeSchemaInPrompt, prior: base.usage)
        return relay(base.streamResponse(to: prompt, schema: schema, includeSchemaInPrompt: includeSchemaInPrompt, options: options), record: record)
    }

    private func relay<Content: Generable>(_ stream: sending SDKSession.ResponseStream<Content>, record: HostRequestRecord)
        -> AsyncThrowingStream<SDKSession.ResponseStream<Content>.Snapshot, Error>
    {
        let session = base
        let box = HostStreamBox(stream)
        return AsyncThrowingStream { continuation in
            let task = Task {
                do {
                    var last = ""
                    for try await value in box.stream {
                        let output = (value.content as? String) ?? value.rawContent.jsonString
                        record.snapshot(value.usage, changed: output != last && !output.isEmpty)
                        last = output
                        continuation.yield(value)
                    }
                    record.end(session.usage, error: nil)
                    continuation.finish()
                } catch {
                    record.end(session.usage, error: error)
                    continuation.finish(throwing: error)
                }
            }
            continuation.onTermination = { reason in
                if case .cancelled = reason {
                    task.cancel()
                    record.end(session.usage, error: CancellationError())
                }
            }
        }
    }
}

/// `rawContent` carries the SDK's own mark of a complete reply, which the bridge checks.
struct HostReply<Content> {
    let content: Content
    let rawContent: GeneratedContent
}

@available(macOS 27.0, *)
private final class HostStreamBox<Content: Generable>: @unchecked Sendable {
    let stream: SDKSession.ResponseStream<Content>
    init(_ stream: sending SDKSession.ResponseStream<Content>) {
        self.stream = stream
    }
}
