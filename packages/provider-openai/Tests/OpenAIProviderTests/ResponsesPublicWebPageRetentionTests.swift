import Foundation
@testable import OpenAIProvider
import XCTest

final class ResponsesPublicWebPageRetentionTests: XCTestCase {
    func testInvalidPageMetadataDoesNotDiscardOtherCitations() throws {
        var normalizer = ResponsesEventNormalizer(requestID: nil, publicWebSearch: true)
        try PublicWebSearchTestSupport.addSearch(&normalizer, id: "ws_1")
        let longTitle = String(repeating: "a", count: 257)
        let longURL = "https://example.org/" + String(repeating: "b", count: 2029)
        XCTAssertEqual(longURL.utf8.count, 2049)
        let pages: [[String: Any]] = [
            ["url": "https://example.org/first", "title": "First"],
            ["url": longURL, "title": "Too long"],
            ["url": "https://example.org/long-title", "title": longTitle],
            ["url": "https://user:secret@example.org", "title": "Invalid"],
            ["url": "https://example.org/blank-title", "title": " "],
            ["url": "https://example.org/last", "title": "Last"],
        ]
        let annotations = pages.map { page in
            page.merging(["type": "url_citation", "start_index": 0, "end_index": 10]) { current, _ in current }
        }
        let event = try normalizer.consume(PublicWebSearchTestSupport.completion(annotations: annotations))
        guard case let .completed(result) = event else { return XCTFail("Expected completed public search") }
        XCTAssertEqual(result.text, "A public explanation.")
        XCTAssertEqual(result.webSearch?.callCount, 1)
        // Native keeps the title intact; the shared TypeScript display policy shortens it.
        XCTAssertEqual(result.webSearch?.citations, [
            ChatGPTWebCitation(url: "https://example.org/first", title: "First"),
            ChatGPTWebCitation(url: "https://example.org/long-title", title: longTitle),
            ChatGPTWebCitation(url: "https://example.org/last", title: "Last"),
        ])
        XCTAssertTrue(result.continuationItems.isEmpty)
    }

    func testMultibyteAddressUsesSharedUTF16MetadataBound() throws {
        var normalizer = ResponsesEventNormalizer(requestID: nil, publicWebSearch: true)
        try PublicWebSearchTestSupport.addSearch(&normalizer, id: "ws_1")
        let url = "https://example.org/" + String(repeating: "한", count: 2028)
        let extra = url + "한"
        XCTAssertEqual(url.utf16.count, 2048)
        XCTAssertGreaterThan(url.utf8.count, 2048)
        XCTAssertEqual(extra.utf16.count, 2049)
        let accepted: [String: Any] = [
            "type": "url_citation", "url": url, "title": "Exact multibyte page",
            "start_index": 0, "end_index": 10,
        ]
        var rejected = accepted
        rejected["url"] = extra
        let event = try normalizer.consume(PublicWebSearchTestSupport.completion(annotations: [accepted, rejected]))
        guard case let .completed(result) = event else { return XCTFail("Expected completed public search") }
        XCTAssertEqual(result.webSearch?.citations, [ChatGPTWebCitation(url: url, title: "Exact multibyte page")])
        XCTAssertEqual(result.text, "A public explanation.")
        XCTAssertTrue(result.continuationItems.isEmpty)
    }

    func testInvalidAnnotationSpanRemainsTerminalBesideAValidPage() throws {
        var normalizer = ResponsesEventNormalizer(requestID: nil, publicWebSearch: true)
        try PublicWebSearchTestSupport.addSearch(&normalizer, id: "ws_1")
        let valid: [String: Any] = [
            "type": "url_citation", "url": "https://example.org/valid", "title": "Valid",
            "start_index": 0, "end_index": 10,
        ]
        let invalid = valid.merging(["url": "https://example.org/invalid", "end_index": 9999]) { _, value in value }
        XCTAssertThrowsError(try normalizer.consume(PublicWebSearchTestSupport.completion(annotations: [valid, invalid])))
    }
}
