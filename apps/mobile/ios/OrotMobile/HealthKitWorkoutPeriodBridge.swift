import Foundation
import HealthKit
import React

public extension HealthKitModule {
    @objc(queryWorkoutPeriodHeartRate:resolver:rejecter:)
    func queryWorkoutPeriodHeartRate(
        _ request: NSDictionary,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter _: @escaping RCTPromiseRejectBlock,
    ) {
        #if DEBUG && OROT_TESTS && targetEnvironment(simulator)
            var ingress = WorkoutPeriodDiagnostics.Mark.bridgeReceived
            // A valid Overview request can reach the bridge but never enters the fixture's Records scheduler.
            if hasSyntheticFixture, RecordsWorkoutHeartRateFixture.usesDeadlineScheduler,
               request["recordsMonthChart"] == nil,
               let overview = WorkoutPeriodReadCall(request, resolve: resolve), overview.requestedTimeZone == nil
            {
                ingress = .overviewBridgeReceived
            }
            WorkoutPeriodDiagnostics.report(ingress)
        #else
            WorkoutPeriodDiagnostics.report(.bridgeReceived)
        #endif
        #if DEBUG && targetEnvironment(simulator)
            if hasSyntheticFixture {
                if RecordsWorkoutHeartRateFixture.enabled {
                    // Decode the same period and cohort as the production Records request.
                    let call = hasSyntheticFixture(for: "workouts") ? WorkoutPeriodReadCall(request, resolve: resolve) : nil
                    #if OROT_TESTS
                        if RecordsWorkoutHeartRateFixture.usesDeadlineScheduler {
                            guard let call, call.requestedTimeZone != nil else {
                                resolve(["status": "unavailable"])
                                return
                            }
                            let healthStore = store
                            DispatchQueue.main.async {
                                WorkoutPeriodBridgeOperations.start(call, store: healthStore)
                            }
                            return
                        }
                    #endif
                    resolve(call.map {
                        RecordsWorkoutHeartRateFixture.read(
                            $0.period, from: $0.from, to: $0.to, imported: $0.workouts,
                            zone: $0.timeZone, zoneID: $0.requestedTimeZone,
                        )
                    } ?? ["status": "unavailable"])
                    return
                }
                fixtureLock.lock()
                let response = syntheticFixtureFeatures.isSuperset(of: ["heartRate", "workouts"])
                    ? WorkoutPeriodSimulatorFixture.response(request, didRefuse: &didRefuseSyntheticWorkoutPeriod)
                    : ["status": "unavailable"]
                fixtureLock.unlock()
                resolve(response)
                return
            }
        #endif
        guard let call = WorkoutPeriodReadCall(request, resolve: resolve) else {
            WorkoutPeriodDiagnostics.report(.requestRejected)
            resolve(["status": "unavailable"])
            return
        }
        let healthStore = store
        // RN calls arrive on its serial method queue; main dispatch preserves query/cancel order.
        DispatchQueue.main.async {
            WorkoutPeriodBridgeOperations.start(call, store: healthStore)
        }
    }

    @objc(cancelWorkoutPeriodHeartRate:)
    func cancelWorkoutPeriodHeartRate(_ callID: String) {
        DispatchQueue.main.async {
            WorkoutPeriodBridgeOperations.cancel(callID)
        }
    }
}

/// One accepted request together with the promise that it must settle once.
/// The decoded fields are read directly from the call.
@dynamicMemberLookup
private final class WorkoutPeriodReadCall: @unchecked Sendable {
    let request: WorkoutPeriodRequest
    let resolve: RCTPromiseResolveBlock

    init?(_ raw: NSDictionary, resolve: @escaping RCTPromiseResolveBlock) {
        guard let request = WorkoutPeriodRequest(raw) else { return nil }
        self.request = request
        self.resolve = resolve
    }

    subscript<Value>(dynamicMember field: KeyPath<WorkoutPeriodRequest, Value>) -> Value {
        request[keyPath: field]
    }
}

@MainActor
private enum WorkoutPeriodBridgeOperations {
    private struct Active {
        let call: WorkoutPeriodReadCall
        let work: Task<Void, Never>
        let expiry: Task<Void, Never>
        let started: DispatchTime
    }

    private static var active: [String: Active] = [:]

