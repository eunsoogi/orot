import Foundation
@testable import Orot
import XCTest

/// Everything received for one call is kept, however that call ends. Synthetic events only.
extension RealtimeVoiceLifecycleTests {
    private func delta(_ index: Int, _ text: String, user: Bool = true) -> [String: Any] {
        ["type": user ? "session.input_transcript.delta" : "session.output_transcript.delta",
         "event_id": "caption-\(index)", "delta": text]
    }

    private func texts(_ captions: [String: Any]?) -> [String]? {
        (captions?["lines"] as? [[String: Any]])?.compactMap { $0["text"] as? String }
    }

    func testLongCallCaptionsJoinOneSpeakerWithoutChangingACharacter() {
        let owner = LiveObservedCaptionBuffer.Owner(call: "live-1-1", session: "session", epoch: UUID())
        var buffer = LiveObservedCaptionBuffer()
        var expected = [String]()
        for index in 0 ..< 1400 {
            let text = index.isMultiple(of: 7) ? "  \n" : "합성 자막 조각 \(index)의 원문을 그대로 둡니다. 공백  유지 👩‍⚕️ "
            let turn = index / 20
            if expected.count == turn {
                expected.append("")
            }
            expected[turn] += text
            buffer.append(delta(index, text, user: turn.isMultiple(of: 2)), owner: owner)
        }
        XCTAssertGreaterThan(expected.joined().count, 40000)
        let saved = buffer.take(owner)
        XCTAssertEqual(texts(saved), expected)
        XCTAssertNil(saved?["truncated"])
        XCTAssertEqual((saved?["lines"] as? [[String: Any]])?.compactMap { $0["order"] as? Int }, Array(1 ... 70))
    }

    func testCaptionBoundStopsBeforeAWholeFragmentAndReportsIt() {
        let owner = LiveObservedCaptionBuffer.Owner(call: "live-1-1", session: "session", epoch: UUID())
        for limits in [LiveObservedCaptionBuffer.Limits(units: 5, lines: 9), .init(units: 99, lines: 1)] {
            var buffer = LiveObservedCaptionBuffer(limits: limits)
            buffer.append(delta(1, "abc"), owner: owner)
            buffer.append(delta(2, "defg", user: false), owner: owner)
            // Later text would leave an unmarked hole, so nothing follows the stop.
            buffer.append(delta(3, "h"), owner: owner)
            let saved = buffer.take(owner)
            XCTAssertEqual(texts(saved), ["abc"])
            XCTAssertEqual(saved?["truncated"] as? Bool, true)
        }
    }

    func testReadingAnOpenCallKeepsItsRecordAndItsEndingReceipt() async throws {
        let audio = Audio(), socket = Socket()
        var isForeground = true
        let ownership = AudioSessionOwnership(configure: { _, _, _ in }, setActive: { _ in })
        let call = RealtimeVoiceCall(audio: audio, socket: socket, ownership: ownership,
                                     permission: { $0(true) }, foreground: { isForeground }, emit: { _, _ in })
        await opening(call, socket: socket, id: "live-1-1")
        socket.received?(started())
        XCTAssertNil(call.observedCaptions.observed("live-1-1"))
        socket.received?(delta(1, "질문"))
        isForeground = false
        // The display never receives this answer, but the call's own record does.
        socket.received?(delta(2, "  합성 ", user: false))
        socket.received?(delta(3, "답변\n", user: false))
        XCTAssertEqual(texts(call.observedCaptions.observed("live-1-1")), ["질문", "  합성 답변\n"])
        XCTAssertNil(call.observedCaptions.observed("live-1-2"))
        socket.received?(delta(4, "저장해 줘"))
        XCTAssertEqual(texts(call.observedCaptions.observed("live-1-1"))?.count, 3)
        try call.stop("live-1-1")
        XCTAssertNil(call.observedCaptions.observed("live-1-1"))
        XCTAssertEqual(texts(call.observedCaptions.take("live-1-1")), ["질문", "  합성 답변\n", "저장해 줘"])
    }

