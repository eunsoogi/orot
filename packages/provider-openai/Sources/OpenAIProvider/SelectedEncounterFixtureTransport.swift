#if (OROT_TESTS && targetEnvironment(simulator)) || (DEBUG && os(macOS))
    import Foundation

    public extension ChatGPTOAuthClient {
        /// The selected encounter Simulator fixture owns both transports. It can
        /// use only an admitted protected request and cannot refresh or dispatch
        /// an ordinary Responses request through a production session.
        @_spi(SelectedEncounterNative)
        static func selectedEncounterFixture(
            credentialStore: any ChatGPTCredentialStore,
            protocolClass: URLProtocol.Type,
            admits: @escaping @Sendable (URLRequest) -> Bool,
        ) -> ChatGPTOAuthClient {
            let transport = SelectedEncounterFixtureTransport(protocolClass: protocolClass, admits: admits)
            return ChatGPTOAuthClient(transport: transport, credentialStore: credentialStore, responsesTransport: transport)
        }
    }

    private struct SelectedEncounterFixtureTransport: OAuthHTTPTransport, ChatGPTResponsesHTTPTransport {
        let protocolClass: URLProtocol.Type
        let admits: @Sendable (URLRequest) -> Bool

        func prepareSuspendedEncounterPage(for request: URLRequest) throws -> SuspendedEncounterHTTP {
            guard request.url == ChatGPTResponsesRequestBuilder.endpoint, request.httpMethod == "POST",
                  request.httpBody != nil, request.httpBodyStream == nil,
                  admits(request), protocolClass.canInit(with: request)
            else { throw ChatGPTResponsesError.invalidRequest }
            // This is the session that owns the suspended task. A fail-closed
            // protocol prevents fallback if the fixture declines interception.
            return try SuspendedEncounterHTTP(
                request: request,
                protocolClasses: [protocolClass, DenyEncounterFixtureNetwork.self],
            )
        }

        func data(for _: URLRequest) async throws -> (Data, URLResponse) {
            throw ChatGPTResponsesError.transportUnavailable
        }

        func stream(for _: URLRequest) async throws -> (URLResponse, AsyncThrowingStream<Data, Error>) {
            throw ChatGPTResponsesError.transportUnavailable
        }
    }

    private final class DenyEncounterFixtureNetwork: URLProtocol {
        override class func canInit(with _: URLRequest) -> Bool {
            true
        }

        override class func canonicalRequest(for request: URLRequest) -> URLRequest {
            request
        }

        override func startLoading() {
            client?.urlProtocol(self, didFailWithError: URLError(.unsupportedURL))
        }

        override func stopLoading() {}
    }
#endif
