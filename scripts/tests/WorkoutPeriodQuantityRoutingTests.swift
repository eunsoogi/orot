import Foundation
@testable import NativeSwiftRegressions
import XCTest

final class WorkoutPeriodQuantityRoutingTests: XCTestCase {
    typealias Accumulator = WorkoutPeriodQuantityAccumulator

    func testRouteSeparatesSingletonsFromRealSeries() {
        XCTAssertEqual(Accumulator.retrievalRoute(quantityCount: 1), .singleton)
        XCTAssertEqual(Accumulator.retrievalRoute(quantityCount: 2), .series)
        XCTAssertNil(Accumulator.retrievalRoute(quantityCount: 0))
        XCTAssertNil(Accumulator.retrievalRoute(quantityCount: -1))
    }

    func testMixedExactAssociatedInputsKeepTheSampleWeightedPeriod() {
        let singleton = UUID()
        let series = UUID()
        let start = Date(timeIntervalSince1970: 100)
        let end = Date(timeIntervalSince1970: 400)
        let window = Accumulator.Window(start: start, end: end)
        let secondary = Accumulator.Window(start: start.addingTimeInterval(20), end: end)
        var aggregate = Accumulator(parents: [
            singleton: .init(quantityCount: 1, eligibleWindows: [window, secondary]),
            series: .init(quantityCount: 3, eligibleWindows: [window]),
        ])
        aggregate.accept(parentID: singleton, start: start, end: start, bpm: 120)
        aggregate.accept(parentID: series, start: start, end: start, bpm: 90)
        aggregate.accept(parentID: series, start: start, end: start, bpm: 90)
        aggregate.accept(parentID: series, start: end, end: end, bpm: 200)
        XCTAssertEqual(aggregate.finish(completed: true), .available(.init(sampleCount: 3, minimum: 90, mean: 100, maximum: 120)))
    }

    func testOverlappingAssociationsKeepTheSampleWeightedPartialPeriodAfterChanges() throws {
        let formatter = ISO8601DateFormatter()
        let from = try XCTUnwrap(formatter.date(from: "2035-01-02T10:00:15Z"))
        let end = try XCTUnwrap(formatter.date(from: "2035-01-04T11:00:40Z"))
        let first = Accumulator.Window(start: from, end: from.addingTimeInterval(45))
        let last = Accumulator.Window(start: end.addingTimeInterval(-40), end: end)
        let overlapping = Accumulator.Window(start: end.addingTimeInterval(-25), end: end)
        let early = UUID()
        let series = UUID()

        func period(_ earlyValue: Double?) -> Accumulator.Outcome {
            // One optional quantity on the first day, none on the middle day and
            // three on the last. Neither clipped edges nor a second link add weight.
            var links = Accumulator.Associations()
            if earlyValue != nil {
                XCTAssertEqual(links.link(early, count: 2, source: "watch", window: first), .series)
            }
            for window in [last, overlapping, last] {
                XCTAssertEqual(links.link(series, count: 4, source: "watch", window: window), .series)
            }
            XCTAssertEqual(links.counts.values.reduce(0, +), earlyValue == nil ? 4 : 6)
            XCTAssertEqual(links.windows[series], [last, overlapping])
            var aggregate = links.accumulator()
            if let earlyValue {
                let outside = from.addingTimeInterval(-1)
                aggregate.accept(parentID: early, start: outside, end: outside, bpm: 200)
                aggregate.accept(parentID: early, start: from, end: from, bpm: earlyValue)
            }
            for (seconds, bpm) in [(-30.0, 90.0), (-20, 90), (-10, 93), (0, 200)] {
                let at = end.addingTimeInterval(seconds)
                aggregate.accept(parentID: series, start: at, end: at, bpm: bpm)
            }
            return aggregate.finish(completed: true)
        }
        XCTAssertEqual(period(150), .available(.init(sampleCount: 4, minimum: 90, mean: 105.75, maximum: 150)))
        XCTAssertEqual(period(160), .available(.init(sampleCount: 4, minimum: 90, mean: 108.25, maximum: 160)))
        XCTAssertEqual(period(nil), .available(.init(sampleCount: 3, minimum: 90, mean: 91, maximum: 93)))
        XCTAssertEqual(Accumulator.Associations().accumulator().finish(completed: true), .emptyVisible)
    }

