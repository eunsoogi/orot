import Foundation
@_spi(SelectedEncounterNative) @testable import OpenAIProvider
import XCTest

final class SuspendedEncounterResponseTests: XCTestCase {
    @MainActor
    func testSelectedPlanFactoryNeverStartsDeclinedPageAndEmitsOneCompletedTerminal() async throws {
        #if (OROT_TESTS && targetEnvironment(simulator)) || (DEBUG && os(macOS))
            let client = try fixtureClient()
        #else
            // Release host coverage still exercises suspended transport and
            // one-use admission without linking the Simulator fixture factory.
            let transport = URLSessionChatGPTResponsesHTTPTransport(
                session: .shared, encounterProtocolClasses: [EncounterInertSSEProtocol.self],
            )
            let client = try responsesClient(transport)
        #endif
        let account = accountAccess()
        func page() -> ChatGPTSelectedEncounterPage {
            .init(accountID: account.issuedClientID, subject: account.subject, model: "selected-model",
                  instruction: "Generated instruction", transcript: "Generated final transcript row",
                  citations: "Generated citations", schema: "Generated schema")
        }
        let afterRefresh = SecondCheckDeclines()
        do {
            _ = try await client.prepareSelectedEncounterPage(page(), admitted: { await afterRefresh.admit() })
            XCTFail("Revocation at the refreshed boundary admitted a task.")
        } catch let error as ChatGPTResponsesError {
            XCTAssertEqual(error, .invalidRequest)
        }
        let held = try await client.prepareSelectedEncounterPage(page(), admitted: { true })
        XCTAssertTrue(EncounterInertSSEProtocol.requests.isEmpty)
        XCTAssertFalse(held.admitAndResume(admitted: { false }))
        XCTAssertFalse(held.admitAndResume(admitted: { true }))
        XCTAssertTrue(EncounterInertSSEProtocol.requests.isEmpty)

        let fresh = try await client.prepareSelectedEncounterPage(page(), admitted: { true })
        XCTAssertTrue(EncounterInertSSEProtocol.requests.isEmpty)
        XCTAssertTrue(fresh.admitAndResume(admitted: { true }))
        XCTAssertFalse(fresh.admitAndResume(admitted: { true }))
        let terminal = try await fresh.terminal()
        XCTAssertEqual(terminal.text, "Generated result")
        XCTAssertTrue(terminal.toolCalls.isEmpty)
        XCTAssertTrue(terminal.continuationItems.isEmpty)
        do {
            _ = try await fresh.terminal()
            XCTFail("The prepared task returned a second terminal.")
        } catch let error as ChatGPTResponsesError {
            XCTAssertEqual(error, .invalidRequest)
        }
        let requests = EncounterInertSSEProtocol.requests
        XCTAssertEqual(requests.count, 1)
        let delivered = try XCTUnwrap(requests.first)
        XCTAssertEqual(delivered.url, ChatGPTResponsesRequestBuilder.endpoint)
        XCTAssertEqual(delivered.httpMethod, "POST")
        XCTAssertEqual(delivered.value(forHTTPHeaderField: "Authorization"), "Bearer fixture-access-token")
        XCTAssertNil(delivered.value(forHTTPHeaderField: "Cookie"))
        let body = try XCTUnwrap(
            JSONSerialization.jsonObject(with: XCTUnwrap(EncounterInertSSEProtocol.observedBody)) as? [String: Any],
        )
        XCTAssertEqual(body["instructions"] as? String, "Generated instruction")
        XCTAssertEqual((body["input"] as? [[String: String]])?.map { $0["content"] }, [
            "Generated final transcript row", "Generated citations", "Generated schema",
        ])
        XCTAssertEqual(body["store"] as? Bool, false)
        XCTAssertNil(body["tools"])
        XCTAssertNil(body["previous_response_id"])
    }

    #if (OROT_TESTS && targetEnvironment(simulator)) || (DEBUG && os(macOS))
        private func fixtureClient() throws -> ChatGPTOAuthClient {
            let store = InMemoryChatGPTCredentialStore()
            try store.saveAccount(syntheticAccount(expiresAt: Date().addingTimeInterval(3600)))
            return .selectedEncounterFixture(credentialStore: store, protocolClass: EncounterInertSSEProtocol.self) { request in
                guard request.value(forHTTPHeaderField: "Authorization") == "Bearer fixture-access-token",
                      let data = request.httpBody,
                      let body = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
                else { return false }
                return body["model"] as? String == "selected-model"
            }
        }
    #endif
}

private actor SecondCheckDeclines {
    private var seen = false

    func admit() -> Bool {
        defer { seen = true }
        return !seen
    }
}

private final class EncounterInertSSEProtocol: URLProtocol {
    private static let lock = NSLock()
    private nonisolated(unsafe) static var started = [URLRequest]()
    private nonisolated(unsafe) static var body: Data?
    static var observedBody: Data? {
        lock.withLock { body }
    }

    static var requests: [URLRequest] {
        lock.withLock { started }
    }

    override class func canInit(with _: URLRequest) -> Bool {
        true
    }

    override class func canonicalRequest(for request: URLRequest) -> URLRequest {
        request
    }

    override func startLoading() {
        let capturedBody = Self.readBody(request)
        Self.lock.withLock {
            Self.started.append(request)
            Self.body = capturedBody
        }
        guard let url = request.url, url == ChatGPTResponsesRequestBuilder.endpoint,
              let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1",
                                             headerFields: ["Content-Type": "text/event-stream"]),
              let delta = try? deltaEvent("Generated result")
        else {
            client?.urlProtocol(self, didFailWithError: URLError(.badURL))
            return
        }
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        for chunk in sseChunks(delta + completedEvent("Generated result")) {
            client?.urlProtocol(self, didLoad: chunk)
        }
        client?.urlProtocolDidFinishLoading(self)
    }

    private static func readBody(_ request: URLRequest) -> Data? {
        if let bytes = request.httpBody {
            return bytes
        }
        guard let stream = request.httpBodyStream else { return nil }
        stream.open()
        defer { stream.close() }
        var body = Data()
        var buffer = [UInt8](repeating: 0, count: 1024)
        while true {
            let count = stream.read(&buffer, maxLength: buffer.count)
            if count < 0 {
                return nil
            }
            if count == 0 {
                return body
            }
            body.append(contentsOf: buffer.prefix(count))
        }
    }

    override func stopLoading() {}
}
