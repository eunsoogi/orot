import Foundation

public extension ChatGPTOAuthClient {
    func streamResponse(
        _ request: ChatGPTResponsesRequest,
        for account: ChatGPTAccountAccess,
    ) async throws -> AsyncThrowingStream<ChatGPTResponsesEvent, Error> {
        guard account.hasDirectPlanAccess else { throw ChatGPTOAuthError.planPermissionMissing }
        let stored = try await sessionManager.accountWithFreshAccessToken(issuedClientID: account.issuedClientID)
        try Task.checkCancellation()
        guard stored.subject == account.subject else { throw ChatGPTOAuthError.accountIdentityMismatch }
        guard stored.hasDirectPlanAccess else { throw ChatGPTOAuthError.planPermissionMissing }
        guard let accessToken = stored.credentials?.accessToken else { throw ChatGPTOAuthError.reauthorizationRequired }
        return try await openResponseStream(request, accessToken: accessToken)
    }

    func streamResponse(
        _ request: ChatGPTResponsesRequest,
        forIssuedClientID issuedClientID: String,
    ) async throws -> AsyncThrowingStream<ChatGPTResponsesEvent, Error> {
        let stored = try await sessionManager.accountWithFreshAccessToken(issuedClientID: issuedClientID)
        try Task.checkCancellation()
        guard stored.hasDirectPlanAccess else { throw ChatGPTOAuthError.planPermissionMissing }
        guard let accessToken = stored.credentials?.accessToken else { throw ChatGPTOAuthError.reauthorizationRequired }
        return try await openResponseStream(request, accessToken: accessToken)
    }

    func generateResponse(
        _ request: ChatGPTResponsesRequest,
        for account: ChatGPTAccountAccess,
    ) async throws -> ChatGPTResponsesResult {
        let events = try await streamResponse(request, for: account)
        for try await event in events {
            if case let .completed(response) = event {
                return response
            }
        }
        throw ChatGPTResponsesError.interrupted
    }

    func generateResponse(
        _ request: ChatGPTResponsesRequest,
        forIssuedClientID issuedClientID: String,
    ) async throws -> ChatGPTResponsesResult {
        let events = try await streamResponse(request, forIssuedClientID: issuedClientID)
        for try await event in events {
            if case let .completed(response) = event {
                return response
            }
        }
        throw ChatGPTResponsesError.interrupted
    }

    /// Build the exact authenticated request using the selected account. This
    /// does not resume the task; only the independently current native owner can.
    internal func prepareSuspendedEncounterPage(
        _ page: ProtectedEncounterTranscriptPage,
        issuedClientID: String,
        expectedSubject: String,
        admitted: @escaping @Sendable () async -> Bool,
    ) async throws -> PreparedEncounterResponse {
        guard page.claim(accountID: issuedClientID, accountSubject: expectedSubject),
              await admitted()
        else { throw ChatGPTResponsesError.invalidRequest }
        try Task.checkCancellation()
        let selected = try await sessionManager.accountWithFreshAccessToken(issuedClientID: issuedClientID)
        guard selected.issuedClientID == issuedClientID, selected.subject == expectedSubject,
              selected.hasDirectPlanAccess, let token = selected.credentials?.accessToken,
              await admitted()
        else { throw ChatGPTResponsesError.invalidRequest }
        try Task.checkCancellation()
        let request = try ChatGPTResponsesRequestBuilder.build(page.request, accessToken: token)
        try page.requireExactPreparedBody(request.httpBody)
        let http = try responsesTransport.prepareSuspendedEncounterPage(for: request)
        return PreparedEncounterResponse(http: http) {
            let (response, body) = try await http.response()
            let events = try await self.decodeResponseStream(response, body: body, input: page.request)
            for try await event in events {
                try Task.checkCancellation()
                switch event {
                case let .toolCall(call):
                    guard page.request.tools.contains(where: { $0.name == call.name }) else { throw ChatGPTResponsesError.invalidRequest }
                case let .completed(result):
                    guard result.toolCalls.count <= 1,
                          result.toolCalls.allSatisfy({ call in page.request.tools.contains { $0.name == call.name } }),
                          result.webSearch == nil, await admitted()
                    else { throw ChatGPTResponsesError.invalidRequest }
                    try Task.checkCancellation()
                    return ChatGPTResponsesResult(text: result.text, toolCalls: result.toolCalls, usage: result.usage)
                default: continue
                }
            }
            throw ChatGPTResponsesError.interrupted
        }
    }

