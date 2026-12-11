import EventKit
import Foundation
import React

@objc(EventKitCalendarModule)
public final class EventKitCalendarModule: RCTEventEmitter {
    private let eventStore = EKEventStore()
    private let eventQueue = DispatchQueue(label: "com.orot.calendar.event-store")
    private var eventStoreObserver: NSObjectProtocol?
    private var hasListeners = false

    @objc override public static func requiresMainQueueSetup() -> Bool {
        false
    }

    override public func constantsToExport() -> [AnyHashable: Any]! {
        ["calendarDisplayLanguage": ScheduleTimelineCalendar.displayLanguage]
    }

    override public func supportedEvents() -> [String]! {
        ["eventStoreChanged"]
    }

    override public func startObserving() {
        hasListeners = true
        eventStoreObserver = NotificationCenter.default.addObserver(
            forName: .EKEventStoreChanged,
            object: eventStore,
            queue: nil,
        ) { [weak self] _ in
            DispatchQueue.main.async {
                guard let self, self.hasListeners else { return }
                self.sendEvent(withName: "eventStoreChanged", body: nil)
            }
        }
    }

    override public func stopObserving() {
        hasListeners = false
        if let eventStoreObserver {
            NotificationCenter.default.removeObserver(eventStoreObserver)
            self.eventStoreObserver = nil
        }
    }

    @objc(requestEventAccess:rejecter:)
    public func requestEventAccess(
        _ resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock,
    ) {
        eventQueue.async {
            // Only a resolved authorization state is consent evidence; a native
            // transport error must not be silently presented as still pending.
            self.requestAccessIfNeeded { access, error in
                if error != nil, access == "notDetermined" {
                    reject("calendar_authorization_failed", "Calendar authorization did not complete.", nil)
                } else {
                    resolve(access)
                }
            }
        }
    }

    /// Sample authorization and the EventKit change generation without fetching any events.
    @objc(readEventSourceState:rejecter:)
    public func readEventSourceState(
        _ resolve: @escaping RCTPromiseResolveBlock,
        rejecter _: @escaping RCTPromiseRejectBlock,
    ) {
        eventQueue.async {
            resolve(EventKitUpcomingEvents.sourceState() as NSDictionary)
        }
    }

    @objc(listUpcomingEvents:rejecter:)
    public func listUpcomingEvents(
        _ resolve: @escaping RCTPromiseResolveBlock,
        rejecter _: @escaping RCTPromiseRejectBlock,
    ) {
        eventQueue.async {
            resolve(EventKitUpcomingEvents.upcomingEvents(store: self.eventStore) as NSDictionary)
        }
    }

    @objc(listScheduleUpcomingEvents:toExclusive:resolver:rejecter:)
    public func listScheduleUpcomingEvents(
        _ fromInclusive: String,
        toExclusive: String,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock,
    ) {
        eventQueue.async {
            guard let start = EventKitUpcomingEvents.parseTimestamp(fromInclusive),
                  let end = EventKitUpcomingEvents.parseTimestamp(toExclusive), end > start,
                  end.timeIntervalSince(start) <= 368 * 86400
            else {
                reject("invalid_calendar_window", "Invalid calendar query window.", nil)
                return
            }
            resolve(EventKitUpcomingEvents.upcomingEvents(store: self.eventStore, from: start, to: end) as NSDictionary)
        }
    }

    /// Read only: requesting OS permission remains an explicit, separate user action.
    @objc(listEventsInRange:toExclusive:resolver:rejecter:)
    public func listEventsInRange(
        _ fromInclusive: String,
        toExclusive: String,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock,
    ) {
        eventQueue.async {
            guard let start = EventKitUpcomingEvents.parseTimestamp(fromInclusive),
                  let end = EventKitUpcomingEvents.parseTimestamp(toExclusive), end > start,
                  end.timeIntervalSince(start) <= 32 * 86400
            else {
                reject("invalid_calendar_window", "Invalid calendar query window.", nil)
                return
            }
            let access = EventKitCalendarSnapshot.currentAccess()
            let result = EventKitCalendarSnapshot.eventsInRange(
                store: self.eventStore, start: start, end: end, access: access,
            )
            // Permission loss during a read must not return previously accessible titles.
            resolve(EventKitCalendarSnapshot.currentAccess() == access ? result : [
                "access": EventKitCalendarSnapshot.currentAccess(), "events": [],
            ])
        }
    }

