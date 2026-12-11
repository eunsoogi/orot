import Foundation

/// Opt-in local HealthKit timings contain exactly one feature and four bounded counters.
enum HealthSyncPhaseDiagnostics {
    private static let topic = "health_sync_phase_timing"
    private static let features: Set<String> = [
        "heartRate", "restingHeartRate", "walkingHeartRateAverage",
        "steps", "bodyMass", "workouts", "bloodPressure", "medications", "sleep",
    ]
    private static let enabled = isEnabled(ProcessInfo.processInfo.arguments)

    static func isEnabled(_ arguments: [String]) -> Bool {
        arguments.contains("-OROT_PROVIDER_DIAGNOSTICS") &&
            arguments.contains("-OROT_HEALTH_SYNC_PHASE_TIMING")
    }

    static func addingFlag(to values: [AnyHashable: Any]) -> [AnyHashable: Any] {
        var output = values
        output["healthSyncPhaseTimingEnabled"] = enabled
        return output
    }

    static func handle(_ feature: String, name: String, values: String) -> Bool {
        guard feature == topic else { return false }
        if enabled, let line = line(name: name, values: values) {
            NSLog("%@", line)
        }
        // Consume malformed records too; never pass them to another sink.
        return true
    }

    static func line(name: String, values: String) -> String? {
        guard features.contains(name), values.utf8.count <= 40 else { return nil }
        let fields = values.split(separator: ",", omittingEmptySubsequences: false)
        guard fields.count == 4 else { return nil }
        let bounds = [604_800_000, 1_000_000, 604_800_000, 604_800_000]
        let bounded = zip(fields, bounds).compactMap { field, bound -> Int? in
            guard let value = Int(field), (0 ... bound).contains(value),
                  String(value) == field else { return nil }
            return value
        }
        guard bounded.count == 4 else { return nil }
        return "OROT_HEALTH_SYNC_PHASE_TIMING feature=\(name) duration_ms=\(bounded[0]) page_reads=\(bounded[1]) source_wait_ms=\(bounded[2]) storage_commit_ms=\(bounded[3])"
    }
}
