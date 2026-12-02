#if OROT_TESTS && targetEnvironment(simulator)
    import Foundation
    import React

    /// Synthetic-only EventKit substitute for isolated calendar test entries.
    /// Only test builds register this bridge; fixture records never reach EventKit.
    @objc(SyntheticCalendarTestModule)
    public final class SyntheticCalendarTestModule: RCTEventEmitter {
        @objc override public static func requiresMainQueueSetup() -> Bool {
            false
        }

        override public func supportedEvents() -> [String]! {
            ["eventStoreChanged"]
        }

        @objc(requestEventAccess:rejecter:)
        public func requestEventAccess(
            _ resolve: @escaping RCTPromiseResolveBlock,
            rejecter _: @escaping RCTPromiseRejectBlock,
        ) {
            resolve("fullAccess")
        }

        @objc(listUpcomingEvents:rejecter:)
        public func listUpcomingEvents(
            _ resolve: @escaping RCTPromiseResolveBlock,
            rejecter _: @escaping RCTPromiseRejectBlock,
        ) {
            resolve(["access": "fullAccess", "events": Self.events] as NSDictionary)
        }

        @objc(requestAccessAndListUpcomingEvents:rejecter:)
        public func requestAccessAndListUpcomingEvents(
            _ resolve: @escaping RCTPromiseResolveBlock,
            rejecter _: @escaping RCTPromiseRejectBlock,
        ) {
            resolve(["access": "fullAccess", "events": Self.events] as NSDictionary)
        }

        @objc(findEvent:occurrenceDate:floatingOccurrenceAt:resolver:rejecter:)
        public func findEvent(
            _ calendarEventIdentifier: String,
            occurrenceDate _: String?,
            floatingOccurrenceAt _: String?,
            resolver resolve: @escaping RCTPromiseResolveBlock,
            rejecter _: @escaping RCTPromiseRejectBlock,
        ) {
            let event = Self.events.first {
                $0["calendarEventIdentifier"] as? String == calendarEventIdentifier
            }
            resolve(["access": "fullAccess", "event": event ?? NSNull()] as NSDictionary)
        }

        /// The opt-in dense day leaves existing calendar journeys and their expectations unchanged.
        private static var events: [[String: Any]] {
            var result = baseEvents
            if UserDefaults.standard.bool(forKey: "OROT_CALENDAR_DENSE_DAY") {
                result.append(event(
                    identifier: "calendar-synthetic-followup",
                    title: "합성 후속 방문",
                    effectiveAt: "2035-06-02T02:00:00.000Z",
                    endsAt: "2035-06-02T03:00:00.000Z",
                ))
                result.append(event(
                    identifier: "calendar-synthetic-third",
                    title: "합성 세 번째 일정",
                    effectiveAt: "2035-06-02T04:00:00.000Z",
                    endsAt: "2035-06-02T05:00:00.000Z",
                ))
                result.append(event(
                    identifier: "calendar-synthetic-fourth",
                    title: "합성 네 번째 일정",
                    effectiveAt: "2035-06-02T06:00:00.000Z",
                    endsAt: "2035-06-02T07:00:00.000Z",
                ))
            }
            return result
        }

        private static let baseEvents: [[String: Any]] = [
            event(
                identifier: "calendar-synthetic-unrelated",
                title: "팀 회의 테스트 데이터",
                effectiveAt: "2035-06-01T00:00:00.000Z",
                endsAt: "2035-06-01T01:00:00.000Z",
            ),
            event(
                identifier: "calendar-synthetic-clinic",
                title: "합성 외래 방문",
                effectiveAt: "2035-06-02T00:00:00.000Z",
                endsAt: "2035-06-02T01:00:00.000Z",
            ),
        ]

        private static func event(
            identifier: String,
            title: String,
            effectiveAt: String,
            endsAt: String,
        ) -> [String: Any] {
            [
                "calendarEventIdentifier": identifier,
                "effectiveAt": effectiveAt,
                "endsAt": endsAt,
                "calendarEventSnapshot": [
                    "title": title,
                    "timeZoneIdentifier": "Asia/Seoul",
                    "isAllDay": false,
                    "floatingStartAt": NSNull(),
                    "floatingEndAt": NSNull(),
                    "occurrenceDate": NSNull(),
                    "floatingOccurrenceAt": NSNull(),
                    "isDetached": false,
                    "recurrenceRules": [[String: Any]](),
                ],
            ]
        }
    }
#endif
