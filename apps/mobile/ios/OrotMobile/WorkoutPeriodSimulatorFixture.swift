#if DEBUG && targetEnvironment(simulator)
    import Foundation

    /// Supplies one synthetic workout and one explicitly linked measurement.
    /// The mounted Overview still proves protection and SQL ownership before dispatch.
    enum WorkoutPeriodSimulatorFixture {
        #if OROT_TESTS
            static let enabled = ProcessInfo.processInfo.arguments.contains("-OROT_HEALTH_FIXTURE_WORKOUT_RECOVERY")
        #else
            static let enabled = false
        #endif
        private static let id = "b09cb262-d06e-485c-a600-beea45828a97"
        private static let source = "com.orot.healthkit.synthetic"
        private static let end = Date().addingTimeInterval(-30 * 60)
        private static let start = end.addingTimeInterval(-30 * 60)
        private static let sample = start.addingTimeInterval(60)

        static func samples(for feature: String) -> [[String: Any]] {
            enabled && feature == "workouts" ? [workout] : []
        }

        private static var workout: [String: Any] {
            [
                "id": id, "typeIdentifier": "HKWorkoutTypeIdentifier",
                "startDate": iso(start), "endDate": iso(end),
                "sourceIdentifier": source, "sourceName": "Synthetic health records probe",
                "workoutActivityType": 37, "workoutActivityName": "running",
                "value": 30, "unit": "min",
            ]
        }

        /// The busy reply is spent only by the exact imported fixture cohort.
        /// Unrelated workout and Records queries cannot claim the associated sample.
        static func response(_ request: NSDictionary, didRefuse: inout Bool) -> [String: Any] {
            guard enabled, request.count == 4,
                  let callID = request["callId"] as? String, callID.hasPrefix("workout-period-"),
                  let cohort = request["workouts"] as? [[String: String]],
                  let from = request["fromInclusive"] as? String, let to = request["toExclusive"] as? String,
                  let lower = date(from), let upper = date(to), lower < upper
            else { return ["status": "unavailable"] }
            if cohort.isEmpty {
                return ["status": "emptyVisible"]
            }
            guard cohort == [["id": id, "sourceBundle": source, "start": iso(start), "end": iso(end)]],
                  lower <= sample, sample < upper
            else { return ["status": "unavailable"] }
            if !didRefuse {
                didRefuse = true
                return ["status": "unavailable", "reason": "busy"]
            }
            let milliseconds = Int64(sample.timeIntervalSince1970 * 1000)
            return [
                "status": "available", "fromInclusive": from, "toExclusive": to,
                "sampleCount": 1, "minimum": 123, "mean": 123, "maximum": 123,
                "firstSampleAtMs": milliseconds, "lastSampleAtMs": milliseconds,
                "membershipRevision": "v1:" + String(repeating: "0", count: 64),
            ]
        }

        private static func formatter() -> ISO8601DateFormatter {
            let formatter = ISO8601DateFormatter()
            formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
            return formatter
        }

        private static func date(_ value: String) -> Date? {
            formatter().date(from: value)
        }

        private static func iso(_ value: Date) -> String {
            formatter().string(from: value)
        }
    }
#endif
