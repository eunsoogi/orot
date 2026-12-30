import Foundation

// Doubles for UIKit, EventKit and the file ports. `native-display-hosts.mjs` puts the shipping
// members at the `@@` markers.
typealias RCTPromiseResolveBlock = (Any?) -> Void
typealias RCTPromiseRejectBlock = (String?, String?, Error?) -> Void

enum Activation { case foregroundActive, foregroundInactive, background }
class UIScene: NSObject {
    static let willDeactivateNotification = Notification.Name("scene.willDeactivate")
    static let didActivateNotification = Notification.Name("scene.didActivate")
    static let didEnterBackgroundNotification = Notification.Name("scene.didEnterBackground")
    var activationState = Activation.foregroundActive
}

final class UIWindowScene: UIScene {}
final class UIWindow: NSObject {
    static let didBecomeKeyNotification = Notification.Name("window.didBecomeKey")
    static let didResignKeyNotification = Notification.Name("window.didResignKey")
    var isKeyWindow = true
    var windowScene: UIWindowScene? = .init()
}

@MainActor final class UIApplication {
    static let shared = UIApplication()
    nonisolated static let protectedDataWillBecomeUnavailableNotification = Notification.Name("lock")
    nonisolated static let protectedDataDidBecomeAvailableNotification = Notification.Name("unlock")
    nonisolated static let willResignActiveNotification = Notification.Name("app.willResignActive")
    nonisolated static let didEnterBackgroundNotification = Notification.Name("app.didEnterBackground")
    var applicationState = Activation.foregroundActive
    var isProtectedDataAvailable = true
}

enum EventKitCalendarSnapshot {
    nonisolated(unsafe) static var access = "fullAccess"
    static func currentAccess() -> String {
        access
    }
}

enum ScheduleTimelineCalendar {
    static func dayIndex(_ date: String) -> Int? {
        Int(date)
    }
}

struct ScheduleTimelinePresentation {
    struct Day { let date: String }
    let revision: Int32
    let days: [Day]
    let sourceReceipts: [String]
}

final class Pinch {
    let isPinching = false
    func detach() {}
}

struct List { var isScrollEnabled = true }

@MainActor final class Schedule: NSObject {
    var list = List(), pinch: Pinch?, window: UIWindow? = .init()
    var presentation: ScheduleTimelinePresentation?, pending: ScheduleTimelinePresentation?
    var days: [String: ScheduleTimelinePresentation.Day] = [:]
    var acceptedRevision: Int32 = 0, sessionRevision: Int32 = 1, retiredSessionRevision: Int32 = 0
    var activeForRoute = true, sceneParked = false, entryWeek: Int?
    var sourceOwner: String?, publishedSourceOwner: String?
    var eventSink: ((String, NSDictionary) -> Void)?
    var shownDays = 0
    func refreshVisibleCells() {
        shownDays = days.count
    }

    override init() {
        super.init()
        // @@ observers @@
    }

    // @@ lifecycle @@

    func open(_ opened: () -> Void) {
        // @@ tap @@
        opened()
    }

    /// Shows one day that a finished read of this owner allows.
    static func showingOneDay() -> Schedule {
        EventKitCalendarSnapshot.access = "fullAccess"
        let authority = ScheduleTimelineReadAuthority.shared, view = Schedule()
        let owner = authority.issueOwner()!
        let receipt = authority.finish(authority.begin(owner: owner, startDay: 10, endDay: 15)!)!
        view.sourceOwner = owner
        view.publishedSourceOwner = owner
        view.presentation = .init(revision: 1, days: [.init(date: "12")], sourceReceipts: [receipt])
        view.days = ["12": .init(date: "12")]
        view.refreshVisibleCells()
        return view
    }

    var showsItsDay: Bool {
        presentation != nil && days.count == 1 && shownDays == 1
    }

    var isEmpty: Bool {
        presentation == nil && days.isEmpty && shownDays == 0
    }
}

@MainActor final class CalendarModule {
    // @@ receipts @@

    func answer(_ owner: String, _ receipts: [String]) async -> Any? {
        await withCheckedContinuation { (done: CheckedContinuation<Answer, Never>) in
            areScheduleTimelineSourceReceiptsCurrent(owner, receipts: receipts,
                                                     resolver: { done.resume(returning: Answer(value: $0)) },
                                                     rejecter: { _, _, _ in })
        }.value
    }
}

struct Answer: @unchecked Sendable { let value: Any? }

struct ConversationStoredPhotoFiles {
    static func local() throws -> Self {
        Self()
    }

    func read(reply: String, session: String, current: () -> Bool) throws -> [String]? {
        current() ? [reply + session] : nil
    }
}

@MainActor final class StoredPhotoModule {
    nonisolated static let worker = DispatchQueue(label: "stored-photos")
    // @@ storedPhoto @@

