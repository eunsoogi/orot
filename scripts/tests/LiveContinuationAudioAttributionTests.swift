import Foundation
@testable import NativeSwiftRegressions
import XCTest

final class LiveContinuationAudioAttributionTests: XCTestCase {
    private func sampleTime(_ base: DispatchTime, plusMilliseconds ms: UInt64) -> DispatchTime {
        DispatchTime(uptimeNanoseconds: base.uptimeNanoseconds + ms * 1_000_000)
    }

    func testCorrelatedContinuationMeasuresResponseAudioDeltaAndFirstRenderedAudioOnce() {
        let attribution = LiveContinuationAudioAttribution()
        var samples: [(LiveContinuationAudioAttribution.Stage, UInt64)] = []
        attribution.observe = { stage, elapsed in
            samples.append((stage, elapsed))
        }
        let t0 = DispatchTime(uptimeNanoseconds: 1_000_000_000)
        let epoch = UUID()

        attribution.beginContinuation(delegationID: "del-1", continuationID: "cont-1", at: t0)
        XCTAssertTrue(attribution.observeResponseCreated(
            delegationID: "del-1",
            continuationID: "cont-1",
            responseID: "resp-1",
            at: sampleTime(t0, plusMilliseconds: 40),
        ))
        // Duplicate response.created must not re-emit.
        XCTAssertFalse(attribution.observeResponseCreated(
            delegationID: "del-1",
            continuationID: "cont-1",
            responseID: "resp-1",
            at: sampleTime(t0, plusMilliseconds: 50),
        ))
        XCTAssertTrue(attribution.observeAudioDelta(
            ["type": "session.output_audio.delta", "delegation_id": "del-1", "response_id": "resp-1"],
            captureEpoch: epoch,
            at: sampleTime(t0, plusMilliseconds: 115),
        ))
        // Second delta for the same response must not re-emit.
        XCTAssertFalse(attribution.observeAudioDelta(
            ["type": "session.output_audio.delta", "delegation_id": "del-1", "response_id": "resp-1"],
            captureEpoch: epoch,
            at: sampleTime(t0, plusMilliseconds: 120),
        ))
        XCTAssertTrue(attribution.observeRenderedOutput(
            captureEpoch: epoch,
            at: sampleTime(t0, plusMilliseconds: 135),
        ))
        // Repeated meter callback after first render must not re-emit.
        XCTAssertFalse(attribution.observeRenderedOutput(
            captureEpoch: epoch,
            at: sampleTime(t0, plusMilliseconds: 150),
        ))

        XCTAssertEqual(samples.map(\.0), [
            .continuationToResponseCreated,
            .continuationToFirstAudioDelta,
            .continuationToFirstRenderedAudio,
        ])
        XCTAssertEqual(samples.map(\.1), [40, 115, 135])
    }

    func testUnattributedAndForeignEventsNeverCorrelateByProximity() {
        let attribution = LiveContinuationAudioAttribution()
        var samples: [LiveContinuationAudioAttribution.Stage] = []
        attribution.observe = { stage, _ in samples.append(stage) }
        let t0 = DispatchTime(uptimeNanoseconds: 2_000_000_000)
        let epoch = UUID()

        attribution.beginContinuation(delegationID: "del-1", continuationID: "cont-1", at: t0)
        // Foreign delegation or continuation must be rejected.
        XCTAssertFalse(attribution.observeResponseCreated(
            delegationID: "del-other",
            continuationID: "cont-1",
            responseID: "resp-foreign",
            at: sampleTime(t0, plusMilliseconds: 10),
        ))
        XCTAssertFalse(attribution.observeResponseCreated(
            delegationID: "del-1",
            continuationID: "cont-other",
            responseID: "resp-foreign",
            at: sampleTime(t0, plusMilliseconds: 15),
        ))
        XCTAssertTrue(attribution.observeResponseCreated(
            delegationID: "del-1",
            continuationID: "cont-1",
            responseID: "resp-1",
            at: sampleTime(t0, plusMilliseconds: 20),
        ))
        // Unattributed audio delta (no response_id) must never pair by arrival order.
        XCTAssertFalse(attribution.observeAudioDelta(
            ["type": "session.output_audio.delta", "delta": "AAE="],
            captureEpoch: epoch,
            at: sampleTime(t0, plusMilliseconds: 30),
        ))
        // Foreign response_id or foreign delegation_id must be rejected.
        XCTAssertFalse(attribution.observeAudioDelta(
            ["type": "session.output_audio.delta", "response_id": "resp-other"],
            captureEpoch: epoch,
            at: sampleTime(t0, plusMilliseconds: 35),
        ))
        XCTAssertFalse(attribution.observeAudioDelta(
            ["type": "session.output_audio.delta", "delegation_id": "del-other", "response_id": "resp-1"],
            captureEpoch: epoch,
            at: sampleTime(t0, plusMilliseconds: 40),
        ))
        // Unarmed render callback must emit nothing.
        XCTAssertFalse(attribution.observeRenderedOutput(
            captureEpoch: epoch,
            at: sampleTime(t0, plusMilliseconds: 45),
        ))
        XCTAssertEqual(samples, [.continuationToResponseCreated])
    }

