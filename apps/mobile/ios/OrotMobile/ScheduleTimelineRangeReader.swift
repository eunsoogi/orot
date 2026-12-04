import EventKit
import Foundation
import React
import UIKit

/// Called only on the existing EventKit serial worker. It does not request authorization.
enum ScheduleTimelineRangeReader {
    static func read(store: EKEventStore, owner: String, start: Date, end: Date) -> [String: Any]? {
        _ = ScheduleTimelineStoreInvalidation.observe
        let local = Calendar.current
        guard start == local.startOfDay(for: start), end == local.startOfDay(for: end),
              let first = dayIndex(start, local: local), let last = dayIndex(end, local: local),
              EventKitCalendarSnapshot.currentAccess() == "fullAccess",
              let scope = ScheduleTimelineReadAuthority.shared.begin(owner: owner, startDay: first, endDay: last)
        else { return nil }
        var data = EventKitCalendarSnapshot.eventsInRange(store: store, start: start, end: end, access: "fullAccess")
        guard EventKitCalendarSnapshot.currentAccess() == "fullAccess",
              let receipt = ScheduleTimelineReadAuthority.shared.finish(scope)
        else { return nil }
        data["sourceReceipt"] = receipt
        return data
    }

    private static func dayIndex(_ date: Date, local: Calendar) -> Int? {
        var gregorian = Calendar(identifier: .gregorian)
        gregorian.timeZone = local.timeZone
        let p = gregorian.dateComponents([.year, .month, .day], from: date)
        let key = String(format: "%04d-%02d-%02d", p.year ?? 0, p.month ?? 0, p.day ?? 0)
        return ScheduleTimelineCalendar.dayIndex(key)
    }
}

/// A queued native event may outlive the prepared data it advertised. The
/// caller must recheck logical route and projection ownership after awaiting.
extension EventKitCalendarModule {
    @objc(areScheduleTimelineSourceReceiptsCurrent:receipts:resolver:rejecter:)
    func areScheduleTimelineSourceReceiptsCurrent(
        _ sourceOwner: String, receipts: [String],
        resolver resolve: @escaping RCTPromiseResolveBlock, rejecter _: @escaping RCTPromiseRejectBlock,
    ) {
        DispatchQueue.main.async {
            // Calendar access and the prepared receipts decide; app protection does not.
            // "denied" tells the tapped schedule to withdraw its rows; false only
            // refuses a sheet whose prepared receipts are stale.
            guard EventKitCalendarSnapshot.currentAccess() == "fullAccess" else {
                resolve("denied")
                return
            }
            resolve(ScheduleTimelineReadAuthority.shared.receiptsCurrent(owner: sourceOwner, receipts: receipts))
        }
    }
}
