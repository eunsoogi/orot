import Foundation

/// What one start of Orot leaves behind: names from the closed lists below, milliseconds
/// since the process started and the build commit. No value, text, identifier, date or
/// clock time has a field here, so none can be written.
struct ColdOverviewStart: Codable, Equatable {
    enum Launch: String, Codable, CaseIterable {
        case cold
        /// iOS started the process ahead of the person's tap.
        case prewarmed
        /// Orot already ran without a window, for example for a backup.
        case background
    }

    enum Moment: String, Codable, CaseIterable, CodingKeyRepresentable {
        case appLaunched, sceneConnected, javaScriptStart, storedRecordsOpen, storedValuesRead
        case firstDisplay, firstUsable, settled
    }

    /// What ended the splash.
    enum Reveal: String, Codable, CaseIterable { case storedValues, ceiling, otherScreen }

    /// Why the watch for changes stopped. A person's touch changes the screen on purpose.
    enum End: String, Codable, CaseIterable { case watched, touched, left }

    struct Stage: Codable, Equatable {
        let lane: String
        let stage: String
        let outcome: String
        let attempt: Int
        let ms: Double
    }

    struct Change: Codable, Equatable {
        let widget: ColdOverviewWidget
        let kind: ColdOverviewChangeKind
        let firstMs: Double
        var lastMs: Double
    }

    var commit: String
    var launch: Launch
    var inMemoryBefore: Bool
    var firstAfterInstall = false
    var firstAfterRestart = false
    var momentsMs: [Moment: Double] = [:]
    var stages: [Stage] = []
    var reveal: Reveal?
    var widgets: [ColdOverviewWidget] = []
    var changes: [Change] = []
    var end: End?
    var watchedUntilMs: Double?
    /// Main-thread time that reading the drawn widgets used, all of it after the first display.
    var recorderMs: Double = 0
}

/// Everything At a Glance can show as a widget.
enum ColdOverviewWidget: String, Codable, CaseIterable {
    case recentChanges, dailyReport, possibilities, healthPatterns, nextVisit, visitQuestions
    case sleep, heartRate, bodyMass, steps, workouts, bloodPressure
}

/// How something drawn differed from the frame before.
enum ColdOverviewChangeKind: String, Codable, CaseIterable {
    /// A spinner or a placeholder bar came or went.
    case loadingLine
    /// Drawn text differs.
    case value
    /// A color, opacity, symbol, image or chart mark differs.
    case look
    case size
    case position
    /// The whole widget.
    case appeared, disappeared
    /// Something inside the widget.
    case partAppeared, partDisappeared
}

/// Collects one start. It is used on one queue at a time and touches no view and no file.
struct ColdOverviewRecord {
    private(set) var start: ColdOverviewStart
    /// JavaScript counts from its own first line. Every receipt arrives a little after it
    /// was made, never before, so the smallest distance is the closest to that line.
    private var javaScriptOffset: Double?
    private var receipts: [ColdOverviewReceipt] = []

    init(commit: String, launch: ColdOverviewStart.Launch) {
        let valid = commit.utf8.count == 40 && commit.utf8.allSatisfy { (48 ... 57).contains($0) || (97 ... 102).contains($0) }
        start = ColdOverviewStart(commit: valid ? commit : "unknown", launch: launch, inMemoryBefore: launch != .cold)
    }

    mutating func reach(_ moment: ColdOverviewStart.Moment, at ms: Double) {
        guard start.momentsMs[moment] == nil else { return }
        start.momentsMs[moment] = Self.rounded(ms)
    }

    mutating func receive(_ receipt: ColdOverviewReceipt, at ms: Double) {
        javaScriptOffset = min(javaScriptOffset ?? .infinity, ms - receipt.elapsedMs)
        guard receipts.count < 256 else { return }
        receipts.append(receipt)
    }

    mutating func reveal(_ reveal: ColdOverviewStart.Reveal) {
        start.reveal = start.reveal ?? reveal
    }

    /// A touch made while the app is busy is answered when it is free again. It is answered
    /// within 100 ms from 100 ms before that moment on, but not before the first display.
    mutating func answered(at ms: Double) {
        // An answer that waited while Orot was in the background says nothing about the start.
        guard let display = start.momentsMs[.firstDisplay], start.end != .left else { return }
        reach(.firstUsable, at: max(display, ms - 100))
    }

    mutating func show(_ widgets: some Sequence<ColdOverviewWidget>) {
        let shown = Set(start.widgets).union(widgets)
        start.widgets = ColdOverviewWidget.allCases.filter(shown.contains)
    }

    mutating func change(_ widget: ColdOverviewWidget, _ kinds: [ColdOverviewChangeKind], at ms: Double) {
        for kind in kinds {
            if let index = start.changes.firstIndex(where: { $0.widget == widget && $0.kind == kind }) {
                start.changes[index].lastMs = Self.rounded(ms)
            } else {
                start.changes.append(.init(widget: widget, kind: kind, firstMs: Self.rounded(ms), lastMs: Self.rounded(ms)))
            }
        }
    }

    mutating func spend(_ ms: Double) {
        start.recorderMs = Self.rounded(start.recorderMs + ms)
    }

    mutating func finish(_ end: ColdOverviewStart.End, at ms: Double) {
        guard start.end == nil else { return }
        start.end = end
        start.watchedUntilMs = Self.rounded(ms)
        if let display = start.momentsMs[.firstDisplay] {
            reach(.settled, at: start.changes.map(\.lastMs).max() ?? display)
        }
    }

    /// The start as far as it is known. Stage times are placed on the process clock here,
    /// because a later receipt can still correct the distance to the first JavaScript line.
    func snapshot() -> ColdOverviewStart {
        guard let offset = javaScriptOffset else { return start }
        var result = start
        result.momentsMs[.javaScriptStart] = Self.rounded(offset)
        result.stages = receipts.map {
            .init(lane: $0.lane, stage: $0.stage, outcome: $0.outcome, attempt: $0.attempt, ms: Self.rounded(offset + $0.elapsedMs))
        }
        let shown = receipts.firstIndex { $0.stage == "reveal" } ?? receipts.endIndex
        let ended = zip(receipts, result.stages).prefix(shown).filter { $0.0.outcome != "started" }
        // Either the shared connection or the chart's own wait for it ends first.
        result.momentsMs[.storedRecordsOpen] = ended
            .first { $0.0.stage == "owner" && ["database", "ordinary"].contains($0.0.lane) && $0.0.outcome == "completed" }?.1.ms
        // The heart rate of workouts comes from HealthKit, not from Orot's stored records.
        result.momentsMs[.storedValuesRead] = ended
            .last { $0.0.stage == "read" && $0.0.lane != "workoutHeart" }?.1.ms
        return result
    }

    private static func rounded(_ ms: Double) -> Double {
        (ms * 10).rounded() / 10
    }
}
