import EventKit
import Foundation

/// Owns the bounded EventKit query and captures its authorization and generation.
enum EventKitUpcomingEvents {
    static func sourceState() -> [String: String] {
        _ = ScheduleTimelineStoreInvalidation.observe
        return [
            "access": EventKitCalendarSnapshot.currentAccess(),
            "generation": ScheduleTimelineReadAuthority.shared.currentGeneration,
        ]
    }

    static func upcomingEvents(store: EKEventStore) -> [String: Any] {
        let start = Date()
        let end = Calendar.current.date(byAdding: .year, value: 1, to: start) ?? start
        return upcomingEvents(store: store, from: start, to: end)
    }

    static func upcomingEvents(store: EKEventStore, from start: Date, to end: Date) -> [String: Any] {
        let source = sourceState()
        let access = source["access"] ?? "denied"
        let predicate = store.predicateForEvents(
            withStart: start,
            end: end,
            calendars: nil,
        )
        // All readable occurrences in this one-year window are returned, without a row cap.
        let matching = (access == "fullAccess" ? store.events(matching: predicate) : [])
            .filter { $0.startDate >= start && $0.startDate < end }
            .sorted {
                if $0.startDate == $1.startDate {
                    return ($0.eventIdentifier ?? "") < ($1.eventIdentifier ?? "")
                }
                return $0.startDate < $1.startDate
            }
        let events = matching.compactMap(EventKitCalendarSnapshot.serialize)
        let current = sourceState()
        if current["access"] != access {
            // A grant during a read cannot turn an unread calendar into an
            // authorized empty result. A revocation always withholds old data.
            let withheld = access == "fullAccess" ? current : source
            return ["access": withheld["access"] ?? "denied", "events": [], "sourceState": withheld]
        }
        // Capture the generation before the read so an overlapping change cannot validate stale data.
        // A missing stable identifier cannot be revalidated; disclose any omitted occurrence.
        return [
            "access": access,
            "sourceState": source,
            "events": events,
            "query": [
                "fromInclusive": Self.fractionalTimestampFormatter.string(from: start),
                "toExclusive": Self.fractionalTimestampFormatter.string(from: end),
                "horizonYears": 1,
                "resultLimit": NSNull(),
                "complete": access == "fullAccess" && events.count == matching.count,
                "omittedEventCount": matching.count - events.count,
            ],
        ]
    }

    static func parseTimestamp(_ value: String) -> Date? {
        fractionalTimestampFormatter.date(from: value) ?? timestampFormatter.date(from: value)
    }

    private static let fractionalTimestampFormatter: ISO8601DateFormatter = {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter
    }()

    private static let timestampFormatter = ISO8601DateFormatter()
}