    static func start(_ call: WorkoutPeriodReadCall, store: HKHealthStore) {
        guard #available(iOS 15.4, *), active[call.id] == nil else {
            WorkoutPeriodDiagnostics.report(.bridgeBusy)
            call.resolve(["status": "unavailable"])
            return
        }
        // Capacity is a scheduling refusal. The caller still needs an
        // independently authorized read when it returns to the foreground.
        guard active.count < 2 else {
            WorkoutPeriodDiagnostics.report(.bridgeBusy)
            call.resolve(["status": "unavailable", "reason": "busy"])
            return
        }
        let started = DispatchTime.now()
        WorkoutPeriodDiagnostics.report(.started)
        let work = Task {
            let outcome = await capture(call, store: store)
            guard active[call.id]?.call === call else { return }
            active.removeValue(forKey: call.id)?.expiry.cancel()
            switch outcome {
            case .unavailable:
                WorkoutPeriodDiagnostics.report(.unavailable, since: started)
                call.resolve(["status": "unavailable"])
            case .emptyVisible:
                WorkoutPeriodDiagnostics.report(.empty, since: started)
                call.resolve(call.requireVisiblePeriodMatch ? ["status": "emptyVisible", "workoutCohortPolicy": "exact-visible-native-cohort"] : ["status": "emptyVisible"])
            case let .available(witness):
                WorkoutPeriodDiagnostics.report(.available, since: started)
                var result: [String: Any] = [
                    "status": "available", "fromInclusive": call.from, "toExclusive": call.to,
                    "sampleCount": witness.stats.sampleCount, "minimum": witness.stats.minimum,
                    "mean": witness.stats.mean, "maximum": witness.stats.maximum,
                    "firstSampleAtMs": witness.firstSampleAtMs, "lastSampleAtMs": witness.lastSampleAtMs,
                    "membershipRevision": witness.membershipRevision,
                ]
                if call.requireVisiblePeriodMatch {
                    result["workoutCohortPolicy"] = "exact-visible-native-cohort"
                }
                if let timeZone = call.requestedTimeZone, let days = witness.days {
                    result["timeZone"] = timeZone
                    result["days"] = days.map { day in
                        [
                            "date": day.date, "sampleCount": day.statistics.sampleCount,
                            "minimum": day.statistics.minimum, "mean": day.statistics.mean,
                            "maximum": day.statistics.maximum,
                        ] as [String: Any]
                    }
                }
                call.resolve(result)
            }
        }
        let expiry = Task {
            do { try await Task.sleep(nanoseconds: 15_000_000_000) } catch { return }
            if active[call.id]?.call === call {
                cancel(call.id, reason: .timeout)
            }
        }
        active[call.id] = Active(call: call, work: work, expiry: expiry, started: started)
    }

    private static func capture(
        _ call: WorkoutPeriodReadCall, store: HKHealthStore,
    ) async -> WorkoutPeriodHealthKitProducer.Outcome {
        #if DEBUG && OROT_TESTS && targetEnvironment(simulator)
            if RecordsWorkoutHeartRateFixture.usesDeadlineScheduler {
                return await RecordsWorkoutHeartRateFixture.captureDeadline(
                    call.id, period: call.period, imported: call.workouts, zone: call.timeZone,
                )
            }
        #endif
        return await WorkoutPeriodHealthKitProducer.capture(
            store: store, period: call.period, completeCohort: call.workouts,
            timeZone: call.timeZone, requireVisiblePeriodMatch: call.requireVisiblePeriodMatch,
            isCurrent: { active[call.id]?.call === call },
        )
    }

    static func cancel(_ id: String, reason: WorkoutPeriodDiagnostics.Mark = .cancelled) {
        guard let retired = active.removeValue(forKey: id) else { return }
        #if DEBUG && OROT_TESTS && targetEnvironment(simulator)
            if reason == .timeout {
                RecordsWorkoutHeartRateFixture.noteDeadline(id)
            }
        #endif
        WorkoutPeriodDiagnostics.report(reason, since: retired.started)
        retired.expiry.cancel()
        retired.work.cancel()
        retired.call.resolve(reason == .timeout ? ["status": "unavailable", "reason": "timeout"] : ["status": "unavailable"])
    }
}
