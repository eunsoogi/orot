@testable import Orot
import XCTest

/// Exercises the native diagnostic parser without observing HealthKit or publishing local logs.
final class HealthSyncPhaseDiagnosticsTests: OrotFailFastTestCase {
    func testTimingRequiresBothExactLaunchFlags() {
        XCTAssertFalse(HealthSyncPhaseDiagnostics.isEnabled([]))
        XCTAssertFalse(HealthSyncPhaseDiagnostics.isEnabled(["-OROT_PROVIDER_DIAGNOSTICS"]))
        XCTAssertFalse(HealthSyncPhaseDiagnostics.isEnabled(["-OROT_HEALTH_SYNC_PHASE_TIMING"]))
        XCTAssertFalse(HealthSyncPhaseDiagnostics.isEnabled([
            "-OROT_PROVIDER_DIAGNOSTICS", "-OROT_HEALTH_SYNC_PHASE_TIMING=1",
        ]))
        XCTAssertTrue(HealthSyncPhaseDiagnostics.isEnabled([
            "-OROT_PROVIDER_DIAGNOSTICS", "-OROT_HEALTH_SYNC_PHASE_TIMING",
        ]))
    }

    func testParserEmitsOnlyClosedNamesAndFourBoundedCounters() {
        XCTAssertEqual(
            HealthSyncPhaseDiagnostics.line(name: "bloodPressure", values: "10800001,1,10800000,1"),
            "OROT_HEALTH_SYNC_PHASE_TIMING feature=bloodPressure duration_ms=10800001 " +
                "page_reads=1 source_wait_ms=10800000 storage_commit_ms=1",
        )
        XCTAssertNotNil(HealthSyncPhaseDiagnostics.line(name: "sleep", values: "604800000,1000000,604800000,604800000"))
        XCTAssertNil(HealthSyncPhaseDiagnostics.line(name: "unexpected", values: "1,1,1,1"))
        for malformed in [
            "01,1,1,1", "1,+1,1,1", "1,1,1,-1", "1,1,1,1\n", "1,,1,1", "1,1,1",
            "1,1,1,1,1", "1,1000001,1,1", "604800001,1,1,1", "1,1,1,1,unexpected",
        ] {
            XCTAssertNil(HealthSyncPhaseDiagnostics.line(name: "sleep", values: malformed))
        }
    }

    func testMalformedOwnedTopicIsConsumedAndDoesNotFallBack() {
        XCTAssertTrue(HealthSyncPhaseDiagnostics.handle("health_sync_phase_timing", name: "unexpected", values: "invalid"))
        XCTAssertFalse(HealthSyncPhaseDiagnostics.handle("another_topic", name: "sleep", values: "1,1,1,1"))
    }
}