    func answer() async -> [String]? {
        await withCheckedContinuation { (done: CheckedContinuation<Answer, Never>) in
            read("reply", session: "session", resolver: { done.resume(returning: Answer(value: $0)) },
                 rejecter: { _, _, _ in })
        }.value as? [String]
    }
}

enum MealPhotoFileStoreFailure: Error { case invalidIdentifier }
struct MealPhotoFileStore {
    enum Variant: String { case display, thumbnail, stamped }
    func existingFileURL(_ id: String, _ variant: Variant) throws -> URL {
        URL(fileURLWithPath: "/\(variant.rawValue)/\(id)")
    }
}

enum ConversationPhotoNormalizer {
    static func normalize(pickerURL: URL) throws -> Data {
        Data(pickerURL.path.utf8)
    }
}

enum MealPhotos {
    static let maximumPhotos = 3
    static let maximumTotalBytes = 4 * 1024 * 1024
    // @@ cleanPhotos @@
}

@main struct NativeDisplayHostRegression {
    @MainActor static var cases = 0, failures = 0
    @MainActor static func check(_ name: String, _ passed: Bool) {
        cases += 1
        guard !passed else { return }
        failures += 1
        print("FAIL", name)
    }

    @MainActor static func main() async throws {
        let center = NotificationCenter.default

        let locked = Schedule.showingOneDay(), app = UIApplication.shared
        app.isProtectedDataAvailable = false
        center.post(name: UIApplication.protectedDataWillBecomeUnavailableNotification, object: app)
        check("a lock keeps the shown days", locked.showsItsDay && !locked.sceneParked)
        app.applicationState = .background
        locked.window!.windowScene!.activationState = .background
        for name in [UIApplication.willResignActiveNotification, UIApplication.didEnterBackgroundNotification] {
            center.post(name: name, object: app)
        }
        center.post(name: UIScene.willDeactivateNotification, object: locked.window!.windowScene)
        center.post(name: UIScene.didEnterBackgroundNotification, object: locked.window!.windowScene)
        check("leaving the app parks and keeps the shown days", locked.showsItsDay && locked.sceneParked)
        let photo = await StoredPhotoModule().answer()
        check("a stored photo is read in the background and during a lock", photo == ["replysession"])
        app.isProtectedDataAvailable = true
        app.applicationState = .foregroundActive
        locked.window!.windowScene!.activationState = .foregroundActive
        center.post(name: UIApplication.protectedDataDidBecomeAvailableNotification, object: app)
        center.post(name: UIScene.didActivateNotification, object: locked.window!.windowScene)
        check("return shows the same days", locked.showsItsDay && !locked.sceneParked)

        let covered = Schedule.showingOneDay()
        covered.window!.isKeyWindow = false
        center.post(name: UIWindow.didResignKeyNotification, object: covered.window)
        check("losing the key window parks and keeps the shown days", covered.showsItsDay && covered.sceneParked)

        let changed = Schedule.showingOneDay(), before = changed.sourceOwner
        changed.nativeSourceChanged()
        check("a calendar change clears the days for a new read",
              changed.isEmpty && changed.sourceOwner != nil && changed.sourceOwner != before)

        let refused = Schedule.showingOneDay()
        EventKitCalendarSnapshot.access = "denied"
        refused.nativeSourceChanged()
        check("a calendar change without access starts no read", refused.isEmpty && refused.sourceOwner == nil)

        let tapped = Schedule.showingOneDay()
        var opened = 0
        tapped.open { opened += 1 }
        check("a tap with access opens and keeps the days", opened == 1 && tapped.showsItsDay)
        EventKitCalendarSnapshot.access = "denied"
        tapped.open { opened += 1 }
        check("a tap without access opens nothing and clears the days", opened == 1 && tapped.isEmpty)

        let detail = Schedule.showingOneDay(), module = CalendarModule()
        let receipts = detail.presentation!.sourceReceipts
        app.isProtectedDataAvailable = false
        let current = await module.answer(detail.sourceOwner!, receipts) as? Bool
        let stale = await module.answer(detail.sourceOwner!, ["stale"]) as? Bool
        check("a lock does not refuse a prepared detail, a stale receipt does", current == true && stale == false)
        EventKitCalendarSnapshot.access = "denied"
        let denied = await module.answer(detail.sourceOwner!, receipts) as? String
        check("revoked access is reported as denied", denied == "denied")

        let sent = try MealPhotos.cleanPhotos(["a", "b"], store: MealPhotoFileStore())
            .map { String(decoding: Data(base64Encoded: $0)!, as: UTF8.self) }
        check("the meal lookup sends only the copy without a time stamp", sent == ["/display/a", "/display/b"])

        print("native display failures \(failures) cases \(cases)")
        if failures > 0 {
            exit(1)
        }
    }
}