    @objc(listScheduleEventsInRange:toExclusive:sourceOwner:resolver:rejecter:)
    public func listScheduleEventsInRange(_ from: String, toExclusive: String, sourceOwner: String,
                                          resolver resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock)
    {
        eventQueue.async {
            guard let start = EventKitUpcomingEvents.parseTimestamp(from), let end = EventKitUpcomingEvents.parseTimestamp(toExclusive),
                  end > start, end.timeIntervalSince(start) <= 32 * 86400,
                  let data = ScheduleTimelineRangeReader.read(store: self.eventStore, owner: sourceOwner, start: start, end: end)
            else { reject("schedule_calendar_source_unavailable", "Calendar source is not current.", nil); return }
            resolve(data)
        }
    }

    @objc(requestAccessAndListUpcomingEvents:rejecter:)
    public func requestAccessAndListUpcomingEvents(
        _ resolve: @escaping RCTPromiseResolveBlock,
        rejecter _: @escaping RCTPromiseRejectBlock,
    ) {
        eventQueue.async {
            self.requestAccessIfNeeded { _, _ in
                resolve(EventKitUpcomingEvents.upcomingEvents(store: self.eventStore) as NSDictionary)
            }
        }
    }

    @objc(findEvent:occurrenceDate:floatingOccurrenceAt:resolver:rejecter:)
    public func findEvent(
        _ calendarEventIdentifier: String,
        occurrenceDate: String?,
        floatingOccurrenceAt: String?,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter _: @escaping RCTPromiseRejectBlock,
    ) {
        eventQueue.async {
            let access = EventKitCalendarSnapshot.currentAccess()
            guard access == "fullAccess" else {
                resolve(["access": access, "event": NSNull()] as NSDictionary)
                return
            }
            if let floatingOccurrenceAt,
               EventKitCalendarSnapshot.date(fromFloatingDateTime: floatingOccurrenceAt) == nil
            {
                resolve(["access": access, "event": NSNull()] as NSDictionary)
                return
            }
            let event = self.findEvent(
                identifier: calendarEventIdentifier,
                occurrenceDate: occurrenceDate.flatMap(EventKitUpcomingEvents.parseTimestamp),
                floatingOccurrenceAt: floatingOccurrenceAt,
            )
            let serializedEvent: Any = if let event, let value = EventKitCalendarSnapshot.serialize(event) {
                value
            } else {
                NSNull()
            }
            resolve([
                "access": access,
                "event": serializedEvent,
            ] as NSDictionary)
        }
    }

    private func requestAccessIfNeeded(completion: @escaping (String, Error?) -> Void) {
        guard EventKitCalendarSnapshot.currentAccess() == "notDetermined" else {
            completion(EventKitCalendarSnapshot.currentAccess(), nil)
            return
        }

        let accessCompletion: (Bool, Error?) -> Void = { [weak self] _, error in
            guard let self else { return }
            eventQueue.async { completion(EventKitCalendarSnapshot.currentAccess(), error) }
        }
        if #available(iOS 17.0, *) {
            eventStore.requestFullAccessToEvents(completion: accessCompletion)
        } else {
            eventStore.requestAccess(to: .event, completion: accessCompletion)
        }
    }

    private func findEvent(
        identifier: String,
        occurrenceDate: Date?,
        floatingOccurrenceAt: String?,
    ) -> EKEvent? {
        let targetDate = floatingOccurrenceAt.flatMap(
            EventKitCalendarSnapshot.date(fromFloatingDateTime:),
        ) ?? occurrenceDate
        guard let targetDate else {
            return eventStore.event(withIdentifier: identifier)
        }

        // Match identity and date because event(withIdentifier:) returns the first recurrence.
        let start = targetDate.addingTimeInterval(-86400)
        let end = targetDate.addingTimeInterval(86400)
        let predicate = eventStore.predicateForEvents(
            withStart: start,
            end: end,
            calendars: nil,
        )
        return eventStore.events(matching: predicate).first { event in
            guard event.eventIdentifier == identifier, let candidateDate = event.occurrenceDate else {
                return false
            }
            if let floatingOccurrenceAt {
                return EventKitCalendarSnapshot.floatingDateTime(candidateDate) ==
                    floatingOccurrenceAt
            }
            return abs(candidateDate.timeIntervalSince(targetDate)) < 1
        }
    }
}
