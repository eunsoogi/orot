import Foundation

/// Takes the place of the ChatGPT client in selected-encounter-page-repeat-host.sh. The check
/// scripts each reply, so no account, network or model is used.
public final class PreparedEncounterResponse: @unchecked Sendable {
    private let reply: Result<ChatGPTResponsesResult, ChatGPTResponsesError>

    init(_ reply: Result<ChatGPTResponsesResult, ChatGPTResponsesError>) {
        self.reply = reply
    }

    @MainActor public func admitAndResume(admitted: () -> Bool) -> Bool {
        admitted()
    }

    public func cancel() {}

    public func terminal() async throws -> ChatGPTResponsesResult {
        try reply.get()
    }
}

@_spi(SelectedEncounterNative)
public struct ChatGPTSelectedEncounterPage: Equatable, Sendable {
    let fields: [String]
    let exchange: [ChatGPTResponsesMessage]

    public init(accountID: String, subject: String, model: String, instruction: String, transcript: String,
                citations: String, schema: String, tools _: [ChatGPTResponsesToolDefinition],
                exchange: [ChatGPTResponsesMessage])
    {
        fields = [accountID, subject, model, instruction, transcript, citations, schema]
        self.exchange = exchange
    }
}

public final class ChatGPTOAuthClient: @unchecked Sendable {
    private var replies: [Result<ChatGPTResponsesResult, ChatGPTResponsesError>]
    @_spi(SelectedEncounterNative) public private(set) var sent: [ChatGPTSelectedEncounterPage] = []

    public init(replies: [Result<ChatGPTResponsesResult, ChatGPTResponsesError>]) {
        self.replies = replies
    }

    @_spi(SelectedEncounterNative)
    public func prepareSelectedEncounterPage(
        _ page: ChatGPTSelectedEncounterPage, admitted: @escaping @Sendable () async -> Bool,
    ) async throws -> PreparedEncounterResponse {
        guard await admitted(), !replies.isEmpty else { throw ChatGPTResponsesError.invalidRequest }
        sent.append(page)
        return PreparedEncounterResponse(replies.removeFirst())
    }
}
