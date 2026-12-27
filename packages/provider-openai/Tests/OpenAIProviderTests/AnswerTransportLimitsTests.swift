import Foundation
@testable import OpenAIProvider
import XCTest

/// Answers, reports and public searches of a ChatGPT plan all use these requests and sessions.
final class AnswerTransportLimitsTests: XCTestCase {
    func testEveryRequestAndSessionUsesTheSamePair() throws {
        for input in [text, photo, search] {
            let built = try ChatGPTResponsesRequestBuilder.build(input, accessToken: "synthetic")
            XCTAssertEqual(built.timeoutInterval, 86400)
        }
        XCTAssertEqual(URLSessionResponsesWebSocket.request(accessToken: "synthetic").timeoutInterval, 86400)
        let session = ChatGPTOAuthClient.makeEphemeralSession()
        defer { session.invalidateAndCancel() }
        XCTAssertEqual(session.configuration.timeoutIntervalForRequest, 86400)
        XCTAssertEqual(session.configuration.timeoutIntervalForResource, 604_800)
    }

    func testRepliesCompleteAfterSilence() async throws {
        try await completeAfterSilence(1)
    }

    /// Waits in real time for longer than the former limit of 180 seconds.
    func testRepliesCompleteAfterMoreThanThreeMinutesOfSilence() async throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["OROT_FULL_TIME_LIMITS"] == "1",
                          "set OROT_FULL_TIME_LIMITS=1 to wait 185 seconds")
        try await completeAfterSilence(185)
    }

    /// Proves that the silent service below is subject to the limit of a request.
    func testAShorterLimitWouldEndTheSameSilence() async throws {
        let session = silentSession()
        defer { session.invalidateAndCancel() }
        var request = try request(text, silence: 20, inTheMiddle: false)
        request.timeoutInterval = 1
        do {
            _ = try await URLSessionChatGPTResponsesHTTPTransport(session: session).stream(for: request)
            XCTFail("Expected the shorter limit to end the request")
        } catch {
            XCTAssertEqual((error as? URLError)?.code, .timedOut)
        }
    }

    func testAReachedLimitIsALostConnection() async throws {
        for code in [URLError.timedOut, .networkConnectionLost] {
            let client = try responsesClient(FailingTransport(code: code))
            do {
                _ = try await client.streamResponse(text, for: accountAccess())
                XCTFail("Expected a transport failure")
            } catch {
                XCTAssertEqual(error as? ChatGPTResponsesError, .transportUnavailable)
            }
        }
    }

    private let text = ChatGPTResponsesRequest(model: "gpt-test", messages: [.user("Synthetic")])
    private let search = ChatGPTResponsesRequest(model: "gpt-test", messages: [], publicWebQuery: "Synthetic public topic")
    private let photo = ChatGPTResponsesRequest(model: "gpt-6.2-sol", messages: [
        .userPhoto(text: "", normalizedJPEG: Data([0xFF, 0xD8, 0xFF, 0xD9])),
    ])

    private func silentSession() -> URLSession {
        let shipped = ChatGPTOAuthClient.makeEphemeralSession()
        defer { shipped.invalidateAndCancel() }
        let configuration = shipped.configuration
        configuration.protocolClasses = [SilentReplyProtocol.self]
        return URLSession(configuration: configuration)
    }

    private func request(_ input: ChatGPTResponsesRequest, silence: Int, inTheMiddle: Bool) throws -> URLRequest {
        var request = try ChatGPTResponsesRequestBuilder.build(input, accessToken: "synthetic")
        request.setValue(String(silence), forHTTPHeaderField: SilentReplyProtocol.silence)
        request.setValue(inTheMiddle ? "1" : nil, forHTTPHeaderField: SilentReplyProtocol.middle)
        return request
    }

    private func completeAfterSilence(_ seconds: Int) async throws {
        let session = silentSession()
        defer { session.invalidateAndCancel() }
        let transport = URLSessionChatGPTResponsesHTTPTransport(session: session)
        try await withThrowingTaskGroup(of: Void.self) { group in
            for input in [text, photo, search] {
                for inTheMiddle in [false, true] {
                    let request = try request(input, silence: seconds, inTheMiddle: inTheMiddle)
                    group.addTask {
                        let started = ContinuousClock.now
                        let (_, body) = input.containsDirectPhoto
                            ? try await transport.streamDirectPhoto(for: request)
                            : try await transport.stream(for: request)
                        var received = Data()
                        for try await chunk in body {
                            received.append(chunk)
                        }
                        XCTAssertEqual(received, SilentReplyProtocol.reply)
                        XCTAssertGreaterThanOrEqual(ContinuousClock.now - started, .seconds(seconds))
                    }
                }
            }
            try await group.waitForAll()
        }
    }
}

private struct FailingTransport: ChatGPTResponsesHTTPTransport {
    let code: URLError.Code

    func stream(for _: URLRequest) async throws -> (URLResponse, AsyncThrowingStream<Data, Error>) {
        throw URLError(code)
    }
}

/// Synthetic service with no network. It is silent before its reply or in the middle of it.
private final class SilentReplyProtocol: URLProtocol, @unchecked Sendable {
    static let silence = "X-Test-Silence"
    static let middle = "X-Test-Middle"
    static let reply = Data("data: {}\n\ndata: {}\n\n".utf8)
    private let queue = DispatchQueue(label: "silent-reply")
    private var stopped = false

    override static func canInit(with _: URLRequest) -> Bool {
        true
    }

    override static func canonicalRequest(for request: URLRequest) -> URLRequest {
        request
    }

    override func startLoading() {
        let seconds = Int(request.value(forHTTPHeaderField: Self.silence) ?? "") ?? 0
        let half = Self.reply.count / 2
        if request.value(forHTTPHeaderField: Self.middle) == nil {
            send(after: seconds) { self.open(); self.load(Self.reply); self.finish() }
        } else {
            send(after: 0) { self.open(); self.load(Self.reply.prefix(half)) }
            send(after: seconds) { self.load(Self.reply.suffix(half)); self.finish() }
        }
    }

    override func stopLoading() {
        queue.sync { stopped = true }
    }

    private func send(after seconds: Int, _ work: @escaping @Sendable () -> Void) {
        queue.asyncAfter(deadline: .now() + .seconds(seconds)) { [self] in
            if !stopped {
                work()
            }
        }
    }

    private func open() {
        let response = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil,
                                       headerFields: ["Content-Type": "text/event-stream"])!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
    }

    private func load(_ data: Data) {
        client?.urlProtocol(self, didLoad: data)
    }

    private func finish() {
        client?.urlProtocolDidFinishLoading(self)
    }
}
