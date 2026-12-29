import Foundation
@testable import NativeSwiftRegressions
import XCTest

/// Decodes the requests that the app's own month functions produce. `recordsWorkoutMonthRequests.test.tsx`
/// checks the same file against those functions, so neither side can change the month rule alone.
final class WorkoutPeriodRequestTests: XCTestCase {
    private struct Row: Decodable {
        struct Request: Decodable {
            let fromInclusive: String
            let toExclusive: String
            let recordsMonthChart: [String: String]
        }

        let name: String
        let request: Request
    }

    private func appRequests() throws -> [Row] {
        let path = try XCTUnwrap(ProcessInfo.processInfo.environment["OROT_RECORDS_MONTH_REQUESTS"])
        return try JSONDecoder().decode([Row].self, from: Data(contentsOf: URL(fileURLWithPath: path)))
    }

    private func decode(_ from: String, _ to: String, _ zone: String?) -> WorkoutPeriodRequest? {
        var raw: [String: Any] = [
            "callId": "workout-period-1", "fromInclusive": from, "toExclusive": to, "workouts": [[String: String]](),
        ]
        raw["recordsMonthChart"] = zone.map { ["timeZone": $0] }
        return WorkoutPeriodRequest(raw as NSDictionary)
    }

    func testEveryMonthTheAppRequestsIsAccepted() throws {
        let rows = try appRequests()
        XCTAssertGreaterThan(rows.count, 10)
        for row in rows {
            let zone = try XCTUnwrap(row.request.recordsMonthChart["timeZone"])
            guard let request = decode(row.request.fromInclusive, row.request.toExclusive, zone) else {
                XCTFail("Rejected: \(row.name)")
                continue
            }
            XCTAssertEqual(request.requestedTimeZone, zone)
            XCTAssertEqual(request.timeZone, TimeZone(identifier: zone))
            XCTAssertNotNil(try WorkoutPeriodDailyRollup(period: request.period, timeZone: XCTUnwrap(request.timeZone)))
        }
    }

    func testAnyOtherWindowIsRefusedForTheRecordsChart() {
        let end = "2026-12-29T10:25:03.121Z"
        for (start, end, zone) in [
            // One day wider, two months, a year, one day narrower and one hour away from midnight.
            ("2026-11-28T15:00:00.000Z", end, "Asia/Seoul"),
            ("2026-10-29T15:00:00.000Z", end, "Asia/Seoul"),
            ("2025-12-29T15:00:00.000Z", end, "Asia/Seoul"),
            ("2026-11-30T15:00:00.000Z", end, "Asia/Seoul"),
            ("2026-11-29T16:00:00.000Z", end, "Asia/Seoul"),
            // The same start with an end on the next local day.
            ("2026-11-29T15:00:00.000Z", "2026-12-29T15:00:00.001Z", "Asia/Seoul"),
            // Exactly one month before the end, and the midnight of another timezone.
            ("2026-11-29T10:25:03.120Z", end, "Asia/Seoul"),
            ("2026-11-29T15:00:00.000Z", end, "America/New_York"),
            ("2026-11-29T15:00:00.000Z", end, "Asia/Nowhere"),
        ] {
            XCTAssertNil(decode(start, end, zone), "\(start) to \(end) in \(zone)")
        }
    }

    func testTheMonthRuleAppliesOnlyToTheRecordsChart() {
        XCTAssertNotNil(decode("2026-12-20T10:00:00.000Z", "2026-12-21T10:00:00.000Z", nil))
        XCTAssertNil(decode("2026-12-20T10:00:00.000Z", "2026-12-21T10:00:00.000Z", "UTC"))
    }
}
