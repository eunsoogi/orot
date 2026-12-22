import Foundation
import XCTest
#if canImport(Orot)
    @testable import Orot
#elseif OROT_HOST_SWIFT_TESTS
    @testable import NativeSwiftRegressions
#endif

#if OROT_HOST_SWIFT_TESTS
    typealias AppleKeptSessionSlotTestCase = XCTestCase
#else
    typealias AppleKeptSessionSlotTestCase = OrotFailFastTestCase
#endif

private final class SyntheticSession: @unchecked Sendable {
    var isResponding = false
}

/// Session ownership with synthetic sessions, not the Foundation Models SDK.
final class AppleKeptSessionSlotTests: AppleKeptSessionSlotTestCase {
    private func slot() -> AppleKeptSessionSlot<SyntheticSession> {
        AppleKeptSessionSlot { !$0.isResponding }
    }

    private func keep(_ slot: AppleKeptSessionSlot<SyntheticSession>, _ id: String) async throws -> SyntheticSession {
        let use = try await slot.use(id)
        XCTAssertNil(use.kept)
        let session = SyntheticSession()
        XCTAssertTrue(slot.install(session, for: use))
        slot.finish(use, keep: true)
        return session
    }

    func testAnotherConversationReplacesTheOnlySession() async throws {
        let slot = slot()
        weak var first = try await keep(slot, "first")
        let next = try await slot.use("first")
        XCTAssertTrue(next.kept === first)
        slot.finish(next, keep: true)

        let second = try await keep(slot, "second")
        XCTAssertTrue(slot.current === second)
        XCTAssertFalse(slot.holds("first"))
        let again = try await slot.use("first")
        XCTAssertNil(again.kept)
        XCTAssertNil(slot.current)
    }

    func testClosingReleasesTheSessionAndARunningTurnCannotPutItBack() async throws {
        let slot = slot()
        weak var kept = try await keep(slot, "first")
        XCTAssertNotNil(kept)
        slot.release()
        XCTAssertNil(kept)

        let running = try await slot.use("second")
        slot.release()
        XCTAssertFalse(slot.install(SyntheticSession(), for: running))
        slot.finish(running, keep: true)
        XCTAssertNil(slot.current)
    }

    func testAFailedTurnIsNotKept() async throws {
        let slot = slot()
        _ = try await keep(slot, "first")
        let failed = try await slot.use("first")
        slot.finish(failed, keep: false)
        XCTAssertNil(slot.current)
    }

    func testAStoppedTurnThatNeverEndsIsReplaced() async throws {
        let slot = slot()
        let stuck = try await keep(slot, "first")
        stuck.isResponding = true
        let next = try await slot.use("first", wait: .milliseconds(20))
        XCTAssertNil(next.kept)
        XCTAssertNil(slot.current)
    }

    func testASmallRequestNeverBuildsOrReplacesASession() async throws {
        let slot = slot()
        let missing = try await slot.useExisting("first")
        XCTAssertNil(missing)
        let session = try await keep(slot, "first")
        let other = try await slot.useExisting("second")
        XCTAssertNil(other)
        let own = try await slot.useExisting("first")
        XCTAssertTrue(own?.kept === session)
    }

    func testMemoryPressureReleasesTheSession() async throws {
        let slot = slot()
        _ = try await keep(slot, "first")
        // The system signal cannot be raised here, so call what its handler calls.
        slot.releaseUnderMemoryPressure()
        XCTAssertNotNil(slot.current)
        slot.memoryPressureArrived()
        XCTAssertNil(slot.current)
    }

    func testOnlyAnAnswerThatStoppedGrowingExpires() async throws {
        let silence = AppleStreamSilence(limit: .milliseconds(300))
        let slowStart = try await silence.run(watched: true) {
            try await Task.sleep(for: .milliseconds(900))
            return "finished"
        }
        XCTAssertEqual(slowStart, "finished")
        do {
            _ = try await silence.run(watched: true) {
                silence.received("{\"text\":")
                try await Task.sleep(for: .seconds(60))
                return "never"
            }
            XCTFail("A silent answer kept running")
        } catch is AppleStreamSilence.Expired {}
    }
}
