import Foundation
import FoundationModels

typealias SDKSession = FoundationModels.LanguageModelSession

/// Shadows the SDK session for the unchanged shipping bridge sources compiled into this
/// host. Every model request still opens a real `SystemLanguageModel` session with the
/// bridge's instructions, tools, prompt, schema and options; this proxy only records time,
/// `usage` and the four inputs so they can be counted after the turn.
/// One-shot `respond` runs through the SDK stream so time to first token is observable.
@available(macOS 27.0, *)
final class LanguageModelSession: @unchecked Sendable {
    typealias DynamicProfile = SDKSession.DynamicProfile
    typealias Profile = SDKSession.Profile
    typealias GenerationError = SDKSession.GenerationError
    typealias ToolCallError = SDKSession.ToolCallError

    private let base: SDKSession
    private let record: HostRequestRecord

    init(instructions: String) {
        base = SDKSession(instructions: instructions)
        record = HostProbe.open(instructions: instructions, tools: [], route: "plain")
    }

    init(model: some LanguageModel, instructions: String) {
        base = SDKSession(model: model, instructions: instructions)
        record = HostProbe.open(instructions: instructions, tools: [], route: "plain")
    }

    init(tools: [any Tool], instructions: String) {
        base = SDKSession(tools: tools, instructions: instructions)
        record = HostProbe.open(instructions: instructions, tools: tools, route: "native_tools")
    }

    /// The bridge's private callback profile keeps its instructions and tools as stored
    /// properties; reflection reads them for counting without changing the profile.
    init(profile: some DynamicProfile) {
        let fields = Dictionary(Mirror(reflecting: profile).children.compactMap { child in
            child.label.map { ($0, child.value) }
        }, uniquingKeysWith: { first, _ in first })
        base = SDKSession(profile: profile)
        record = HostProbe.open(
            instructions: fields["instructions"] as? String,
            tools: fields["tools"] as? [any Tool] ?? [],
            route: (fields["required"] as? Bool) == true ? "native_required" : "native_tools",
        )
    }

    func respond(to prompt: String, options: GenerationOptions) async throws -> HostReply<String> {
        var last: String?
        for try await value in streamResponse(to: prompt, options: options) {
            last = value.content
        }
        guard let last else { throw HostProbe.emptyResponse }
        return HostReply(content: last)
    }

    func respond(to prompt: String, schema: GenerationSchema, options: GenerationOptions) async throws -> HostReply<GeneratedContent> {
        var last: GeneratedContent?
        for try await value in streamResponse(to: prompt, schema: schema, options: options) {
            last = value.rawContent
        }
        guard let last else { throw HostProbe.emptyResponse }
        return HostReply(content: last)
    }

    func streamResponse(to prompt: String, options: GenerationOptions)
        -> AsyncThrowingStream<SDKSession.ResponseStream<String>.Snapshot, Error>
    {
        record.begin(prompt: prompt, schema: nil)
        return relay(base.streamResponse(to: prompt, options: options))
    }

    func streamResponse(to prompt: String, schema: GenerationSchema, options: GenerationOptions)
        -> AsyncThrowingStream<SDKSession.ResponseStream<GeneratedContent>.Snapshot, Error>
    {
        record.begin(prompt: prompt, schema: schema)
        return relay(base.streamResponse(to: prompt, schema: schema, options: options))
    }

    private func relay<Content: Generable>(_ stream: sending SDKSession.ResponseStream<Content>)
        -> AsyncThrowingStream<SDKSession.ResponseStream<Content>.Snapshot, Error>
    {
        let record = record
        let session = base
        let box = HostStreamBox(stream)
        return AsyncThrowingStream { continuation in
            let task = Task {
                do {
                    for try await value in box.stream {
                        record.snapshot(value.usage)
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

struct HostReply<Content> {
    let content: Content
}

@available(macOS 27.0, *)
private final class HostStreamBox<Content: Generable>: @unchecked Sendable {
    let stream: SDKSession.ResponseStream<Content>
    init(_ stream: sending SDKSession.ResponseStream<Content>) {
        self.stream = stream
    }
}
