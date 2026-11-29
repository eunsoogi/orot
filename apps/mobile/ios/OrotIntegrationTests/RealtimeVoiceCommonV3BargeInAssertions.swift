@testable import Orot
import XCTest

#if OROT_TESTS && targetEnvironment(simulator)
    extension RealtimeVoiceLifecycleTests {
        @MainActor
        func assertCommonV3BargeInSupersedesUnsentStockReadWithoutClosingCall() async throws {
            let f = try CommonV3RepeatFixture()
            defer { f.close() }
            f.delegate("first", offset: 5)
            let first = try XCTUnwrap(f.challenge)
            f.submit(["type": "session.input_transcript.delta", "event_id": "speech", "start_ms": 10])
            XCTAssertFalse(f.pins.claim(f.owner.callID, first, f.output))
            XCTAssertTrue(f.task.frames.isEmpty)
            f.delegate("second", offset: 10)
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
