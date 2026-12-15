import Foundation
@testable import Orot
import XCTest

/// The host runner isolates corpora and starts a different process for each persistence read; these call the real ORT, SQLCipher and FTS probes.
final class LocalModelIntegrationTests: OrotFailFastTestCase {
    func testFreshE5RetrievalMeasurementsAndInferenceCancellation() async throws {
        try await LocalE5PreparationRegression.verify()
        let stopObserving = beginCanonicalStartupObservation()
        defer { stopObserving() }
        let result = try await run("local-e5", parameters: ["mode": "fresh"])
        try e5(result, mode: "fresh")
        XCTAssertGreaterThan(try number(result, "progressEvents"), 0)
        XCTAssertEqual(result["cancellation"] as? String, "cancelled")
        let response = try number(result, "cancellationResponseMilliseconds")
        let settlement = try number(result, "cancellationSettlementMilliseconds")
        XCTAssertGreaterThanOrEqual(response, 0)
        XCTAssertGreaterThanOrEqual(settlement, response)
    }

    func testE5IndexAndKoreanRetrievalSurviveProcessRestart() async throws {
        let result = try await run("local-e5", parameters: ["mode": "restart"])
        try e5(result, mode: "restart")
    }

    func testFreshHybridSearchPreservesFiltersLocatorsAndTemporaryTableCleanup() async throws {
        try await hybrid(run("hybrid-retrieval"), mode: "indexed")
    }

    func testHybridRetainedVectorSurvivesProcessRestartWithoutReindexing() async throws {
        try await hybrid(run("hybrid-retrieval"), mode: "reopened")
    }

    private func run(_ operation: String, parameters: [String: Any] = [:]) async throws -> [String: Any] {
        let envelope = try await TestOperationBroker.shared.request(operation, parameters: parameters)
        XCTAssertEqual(envelope["platform"] as? String, "ios")
        XCTAssertEqual(envelope["runtime"] as? String, "Hermes")
        XCTAssertEqual(envelope["syntheticCorpus"] as? Bool, true)
        let result = try XCTUnwrap(envelope["result"] as? [String: Any])
        let receipt: [String: Any] = ["hostProcessIdentifier": ProcessInfo.processInfo.processIdentifier, "result": result]
        let attachment = try XCTAttachment(data: JSONSerialization.data(withJSONObject: receipt), uniformTypeIdentifier: "public.json")
        attachment.name = "local-model-observed-result"
        attachment.lifetime = .keepAlways
        add(attachment)
        return result
    }

    private func e5(_ result: [String: Any], mode: String) throws {
        XCTAssertEqual(result["mode"] as? String, mode)
        XCTAssertEqual(result["modelIdentityMatches"] as? Bool, true)
        XCTAssertEqual(try number(result, "persistedVectorCount"), 6)
        XCTAssertGreaterThanOrEqual(try number(result, "top1"), 4)
        XCTAssertEqual(try number(result, "recallAt3"), 5)
        XCTAssertGreaterThanOrEqual(try number(result, "meanReciprocalRank"), 0.8)
        XCTAssertEqual(result["progressMonotonic"] as? Bool, true)
        XCTAssertEqual(try XCTUnwrap(result["retrievalMilliseconds"] as? [NSNumber]).count, 5)
        let runtime = try XCTUnwrap(result["runtime"] as? [String: Any])
        XCTAssertEqual(runtime["modelLoaded"] as? Bool, true)
        for key in ["downloadMilliseconds", "sessionLoadMilliseconds", "footprintAfterLoadBytes", "inferenceMilliseconds", "inferencePeakFootprintBytes"] {
            XCTAssertGreaterThanOrEqual(try number(runtime, key), 0, key)
        }
    }

    private func hybrid(_ result: [String: Any], mode: String) throws {
        XCTAssertEqual(result["mode"] as? String, mode)
        XCTAssertEqual(result["sqlCipherEnabled"] as? Bool, true)
        XCTAssertEqual(try number(result, "tempStoreMode"), 2)
        XCTAssertEqual(try number(result, "remainingVectorCount"), 1)
        // The fresh pass removes the medication vector; restart must not restore it by re-indexing.
        XCTAssertEqual(result["remainingVectorIds"] as? [String], ["hybrid-synthetic-sleep"])
        let fts = try XCTUnwrap(result["ftsOnly"] as? [String: Any])
        XCTAssertEqual(try number(fts, "lexicalRank"), 1)
        XCTAssertTrue(fts["vectorRank"] is NSNull)
        let vector = try XCTUnwrap(result["vectorOnly"] as? [String: Any])
        XCTAssertTrue(vector["lexicalRank"] is NSNull)
        XCTAssertEqual(try number(vector, "vectorRank"), 1)
        for key in ["filtersApplied", "locatorPreserved", "temporaryTablesCleaned"] {
            XCTAssertEqual(result[key] as? Bool, true, key)
        }
    }

    private func number(_ result: [String: Any], _ key: String) throws -> Double {
        let value = try XCTUnwrap(result[key] as? NSNumber, key).doubleValue
        XCTAssertTrue(value.isFinite, key)
        return value
    }
}

