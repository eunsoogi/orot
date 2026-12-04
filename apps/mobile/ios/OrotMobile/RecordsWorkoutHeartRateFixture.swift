#if DEBUG && targetEnvironment(simulator)
    import Foundation

    /// In-memory Records source. General pulse is deliberately independent of the workout links.
    enum RecordsWorkoutHeartRateFixture {
        typealias Accumulator = WorkoutPeriodQuantityAccumulator
        private struct Workout {
            let id: UUID
            let start: Date
            let bpm: [Double]
            var end: Date {
                start.addingTimeInterval(1800)
            }
        }

        private static let mode = UserDefaults.standard.string(forKey: "OROT_RECORDS_WORKOUT_FIXTURE")
        static var enabled: Bool {
            mode == "linked" || mode == "empty"
        }

        /// Emit only fixed synthetic bridge paths, never samples, errors, or account data.
        static func reportAuthorizationPath(_ fixture: Bool) {
            guard enabled else { return }
            NSLog("OROT_HEALTH_FIXTURE_NATIVE authorization=%@", fixture ? "fixture" : "other")
        }

        static func reportQueryPath(_ feature: String, fixture: Bool) {
            guard enabled, ["workouts", "heartRate"].contains(feature) else { return }
            NSLog("OROT_HEALTH_FIXTURE_NATIVE query=%@ path=%@", feature, fixture ? "fixture" : "other")
        }

        private static let source = "com.orot.healthkit.synthetic.workouts"
        private static let workouts: [Workout] = {
            // XCTest pins the date across relaunches. Manual fixture launches use the current UTC day.
            let launchAnchor = UserDefaults.standard.string(forKey: "OROT_RECORDS_WORKOUT_UTC_MIDNIGHT")
            let today = launchAnchor.flatMap(Int64.init).map(TimeInterval.init)
                ?? floor(Date().timeIntervalSince1970 / 86400) * 86400
            return [
                Workout(id: UUID(uuidString: "E216C120-A4D5-42AB-880D-7AA92F6826A1")!,
                        start: Date(timeIntervalSince1970: today - 4 * 86400 + 43200), bpm: [104]),
                Workout(id: UUID(uuidString: "E216C120-A4D5-42AB-880D-7AA92F6826A2")!,
                        start: Date(timeIntervalSince1970: today - 2 * 86400 + 43200), bpm: [90, 150]),
            ]
        }()

        private static func timestamp(_ date: Date) -> String {
            let formatter = ISO8601DateFormatter()
            formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
            return formatter.string(from: date)
        }

        static func workoutSamples(for feature: String) -> [[String: Any]] {
            guard enabled, feature == "workouts" else { return [] }
            return workouts.map {
                ["id": $0.id.uuidString, "typeIdentifier": "HKWorkoutTypeIdentifier",
                 "startDate": timestamp($0.start), "endDate": timestamp($0.end),
                 "sourceIdentifier": source, "sourceName": "Synthetic workout source",
                 "value": 30, "unit": "min", "workoutActivityType": 37, "workoutActivityName": "running"]
            }
        }

        static var unlinkedSample: [[String: Any]]? {
            guard enabled, let workout = workouts.last else { return nil }
            return [["id": "synthetic-unlinked-pulse", "typeIdentifier": "HKQuantityTypeIdentifierHeartRate",
                     "startDate": timestamp(workout.start), "endDate": timestamp(workout.start),
                     "sourceIdentifier": "com.orot.healthkit.synthetic", "sourceName": "Synthetic general pulse",
                     "value": 195, "unit": "count/min"]]
        }

        static func read(
            _ period: Accumulator.Window, from: String, to: String,
            imported: [WorkoutPeriodHealthKitProducer.OwnedWorkout],
            zone: TimeZone?, zoneID: String?,
        ) -> [String: Any] {
            guard enabled, let zone, let zoneID,
                  var rollup = WorkoutPeriodDailyRollup(period: period, timeZone: zone),
                  imported.count == workouts.count,
                  Accumulator.exactCohort(imported: Set(imported.map(\.id)), observed: workouts.map(\.id)),
                  imported.allSatisfy({ row in
                      workouts.contains {
                          $0.id == row.id && $0.start == row.start && $0.end == row.end && row.sourceBundle == source
                      }
                  })
            else { return ["status": "unavailable"] }
            if mode == "empty" {
                return ["status": "emptyVisible"]
            }
            let points = workouts.flatMap { workout in
                workout.bpm.enumerated().map { index, bpm in
                    (start: workout.start.addingTimeInterval(Double(index)), bpm: bpm)
                }
            }
            guard let first = points.first, let last = points.last,
                  points.allSatisfy({ period.contains(start: $0.start, end: $0.start) })
            else { return ["status": "unavailable"] }
            for point in points {
                rollup.accept(start: point.start, bpm: point.bpm)
            }
            let values = points.map(\.bpm)
            guard let minimum = values.min(), let maximum = values.max(),
                  let days = rollup.verifiedDays(expectedCount: values.count)
            else { return ["status": "unavailable"] }
            return [
                "status": "available", "fromInclusive": from, "toExclusive": to,
                "timeZone": zoneID, "sampleCount": values.count, "minimum": minimum,
                "maximum": maximum, "mean": values.reduce(0, +) / Double(values.count),
                "firstSampleAtMs": Int64(first.start.timeIntervalSince1970 * 1000),
                "lastSampleAtMs": Int64(last.start.timeIntervalSince1970 * 1000),
                "membershipRevision": "v1:" + String(repeating: "a", count: 64),
                "days": days.map { day in
                    ["date": day.date, "sampleCount": day.statistics.sampleCount,
                     "minimum": day.statistics.minimum, "mean": day.statistics.mean,
                     "maximum": day.statistics.maximum] as [String: Any]
                },
            ]
        }
    }
#endif