    private func openResponseStream(
        _ input: ChatGPTResponsesRequest,
        accessToken: String,
    ) async throws -> AsyncThrowingStream<ChatGPTResponsesEvent, Error> {
        let request = try ChatGPTResponsesRequestBuilder.build(input, accessToken: accessToken)
        try Task.checkCancellation()

        let response: URLResponse
        let body: AsyncThrowingStream<Data, Error>
        do {
            if input.containsDirectPhoto {
                (response, body) = try await responsesTransport.streamDirectPhoto(for: request)
            } else {
                (response, body) = try await responsesTransport.stream(for: request)
            }
        } catch {
            if Self.isCancellation(error) {
                throw CancellationError()
            }
            // Only the explicit OS no-connection error establishes this cause; DNS and timeouts remain generic.
            if (error as? URLError)?.code == .notConnectedToInternet {
                throw ChatGPTResponsesError.offline
            }
            throw ChatGPTResponsesError.transportUnavailable
        }

        if input.containsDirectPhoto {
            try DirectPhotoHTTPBoundary.validate(response)
        }
        return try await decodeResponseStream(response, body: body, input: input)
    }

    private func decodeResponseStream(
        _ response: URLResponse,
        body: AsyncThrowingStream<Data, Error>,
        input: ChatGPTResponsesRequest,
    ) async throws -> AsyncThrowingStream<ChatGPTResponsesEvent, Error> {
        guard let httpResponse = response as? HTTPURLResponse else {
            throw ChatGPTResponsesError.invalidHTTPResponse
        }
        let requestID = httpResponse.value(forHTTPHeaderField: "x-request-id")
        guard (200 ... 299).contains(httpResponse.statusCode) else {
            let diagnostics = try await ResponsesHTTPFailureParser.diagnostics(
                for: body,
                statusCode: httpResponse.statusCode,
                requestID: requestID,
            )
            throw ChatGPTResponsesError.httpFailure(diagnostics)
        }
        guard httpResponse.statusCode == 200 else { throw ChatGPTResponsesError.invalidHTTPResponse }
        let contentType = httpResponse.value(forHTTPHeaderField: "content-type")?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        // The direct plan route can omit MIME metadata. Only the expected API host may use
        // the same bounded SSE decoder without it; completion/call validation remains mandatory.
        let missingExpectedType = (contentType == nil || contentType == "") && httpResponse.url?.host?.lowercased() == "api.openai.com"
        guard contentType?.hasPrefix("text/event-stream") == true || missingExpectedType else {
            // Diagnose only closed header categories; never print URLs, tokens or response content.
            if ProcessInfo.processInfo.arguments.contains("-OROT_PROVIDER_DIAGNOSTICS") {
                let mime = httpResponse.mimeType?.lowercased() ?? ""
                let category = ["application/json", "text/html", "text/plain", "application/octet-stream"].contains(mime)
                    ? mime : mime.isEmpty ? "missing" : "other"
                let host = httpResponse.url?.host?.lowercased() == "api.openai.com" ? "expected" : "other"
                NSLog("OROT_PROVIDER_DIAGNOSTIC provider=openai stage=headers status=%d content=%@ host=%@",
                      httpResponse.statusCode, category, host)
                if mime == "application/json" {
                    // The bounded parser returns structural categories only; provider code/message stays private.
                    let diagnostics = try await ResponsesHTTPFailureParser.diagnostics(
                        for: body, statusCode: httpResponse.statusCode, requestID: nil,
                    )
                    NSLog("OROT_PROVIDER_DIAGNOSTIC provider=openai stage=unexpected_json shape=%@ truncated=%d",
                          diagnostics.bodyShape ?? "unknown", diagnostics.bodyTruncated ? 1 : 0)
                }
            }
            throw ChatGPTResponsesError.invalidContentType
        }

        return AsyncThrowingStream { continuation in
            let task = Task {
                var decoder = ResponsesSSEDecoder()
                var normalizer = ResponsesEventNormalizer(requestID: requestID, publicWebSearch: input.publicWebQuery != nil)
                do {
                    for try await chunk in body {
                        try Task.checkCancellation()
                        // The decoder bounds incomplete frames; completed events do not consume a run quota.
                        for frame in try decoder.append(chunk) {
                            if let event = try normalizer.consume(frame) {
                                continuation.yield(event)
                                if case .completed = event {
                                    continuation.finish()
                                    return
                                }
                            }
                        }
                    }
                    _ = try decoder.finish()
                    guard normalizer.completed else { throw ChatGPTResponsesError.interrupted }
                    continuation.finish()
                } catch {
                    continuation.finish(throwing: error)
                }
            }
            continuation.onTermination = { @Sendable _ in task.cancel() }
        }
    }

    private static func isCancellation(_ error: Error) -> Bool {
        Task.isCancelled || error is CancellationError || (error as? URLError)?.code == .cancelled
    }
}
