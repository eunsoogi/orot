@testable import Orot
import XCTest

#if OROT_TESTS && targetEnvironment(simulator)
    extension RealtimeVoiceLifecycleTests {
        @MainActor
        func assertCommonV3BargeInSupersedesUnsentStockReadWithoutClosingCall() async throws {
            let f = try CommonV3RepeatFixture()
            defer { f.close() }
            let firstRequested = expectation(description: "first finished native delegation")
            f.onRequest = { firstRequested.fulfill() }
            f.delegate("first", offset: 5)
            await fulfillment(of: [firstRequested], timeout: 1)
            let first = try XCTUnwrap(f.challenge)
            f.submit(["type": "session.input_transcript.delta", "event_id": "speech", "start_ms": 10])
            XCTAssertFalse(f.pins.claim(f.owner.callID, first, f.output))
            XCTAssertTrue(f.task.frames.isEmpty)
            let secondRequested = expectation(description: "second finished native delegation")
            f.onRequest = { secondRequested.fulfill() }
            f.delegate("second", offset: 10)
            await fulfillment(of: [secondRequested], timeout: 1)
            let second = try XCTUnwrap(f.challenge)
            XCTAssertNotEqual(first, second)
            let settled = expectation(description: "successor exact wire receipt")
            f.settle(second) { XCTAssertTrue($0); settled.fulfill() }
            await f.task.drainMain()
            XCTAssertEqual(f.task.frames, ["function-second"])
            f.task.completions.removeFirst()(nil)
            await f.task.drainMain()
            XCTAssertEqual(f.task.frames, ["function-second", "response.create"])
            f.task.completions.removeFirst()(nil)
            await fulfillment(of: [settled], timeout: 1)
            XCTAssertTrue(f.task.canReceive)
        }
    }
#endif
