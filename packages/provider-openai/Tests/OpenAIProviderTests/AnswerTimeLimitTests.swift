import Foundation
@testable import OpenAIProvider
import XCTest

/// URLSession would otherwise end an answer after 60 seconds without data or 7 days in total.
final class AnswerTimeLimitTests: XCTestCase {
    func testAnswerRequestsHaveNoIdleLimit() throws {
        let request = ChatGPTResponsesRequest(model: "gpt-test", messages: [.user("Synthetic")])
        let built = try ChatGPTResponsesRequestBuilder.build(request, accessToken: "synthetic")
        XCTAssertEqual(built.timeoutInterval, .greatestFiniteMagnitude)
        let socket = URLSessionResponsesWebSocket.request(accessToken: "synthetic")
        XCTAssertEqual(socket.timeoutInterval, .greatestFiniteMagnitude)
    }

    func testTheAnswerSessionHasNoIdleOrTotalLimit() {
        let session = ChatGPTOAuthClient.makeEphemeralSession()
        defer { session.invalidateAndCancel() }
        XCTAssertEqual(session.configuration.timeoutIntervalForRequest, .greatestFiniteMagnitude)
        XCTAssertEqual(session.configuration.timeoutIntervalForResource, .greatestFiniteMagnitude)
    }
}
