import Foundation

/// The opt-in trace accepts only fixed code-owned marks and a monotonic duration.
enum WorkoutPeriodDiagnostics {
    typealias Mark = ProcessDiagnosticWitness.WorkoutNative

    private static let enabled = ProcessInfo.processInfo.arguments.contains("-OROT_PROVIDER_DIAGNOSTICS")

    /// Keep ordered native marks in the bounded receipt ring for the isolated deadline test.
    static var retainsJSReceipts: Bool {
        #if DEBUG && OROT_TESTS && targetEnvironment(simulator)
            !RecordsWorkoutHeartRateFixture.usesDeadlineScheduler
        #else
            true
        #endif
    }

    static func report(_ mark: Mark, since start: DispatchTime? = nil) {
        guard let witness = ProcessDiagnosticWitness.current else { return }
        witness.recordWorkout(mark)
        let elapsed = start.map { (DispatchTime.now().uptimeNanoseconds - $0.uptimeNanoseconds) / 1_000_000 } ?? 0
        NSLog("OROT_PROVIDER_DIAGNOSTIC layer=app feature=workout_period stage=%@ elapsed_ms=%ld",
              mark.rawValue, Int(min(elapsed, 300_000)))
    }

    /// Route and stage are fixed separately, never arbitrary Console strings.
    static func handleJS(_ feature: String, stage: String, outcome: String) -> Bool {
        guard feature == "workout_period" else { return false }
        let parts = stage.split(separator: "_", omittingEmptySubsequences: false)
        guard enabled, parts.count == 2, approvedOutcome(route: parts[0], stage: parts[1], outcome: outcome)
        else { return true }
        NSLog("OROT_PROVIDER_DIAGNOSTIC layer=js feature=workout_period stage=%@ outcome=%@", stage, outcome)
        return true
    }

    private static func approvedOutcome(route: Substring, stage: Substring, outcome: String) -> Bool {
        switch (route, stage) {
        case ("records", "cause"), ("overview", "cause"):
            ["initial", "appForegroundUnowned", "navigationFocus", "sourceOwnerInvalid", "ownerRecheck",
             "sourceCommit", "protectedRestored", "periodBoundary", "interruptedRetry", "selectionChanged"].contains(outcome)
        case ("shared", "decode"):
            ["cancelled", "available", "empty", "native_unavailable", "payload_invalid",
             "cohort_mismatch", "window_mismatch", "statistics_invalid", "timestamps_invalid", "membership_invalid"].contains(outcome)
        case ("shared", "finalproof"):
            ["started", "completed", "failed", "cancelled"].contains(outcome)
        case ("overview", "settlement"):
            ["available", "empty", "unavailable", "cancelled"].contains(outcome)
        case ("records", _), ("overview", _), ("shared", _):
            ["route", "protection", "database", "epoch", "cohort", "reproof", "bridge"].contains(String(stage))
                && ["started", "completed", "failed", "cancelled", "skipped", "missing", "empty"].contains(outcome)
        default:
            false
        }
    }
}
