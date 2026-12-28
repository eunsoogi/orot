import Foundation
@_spi(SelectedEncounterNative) import OpenAIProvider

/// The check offers no tools. The shipping definitions are proved by their digests elsewhere.
enum SelectedEncounterPageWire {
    struct Read: Decodable {
        struct Output: Decodable {
            let excerpts: [String]
            func object(for _: String) -> [String: Any]? {
                ["excerpts": excerpts]
            }
        }

        let id: String
        let output: Output
    }

    static func lists(_ name: String) -> Bool {
        name == "local-saved-recording-transcript"
    }

    static func tools(_: ProtectedPlanPageOwner.Binding.Roles) -> [ChatGPTResponsesToolDefinition]? {
        []
    }
}

private typealias Reply = Result<ChatGPTResponsesResult, ChatGPTResponsesError>

@main
@MainActor
enum SelectedEncounterPageRepeatRegression {
    private static let cut = Reply.failure(.incomplete(.init(reason: "max_output_tokens")))
    private static let done = Reply.success(.init(text: "done"))
    private static let read = Reply.success(.init(text: "", toolCalls: [
        .init(id: "call", name: "local-saved-recording-transcript", argumentsJSON: #"{"query":"dose"}"#),
    ]))

    static func main() async {
        // The same request follows a cut reply once, and its reply is used.
        var run = Run([cut, done])
        await run.expect(claim(), "cut")
        await run.expect(claim(), "done")
        await run.expect(claim(), nil)
        precondition(run.client.sent.count == 2 && run.client.sent[0] == run.client.sent[1])

        // Two cut replies end the page.
        run = Run([cut, cut, done])
        await run.expect(claim(), "cut")
        await run.expect(claim(), "cut")
        await run.expect(claim(), nil)
        precondition(run.client.sent.count == 2)

        // Other content, a complete reply and every other failure admit no second request.
        run = Run([cut, done])
        await run.expect(claim(), "cut")
        await run.expect(claim(transcript: "other"), nil)
        await run.expect(claim(), nil)
        precondition(run.client.sent.count == 1)
        for reply in [done, .failure(.interrupted), .failure(.incomplete(.init(reason: "content_filter")))] {
            run = Run([reply, done])
            await run.expect(claim(), reply == done ? "done" : nil)
            await run.expect(claim(), nil)
            precondition(run.client.sent.count == 1)
        }

        // The result of a lookup makes another request, which may be sent once more as well.
        let next = claim(continuation: #"{"id":"call","output":{"excerpts":["dose"]}}"#)
        run = Run([cut, read, cut, done])
        await run.expect(claim(), "cut")
        await run.expect(claim(), "call")
        await run.expect(next, "cut")
        await run.expect(next, "done")
        await run.expect(next, nil)
        precondition(run.client.sent.count == 4 && run.client.sent[2] == run.client.sent[3])
        precondition(run.client.sent[1] != run.client.sent[2])

        // Leaving the page, a closed session and a withdrawn source end the second request.
        for ending in [{ $0.session.retire($0.token) }, { $0.session.invalidate() }, { $0.owned = false }] as [(Run) -> Void] {
            run = Run([cut, done])
            await run.expect(claim(), "cut")
            ending(run)
            await run.expect(claim(), nil)
            precondition(run.client.sent.count == 1)
        }
        print("PASS: one second request for a cut transcript page on the ChatGPT plan")
    }

    static func claim(transcript: String = "page", continuation: String? = nil) -> SelectedEncounterPageClaim {
        var wire = ["instruction": "read", "transcript": transcript, "citations": "ids", "schema": "schema"]
        wire["continuation"] = continuation
        return SelectedEncounterPageClaim([
            "operation": "page:0", "source": "recording", "account": "account", "model": "model",
            "revisions": [["id": "segment", "revision": 1]], "wire": wire,
        ])!
    }

    @MainActor private final class Run {
        let client: ChatGPTOAuthClient
        var owned = true
        var token = ""
        private(set) var session: SelectedEncounterPageSession!

        init(_ replies: [Reply]) {
            client = ChatGPTOAuthClient(replies: replies)
            session = SelectedEncounterPageSession(issue: { [unowned self] in owned ? permit($0) : nil },
                                                   protection: { "protection" }, client: client)
        }

        private func permit(_ claim: SelectedEncounterPageClaim) -> ProtectedPlanPageOwner.Permit {
            let epoch = ProtectedPlanPageOwner.SettingsGeneration(String(repeating: "a", count: 64))!
            let binding = ProtectedPlanPageOwner.Binding(
                operation: claim.operation, source: claim.source, recordingRevision: Data("1".utf8),
                revisions: claim.revisions, account: claim.account, subject: Data("subject".utf8), model: claim.model,
                credentialEpoch: epoch, consentEpoch: epoch, protection: "protection", roles: claim.roles,
            )
            return .init(binding: binding, lifetimeNanoseconds: 60_000_000_000, current: { binding }, dispatchFence: { $1() })
        }

        /// Sends one request. `result` is its text, "cut", the id of its tool call, or nil when it was refused or failed.
        func expect(_ claim: SelectedEncounterPageClaim, _ result: String?, line: UInt = #line) async {
            var terminal: Any?
            if let token = await session.prepare(claim) {
                self.token = token
                precondition(session.arm(token), line: line)
                terminal = await session.completeTurn(token)
            }
            let fields = terminal as? [String: Any]
            let actual = fields?["cut"] as? Bool == true ? "cut" : fields?["id"] as? String ?? terminal as? String
            precondition(actual == result, "\(actual ?? "nil") instead of \(result ?? "nil")", line: line)
        }
    }
}