    func testRetirementStaleEpochAndLateFollowUpPreventCrossTurnAttribution() {
        let attribution = LiveContinuationAudioAttribution()
        var samples: [(LiveContinuationAudioAttribution.Stage, UInt64)] = []
        attribution.observe = { stage, elapsed in samples.append((stage, elapsed)) }
        let t0 = DispatchTime(uptimeNanoseconds: 3_000_000_000)
        let firstEpoch = UUID()
        let secondEpoch = UUID()

        // Retirement after audio delta cancels pending render observation.
        attribution.beginContinuation(delegationID: "del-1", continuationID: "cont-1", at: t0)
        XCTAssertTrue(attribution.observeResponseCreated(
            delegationID: "del-1",
            continuationID: "cont-1",
            responseID: "resp-1",
            at: sampleTime(t0, plusMilliseconds: 25),
        ))
        XCTAssertTrue(attribution.observeAudioDelta(
            ["type": "session.output_audio.delta", "response_id": "resp-1"],
            captureEpoch: firstEpoch,
            at: sampleTime(t0, plusMilliseconds: 50),
        ))
        // Stale epoch cannot consume the armed render.
        XCTAssertFalse(attribution.observeRenderedOutput(
            captureEpoch: secondEpoch,
            at: sampleTime(t0, plusMilliseconds: 55),
        ))
        // Stop/interrupt/mute retires pending render.
        attribution.retire()
        XCTAssertFalse(attribution.observeRenderedOutput(
            captureEpoch: firstEpoch,
            at: sampleTime(t0, plusMilliseconds: 60),
        ))

        // Late follow-up continuation supersedes any prior turn and stays isolated.
        let t1 = sampleTime(t0, plusMilliseconds: 200)
        attribution.beginContinuation(delegationID: "del-2", continuationID: "cont-2", at: t1)
        XCTAssertFalse(attribution.observeResponseCreated(
            delegationID: "del-1",
            continuationID: "cont-1",
            responseID: "resp-late",
            at: sampleTime(t1, plusMilliseconds: 10),
        ))
        XCTAssertTrue(attribution.observeResponseCreated(
            delegationID: "del-2",
            continuationID: "cont-2",
            responseID: "resp-2",
            at: sampleTime(t1, plusMilliseconds: 30),
        ))
        XCTAssertFalse(attribution.observeAudioDelta(
            ["type": "session.output_audio.delta", "response_id": "resp-1"],
            captureEpoch: secondEpoch,
            at: sampleTime(t1, plusMilliseconds: 40),
        ))
        XCTAssertTrue(attribution.observeAudioDelta(
            ["type": "session.output_audio.delta", "response_id": "resp-2"],
            captureEpoch: secondEpoch,
            at: sampleTime(t1, plusMilliseconds: 70),
        ))
        XCTAssertTrue(attribution.observeRenderedOutput(
            captureEpoch: secondEpoch,
            at: sampleTime(t1, plusMilliseconds: 95),
        ))

        XCTAssertEqual(samples.map(\.0), [
            .continuationToResponseCreated,
            .continuationToFirstAudioDelta,
            .continuationToResponseCreated,
            .continuationToFirstAudioDelta,
            .continuationToFirstRenderedAudio,
        ])
        XCTAssertEqual(samples.map(\.1), [25, 50, 30, 70, 95])
    }

    func testOutOfRangeOrNonMonotonicTimestampsAreIgnored() {
        let attribution = LiveContinuationAudioAttribution()
        var samples: [LiveContinuationAudioAttribution.Stage] = []
        attribution.observe = { stage, _ in samples.append(stage) }
        let t0 = DispatchTime(uptimeNanoseconds: 5_000_000_000)

        attribution.beginContinuation(delegationID: "del-1", continuationID: "cont-1", at: t0)
        // Elapsed > 300_000 ms is dropped even though response identity is recorded.
        XCTAssertTrue(attribution.observeResponseCreated(
            delegationID: "del-1",
            continuationID: "cont-1",
            responseID: "resp-1",
            at: sampleTime(t0, plusMilliseconds: 300_001),
        ))
        // Non-monotonic timestamp before t0 is dropped.
        XCTAssertTrue(attribution.observeAudioDelta(
            ["type": "session.output_audio.delta", "response_id": "resp-1"],
            captureEpoch: UUID(),
            at: DispatchTime(uptimeNanoseconds: t0.uptimeNanoseconds - 10_000_000),
        ))
        XCTAssertTrue(samples.isEmpty)
    }
}
