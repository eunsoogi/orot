#if canImport(CoreGraphics)
    import CoreGraphics
#endif
import Foundation

/// Request rules for the shared date-selection sheet, in civil days only.
enum DateSelectionSheetDate {
    enum Decision: Equatable {
        case keep
        case commit(String)
        case invalid
    }

    /// Missing or empty bounds mean 0000-01-01 through 9999-12-31; malformed or
    /// reversed bounds make the request unusable.
    static func bounds(minimum lower: String?, maximum upper: String?) -> ClosedRange<CivilDay>? {
        func parse(_ value: String?, fallback: CivilDay) -> CivilDay? {
            guard let value, !value.isEmpty else { return fallback }
            return CivilDay(string: value)
        }
        guard let low = parse(lower, fallback: .earliest), let high = parse(upper, fallback: .latest),
              low <= high
        else { return nil }
        return low ... high
    }

    /// Today's civil day in the device time zone.
    static func today() -> CivilDay? {
        #if OROT_TESTS && targetEnvironment(simulator)
            // A fixed initial month lets the UI test select real calendar days deterministically.
            if let fixture = UserDefaults.standard.string(forKey: "OROT_TEST_MANUAL_HISTORY_DATE"),
               let day = CivilDay(string: fixture)
            {
                return day
            }
        #endif
        return CivilDay.today()
    }

    /// The day shown first: the existing value, else the caller's suggestion, else today, inside the bounds.
    /// An existing value outside the bounds is still shown; it stays authoritative until the user changes it.
    static func initial(value: String, suggested: String?, today: CivilDay?, bounds: ClosedRange<CivilDay>) -> CivilDay {
        if let existing = CivilDay(string: value) {
            return existing
        }
        let fallback = suggested.flatMap(CivilDay.init(string:)) ?? today ?? bounds.lowerBound
        return min(max(fallback, bounds.lowerBound), bounds.upperBound)
    }

    /// An untouched existing value is authoritative; a changed or new day commits only inside the bounds.
    static func decision(hasOriginal: Bool, changed: Bool, selected: CivilDay?, bounds: ClosedRange<CivilDay>) -> Decision {
        if hasOriginal, !changed {
            return .keep
        }
        guard let selected, bounds.contains(selected) else { return .invalid }
        return .commit(selected.string)
    }
}

/// Display locale for the sheet, from the app language tag sent by React Native.
/// The bundle and system languages never decide sheet text.
enum DateSelectionSheetLocale {
    /// The app's default language when a request carries no usable tag.
    static let fallbackIdentifier = "ko-KR"

    static func locale(_ identifier: String?) -> Locale {
        guard let identifier, !identifier.isEmpty else { return Locale(identifier: fallbackIdentifier) }
        return Locale(identifier: identifier)
    }
}

/// Only the shared native navigation snapshot supplies the physical side.
struct DateSelectionSheetRail: Equatable {
    enum Side: String {
        case left, right
    }

    let side: Side
    let laneWidth: CGFloat
    let railRightInset: CGFloat
    let top: CGFloat
    let bottom: CGFloat
    let windowWidth: CGFloat
    let windowHeight: CGFloat

    init?(_ payload: NSDictionary?) {
        func measurement(_ name: String) -> CGFloat? {
            guard let value = (payload?[name] as? NSNumber)?.doubleValue,
                  value.isFinite, value >= 0
            else { return nil }
            return CGFloat(value)
        }
        guard let name = payload?["side"] as? String, let side = Side(rawValue: name),
              let laneWidth = measurement("laneWidth"), let railRightInset = measurement("railRightInset"),
              let top = measurement("top"), let bottom = measurement("bottom"),
              let windowWidth = measurement("windowWidth"), let windowHeight = measurement("windowHeight"),
              laneWidth > 0, laneWidth < windowWidth,
              railRightInset < laneWidth, top + bottom < windowHeight
        else { return nil }
        self.side = side
        self.laneWidth = laneWidth
        self.railRightInset = railRightInset
        self.top = top
        self.bottom = bottom
        self.windowWidth = windowWidth
        self.windowHeight = windowHeight
    }
}

