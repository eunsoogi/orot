import Foundation

/// The request that JavaScript sends to read workout heart rate, checked before any HealthKit work.
/// Only the fixed app-owned cohort is decoded; no native IDs are present in replies.
struct WorkoutPeriodRequest {
    struct OwnedWorkout: Sendable {
        let id: UUID
        let start: Date
        let end: Date
        let sourceBundle: String
    }

    let id: String
    let from: String
    let to: String
    let period: WorkoutPeriodQuantityAccumulator.Window
    let requestedTimeZone: String?
    let timeZone: TimeZone?
    let workouts: [OwnedWorkout]
    let requireVisiblePeriodMatch: Bool

    init?(_ raw: NSDictionary) {
        guard raw.count == 4 || raw.count == 5, let id = raw["callId"] as? String,
              id.count <= 64, id.hasPrefix("workout-period-"),
              let from = raw["fromInclusive"] as? String, let to = raw["toExclusive"] as? String,
              let input = raw["workouts"] as? [[String: String]], input.count <= 512
        else { return nil }
        let iso = ISO8601DateFormatter()
        iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        guard let start = iso.date(from: from), let end = iso.date(from: to), start < end else { return nil }
        let strict = raw["workoutCohortPolicy"] as? String == "exact-visible-native-cohort"
        guard !strict || (raw.count == 5 && end.timeIntervalSince(start) <= 31 * 86400) else { return nil }
        if raw.count == 5, !strict {
            guard let chart = raw["recordsMonthChart"] as? [String: String], chart.count == 1,
                  let identifier = chart["timeZone"], identifier.count <= 64,
                  identifier.range(of: "^[A-Za-z0-9_+/-]+$", options: .regularExpression) != nil,
                  let zone = TimeZone(identifier: identifier),
                  Self.isRecordsMonth(from: start, throughExclusive: end, in: zone)
            else { return nil }
            requestedTimeZone = identifier
            timeZone = zone
        } else {
            requestedTimeZone = nil
            timeZone = nil
        }
        var workouts: [OwnedWorkout] = []
        for row in input {
            guard row.count == 4, let rawID = row["id"], let workoutID = UUID(uuidString: rawID),
                  let rawStart = row["start"], let rawEnd = row["end"],
                  let workoutStart = iso.date(from: rawStart), let workoutEnd = iso.date(from: rawEnd),
                  workoutStart < end, start < workoutEnd, workoutStart < workoutEnd,
                  let source = row["sourceBundle"], !source.isEmpty, source.count <= 256
            else { return nil }
            workouts.append(.init(id: workoutID, start: workoutStart, end: workoutEnd, sourceBundle: source))
        }
        self.id = id
        self.from = from
        self.to = to
        period = .init(start: start, end: end)
        self.workouts = workouts
        requireVisiblePeriodMatch = strict
    }

    /// The month that Records shows, with no caller-selected wide windows. `healthRecordPeriodStart` in
    /// JavaScript owns this rule: the month opens at local midnight on the day after the same date one
    /// month earlier, and a shorter month uses its last day. The caller sends the timezone of that midnight.
    private static func isRecordsMonth(from start: Date, throughExclusive end: Date, in zone: TimeZone) -> Bool {
        // The exclusive end is one millisecond after the last included instant. Work in whole milliseconds,
        // because a rounding error at midnight would select the previous day.
        let last = Date(timeIntervalSince1970: ((end.timeIntervalSince1970 * 1000).rounded() - 1) / 1000)
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        // At most 31 local days, plus the hours that the end of daylight saving time adds.
        guard end.timeIntervalSince(start) < 32 * 86400,
              let monthEarlier = calendar.date(byAdding: .month, value: -1, to: calendar.startOfDay(for: last)),
              let firstDay = calendar.date(byAdding: .day, value: 1, to: monthEarlier)
        else { return false }
        return abs(calendar.startOfDay(for: firstDay).timeIntervalSince(start)) < 0.0005
    }
}