/// Metadata/request probes only: the reserved test host is never contacted.
final class LocalMedGemmaDownloadRequestTests: XCTestCase {
    private let host = "download.example.invalid"
    private let path = "/\(LocalMedGemmaPublisherTransfer.revision)/medgemma-2-e4b-it.litertlm"

    func testPinnedOAuthDownloadDoesNotForwardCredentials() throws {
        let request = try LocalMedGemmaPublisherTransfer.authorizedRequest("hf_mock")
        let publisher = try XCTUnwrap(request.url)
        XCTAssertEqual(publisher.host, "huggingface.co")
        XCTAssertTrue(publisher.path.contains(LocalMedGemmaPublisherTransfer.revision))
        XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer hf_mock")
        let response = try XCTUnwrap(HTTPURLResponse(url: publisher, statusCode: 302, httpVersion: nil, headerFields: nil))
        let cdn = try XCTUnwrap(URL(string: "https://cas-bridge.xethub.hf.co/file?signature=fixture"))
        let redirected = try XCTUnwrap(LocalMedGemmaPublisherTransfer.redirectRequest(from: response, to: cdn))
        XCTAssertNil(redirected.value(forHTTPHeaderField: "Authorization"))
        XCTAssertFalse(redirected.httpShouldHandleCookies)
        for raw in ["https://other.invalid/file?signed=1", "https://user@cas-bridge.xethub.hf.co/file?signed=1", "https://cas-bridge.xethub.hf.co/file"] {
            let rejected = try XCTUnwrap(URL(string: raw))
            XCTAssertNil(LocalMedGemmaPublisherTransfer.redirectRequest(from: response, to: rejected))
        }
        XCTAssertThrowsError(try LocalMedGemmaPublisherTransfer.authorizedRequest("bad\ntoken"))
    }

    @MainActor
    func testOAuthUsesExactCallbackStateAndPKCE() throws {
        let url = try XCTUnwrap(LocalMedGemmaHuggingFaceOAuth.authorizationURL(clientID: "client_demo", state: "state-demo", challenge: "challenge-demo"))
        let values = try XCTUnwrap(URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems)
        XCTAssertEqual(url.host, "huggingface.co")
        XCTAssertEqual(values.first(where: { $0.name == "scope" })?.value, "gated-repos")
        XCTAssertEqual(values.first(where: { $0.name == "code_challenge_method" })?.value, "S256")
        XCTAssertFalse(values.contains { $0.name == "client_secret" })
        let redirect = LocalMedGemmaHuggingFaceOAuth.redirect
        let good = try XCTUnwrap(URL(string: "\(redirect)?code=code-demo&state=state-demo"))
        XCTAssertEqual(LocalMedGemmaHuggingFaceOAuth.authorizationCode(good, state: "state-demo"), "code-demo")
        for raw in [
            "\(redirect)?code=code-demo&state=other",
            "\(redirect)?code=code-demo&state=state-demo&state=state-demo",
            "\(redirect)?error=access_denied&state=state-demo&code=code-demo",
            "\(redirect)/mismatch?code=code-demo&state=state-demo",
        ] {
            let rejected = try XCTUnwrap(URL(string: raw))
            XCTAssertNil(LocalMedGemmaHuggingFaceOAuth.authorizationCode(rejected, state: "state-demo"))
        }
    }

    func testExactResponseSupportsOptionalDigestButRejectsCredentialsAndPartialBytes() throws {
        let url = try XCTUnwrap(URL(string: "https://\(host)\(path)"))
        func mock(_ status: Int, _ extra: [String: String] = [:], responseURL: URL? = nil) throws -> HTTPURLResponse {
            let headers = ["Content-Length": "5", "Content-Type": "application/octet-stream"]
                .merging(extra) { _, supplied in supplied }
            return try XCTUnwrap(
                HTTPURLResponse(url: responseURL ?? url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: headers),
            )
        }
        func receive(_ response: HTTPURLResponse) throws -> (length: Int64, digest: String?) {
            try LocalMedGemmaResponseMetadata.receive(response, expectedURL: url, maximumBytes: 5)
        }
        XCTAssertEqual(try receive(mock(200)).length, 5)
        XCTAssertNil(try receive(mock(200)).digest)
        let supplied = String(repeating: "a", count: 64)
        XCTAssertEqual(try receive(mock(200, ["X-Content-SHA256": supplied])).digest, supplied)
        XCTAssertThrowsError(try receive(mock(200, ["X-Content-SHA256": "invalid"])))
        XCTAssertThrowsError(try receive(mock(206, ["Content-Range": "bytes 0-4/5"])))
        XCTAssertThrowsError(try receive(mock(401)))
        XCTAssertThrowsError(try receive(mock(200, ["Content-Encoding": "gzip"])))
        XCTAssertThrowsError(try receive(mock(200, ["Content-Length": "6"])))
        let another = try XCTUnwrap(URL(string: "https://other.example.invalid\(path)"))
        XCTAssertThrowsError(try receive(mock(200, responseURL: another)))
    }
}