    func testConflictingLinksCannotAuthorizeTheSameHeartRateParent() {
        let start = Date(timeIntervalSince1970: 100)
        let window = Accumulator.Window(start: start, end: start.addingTimeInterval(60))
        let id = UUID()
        var links = Accumulator.Associations()
        XCTAssertEqual(links.link(id, count: 1, source: "watch", window: window), .singleton)
        XCTAssertNil(links.link(id, count: 1, source: "other", window: window))
        XCTAssertNil(links.link(id, count: 2, source: "watch", window: window))
    }

    func testWrongOrIncompleteMembershipAndCancellationNeverBecomeAnAverage() {
        let parent = UUID()
        let start = Date(timeIntervalSince1970: 100)
        let window = Accumulator.Window(start: start, end: start.addingTimeInterval(60))
        var aggregate = Accumulator(parents: [parent: .init(quantityCount: 2, eligibleWindows: [window])])
        aggregate.accept(parentID: parent, start: start, end: start, bpm: 90)
        XCTAssertEqual(aggregate.finish(completed: true), .unavailable)
        XCTAssertEqual(aggregate.finish(completed: false), .unavailable)
        aggregate.accept(parentID: UUID(), start: start, end: start, bpm: 110)
        aggregate.accept(parentID: parent, start: start, end: start, bpm: 110)
        XCTAssertEqual(aggregate.finish(completed: true), .unavailable)
    }

    func testVisibleWorkoutCohortCannotOmitNativeWorkoutsOrAdmitDuplicatedRows() {
        let first = UUID()
        let second = UUID()
        let additional = UUID()
        XCTAssertTrue(Accumulator.exactCohort(imported: [first, second], observed: [second, first]))
        XCTAssertFalse(Accumulator.exactCohort(imported: [first], observed: [first, second]))
        XCTAssertFalse(Accumulator.exactCohort(imported: [first, second], observed: [first]))
        XCTAssertFalse(Accumulator.exactCohort(imported: [first, second], observed: [first, first]))
        XCTAssertFalse(Accumulator.exactCohort(imported: [first, second], observed: [first, additional]))
        XCTAssertFalse(Accumulator.exactCohort(imported: [], observed: [additional]))
        let start = Date(timeIntervalSince1970: 100)
        let end = Date(timeIntervalSince1970: 200)
        let window = Accumulator.Window(start: start, end: end)
        XCTAssertTrue(window.overlaps(start: start.addingTimeInterval(-10), end: start.addingTimeInterval(10)))
        XCTAssertFalse(window.overlaps(start: start.addingTimeInterval(-10), end: start))
        XCTAssertFalse(window.overlaps(start: end, end: end.addingTimeInterval(10)))
    }

    func testRecordsRollingMonthUsesObservedLocalDatesAcrossDST() throws {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        func date(_ timestamp: String) throws -> Date {
            try XCTUnwrap(formatter.date(from: timestamp))
        }
        let zone = try XCTUnwrap(TimeZone(identifier: "America/Los_Angeles"))
        let start = try date("2026-03-02T07:30:00.000Z")
        let end = try date("2026-04-02T07:30:00.001Z")
        let window = Accumulator.Window(start: start, end: end)
        var rollup = try XCTUnwrap(WorkoutPeriodDailyRollup(period: window, timeZone: zone))
        let springMidnight = try date("2026-03-08T08:00:00.000Z")
        let laterThatDay = try date("2026-03-08T21:00:00.000Z")
        let lastIncluded = try date("2026-04-02T07:30:00.000Z")
        rollup.accept(start: start, bpm: 100)
        rollup.accept(start: springMidnight, bpm: 90)
        rollup.accept(start: springMidnight, bpm: 90)
        rollup.accept(start: laterThatDay, bpm: 120)
        rollup.accept(start: lastIncluded, bpm: 140)
        rollup.accept(start: end, bpm: 200)
        let days = try XCTUnwrap(rollup.verifiedDays(expectedCount: 5))
        XCTAssertEqual(days.map(\.date), ["2026-03-01", "2026-03-08", "2026-04-02"])
        XCTAssertEqual(days[0].statistics, .init(sampleCount: 1, minimum: 100, mean: 100, maximum: 100))
        XCTAssertEqual(days[1].statistics, .init(sampleCount: 3, minimum: 90, mean: 100, maximum: 120))
        XCTAssertNil(rollup.verifiedDays(expectedCount: 6))
    }
}