/// A date modal's measured lateral ownership is independent of space for its actions.
struct DateSelectionSheetActionPlacement: Equatable {
    enum Capacity: Equatable {
        case direct, overflow, unavailable
    }

    let side: DateSelectionSheetRail.Side
    let inset: CGFloat
    let top: CGFloat
    let bottom: CGFloat
    let availableHeight: CGFloat
    let reserved: CGFloat
    let capacity: Capacity

    init?(
        rail: DateSelectionSheetRail, windowFrame: CGRect, hostFrame: CGRect,
        hostBounds: CGRect, safe: CGRect, controlSize: CGFloat, contiguousHeight: CGFloat,
        dockedKeyboard: CGRect? = nil,
    ) {
        guard abs(windowFrame.width - rail.windowWidth) <= 1,
              abs(windowFrame.height - rail.windowHeight) <= 1,
              abs(hostFrame.minX - windowFrame.minX) <= 1,
              abs(hostFrame.maxX - windowFrame.maxX) <= 1,
              abs(hostFrame.minY - windowFrame.minY) <= 1,
              abs(hostFrame.maxY - windowFrame.maxY) <= 1
        else { return nil }

        let safeEdge = rail.side == .left ? safe.minX - hostBounds.minX : hostBounds.maxX - safe.maxX
        let laneX = rail.side == .left ? windowFrame.minX : windowFrame.maxX - rail.laneWidth
        let lane = CGRect(x: laneX, y: windowFrame.minY, width: rail.laneWidth, height: windowFrame.height)
        let top = min(windowFrame.height, max(rail.top, safe.minY - hostBounds.minY))
        var bottom = max(rail.bottom, hostBounds.maxY - safe.maxY)
        if let dockedKeyboard, !lane.intersection(dockedKeyboard).isEmpty {
            bottom = max(bottom, windowFrame.maxY - dockedKeyboard.minY)
        }
        // Rails with no safe adjacent target stay rails. Avoid negative space and
        // expose controls again when their original lane regains a usable target.
        bottom = min(bottom, windowFrame.height - top)
        let height = windowFrame.height - top - bottom
        side = rail.side
        inset = rail.railRightInset
        self.top = top
        self.bottom = bottom
        availableHeight = windowFrame.height
        reserved = min(safe.width, max(0, rail.laneWidth - max(0, safeEdge)))
        capacity = if rail.railRightInset + controlSize > rail.laneWidth + 1 || height < controlSize {
            .unavailable
        } else if height < contiguousHeight {
            .overflow
        } else {
            .direct
        }
    }
}

/// A menu is scoped to one visible control composition, never to its reusable action ID.
struct DateSelectionSheetMenuOwnership {
    private var active: UUID?
    var isActive: Bool {
        active != nil
    }

    mutating func begin() -> UUID {
        let token = UUID()
        active = token
        return token
    }

    mutating func retire() {
        active = nil
    }

    func matches(_ token: UUID) -> Bool {
        token == active
    }
}

/// The month is the title of the sheet: it shares the line of Cancel and Done while enough
/// room is left for it, and otherwise the whole month row starts below them.
struct DateSelectionHeaderPlacement: Equatable {
    let sharesLine: Bool
    /// Width at the trailing edge of the month row that belongs to the buttons.
    let room: CGFloat

    /// `besideTitle` is what the month row needs next to its title: its two arrows.
    init(surfaceWidth: CGFloat, calendarWidth: CGFloat, besideTitle: CGFloat, actions: Int) {
        let outside = max(0, (surfaceWidth - calendarWidth) / 2)
        let buttons = FloatingTopActionGeometry.trailing + FloatingTopActionGeometry.run(actions) + FloatingTopActionGeometry.gap
        let needed = max(0, buttons - outside)
        sharesLine = calendarWidth - needed - besideTitle >= FloatingTopActionGeometry.titleRoom
        room = sharesLine ? needed : 0
    }
}