    func testEveryCallEndingReturnsItsCaptionsOnce() async throws {
        for ending in ["graceful", "muted", "background", "failed", "retried"] {
            let audio = Audio(), socket = Socket()
            var isForeground = true, shown = 0, releaseFails = false
            let ownership = AudioSessionOwnership(configure: { _, _, _ in }, setActive: { active in
                if !active, releaseFails {
                    throw URLError(.unknown)
                }
            })
            let call = RealtimeVoiceCall(audio: audio, socket: socket, ownership: ownership,
                                         permission: { $0(true) }, foreground: { isForeground }, emit: { name, _ in
                                             shown += name == "VoiceRealtimeTranscript" ? 1 : 0
                                         })
            await opening(call, socket: socket, id: "live-1-1")
            socket.received?(started())
            socket.received?(delta(1, "안녕"))
            XCTAssertEqual(shown, 1, ending)
            var closed: [String: Any]?
            var expected = "안녕"
            switch ending {
            case "muted":
                try call.pause("live-1-1")
                socket.received?(delta(2, "하세요"))
                expected += "하세요"
                try call.stop("live-1-1", graceful: true, observedClose: { closed = $0 })
            case "background":
                isForeground = false
                socket.received?(delta(2, "하세요"))
                expected += "하세요"
                try call.stop("live-1-1")
            case "failed":
                socket.failed?()
            case "retried":
                releaseFails = true
                XCTAssertThrowsError(try call.stop("live-1-1"))
                releaseFails = false
                try call.stop("live-1-1")
            default:
                try call.stop("live-1-1", graceful: true, observedClose: { closed = $0 })
            }
            // Mute and an app switch limit only the live display, never the saved text.
            XCTAssertEqual(shown, 1, ending)
            XCTAssertNil(call.observedCaptions.take("live-1-2"), ending)
            let saved = closed ?? call.observedCaptions.take("live-1-1")
            XCTAssertEqual(texts(saved), [expected], ending)
            XCTAssertNil(call.observedCaptions.take("live-1-1"), ending)
        }
    }
}

#if OROT_TESTS && targetEnvironment(simulator)
    @MainActor
    extension RealtimeVoiceLifecycleTests {
        /// The provider can still send the last words after the close command.
        func testCaptionsBetweenCloseCommandAndConfirmationReachTheReceipt() {
            let task = ClosingCaptionSocketTask()
            let socket = RealtimeVoiceSocket(endpoint: RealtimeVoiceSocketEndpoint(networklessTask: { task }))
            defer { socket.close() }
            socket.open(model: "gpt-live-1.1", key: "synthetic")
            let delivered = expectation(description: "late caption delivered")
            let done = expectation(description: "close settles once")
            socket.finishObservedLive(sessionID: "session", late: { event in
                XCTAssertEqual(event["delta"] as? String, "마지막 말")
                delivered.fulfill()
            }, completion: { _ in done.fulfill() })
            task.push(delta(1, "마지막 말"))
            wait(for: [delivered], timeout: 2)
            socket.close()
            wait(for: [done], timeout: 1)
        }
    }

    private final class ClosingCaptionSocketTask: RealtimeVoiceSocketTask {
        private var receiver: (@Sendable (Result<URLSessionWebSocketTask.Message, Error>) -> Void)?

        func push(_ event: [String: Any]) {
            guard let data = try? JSONSerialization.data(withJSONObject: event) else { return }
            receiver?(.success(.data(data)))
        }

        func resume() {}
        func send(_: URLSessionWebSocketTask.Message, completionHandler _: @escaping @Sendable (Error?) -> Void) {}
        func receive(completionHandler: @escaping @Sendable (Result<URLSessionWebSocketTask.Message, Error>) -> Void) {
            receiver = completionHandler
        }

        func cancel(with _: URLSessionWebSocketTask.CloseCode, reason _: Data?) {}
    }
#endif
