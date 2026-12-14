import Foundation
import HealthKit
@testable import Orot
import XCTest

final class HealthIntegrationTests: OrotFailFastTestCase {
    /// Verifies medication consent waits for presentation readiness and reports typed failures.
    private func verifyMedicationPickerWaitsForDismissedSampleConsent() throws {
        guard #available(iOS 26.0, *) else { return }
        let medication = HKObjectType.userAnnotatedMedicationType()
        var ready: HealthKitReadAuthorization.Completion?
        var presented = false
        var completed = false
        try HealthKitReadAuthorization.request(readTypes: [XCTUnwrap(HKObjectType.quantityType(forIdentifier: .heartRate))],
                                               perObjectReadTypes: [medication],
                                               standard: { _, finish in finish(true, nil) },
                                               perObject: { _, finish in presented = true; finish(true, nil) },
                                               presentationReady: { ready = $0 },
                                               completion: { result in completed = (try? result.get()) != nil })
        XCTAssertFalse(presented, "The sample callback does not prove its sheet has been dismissed")
        XCTAssertFalse(completed)
        try XCTUnwrap(ready)(true, nil)
        XCTAssertTrue(presented)
        XCTAssertTrue(completed)
        HealthKitReadAuthorization.request(readTypes: [], perObjectReadTypes: [medication],
                                           standard: { _, _ in XCTFail("No sample request expected") },
                                           perObject: { _, _ in XCTFail("An unavailable presenter must not open a picker") },
                                           presentationReady: { $0(false, nil) },
                                           completion: { result in
                                               guard case let .failure(failure) = result else {
                                                   return XCTFail("An unavailable presenter must report a presentation failure")
                                               }
                                               XCTAssertEqual(failure, .presentationUnavailable)
                                           })
    }

    func testAuthorizationScopesAndSyntheticSamplesStayExplicit() async throws {
        try verifyMedicationPickerWaitsForDismissedSampleConsent()
        try verifyMedicationConsentRouting()
        let summary = try await run("healthkit")
        for field in ["authorizationPlan=feature-scoped", "writeTypes=0", "sampleTypes=passed", "syntheticSteps=passed", "unrelatedSleep=passed", "emptyQuery=completed", "realSamples=unverified"] {
            XCTAssertTrue(summary.contains(field), summary)
        }
        XCTAssertNotNil(summary.range(of: "availability=(available|unavailable)", options: .regularExpression))
    }

    /// Synthetic conversion covers the shipping mapper without granting HealthKit write access.
    func testWorkoutReadScopeAndDurationStayExplicit() throws {
        let plan = try XCTUnwrap(HealthKitBatchAuthorization.plan(for: ["workouts"]))
        XCTAssertEqual(plan.readTypes, [HKObjectType.workoutType()])
        XCTAssertTrue(plan.shareTypes.isEmpty)
        XCTAssertTrue(plan.perObjectReadTypes.isEmpty)
        XCTAssertEqual(HealthKitBoundary.sampleType(feature: "workouts", kind: "workouts"),
                       HKObjectType.workoutType())
        XCTAssertNil(HealthKitBoundary.sampleType(feature: "steps", kind: "workouts"))
        // HKWorkoutBuilder requires write permission even without saving, so it is not a read-only fixture.
        // The shipping snapshot passes HKWorkout.duration to this exact mapper; no start/end is accepted.
        let snapshot = HealthKitBoundary.workoutValues(activity: .running, duration: 4200)
        XCTAssertEqual(snapshot["value"] as? Double, 70)
        XCTAssertEqual(snapshot["unit"] as? String, "min")
        XCTAssertEqual(snapshot["workoutActivityName"] as? String, "running")
        XCTAssertEqual(snapshot["workoutActivityType"] as? UInt, HKWorkoutActivityType.running.rawValue)
    }

    private func verifyMedicationConsentRouting() throws {
        guard #available(iOS 26.0, *) else { return }
        let medication = HKObjectType.userAnnotatedMedicationType()
        let plan = try XCTUnwrap(HealthKitBatchAuthorization.plan(for: ["medications"]))
        XCTAssertTrue(medication.requiresPerObjectAuthorization())
        XCTAssertTrue(plan.shareTypes.isEmpty)
        XCTAssertTrue(plan.readTypes.isEmpty, "Medication and dose types must never reach sample authorization")
        XCTAssertEqual(plan.perObjectReadTypes, [medication])
        var phases: [String] = []
        HealthKitReadAuthorization.request(readTypes: plan.readTypes, perObjectReadTypes: plan.perObjectReadTypes,
                                           standard: { _, _ in XCTFail("Medication-only consent must not request sample authorization") },
                                           perObject: { type, finish in
                                               XCTAssertEqual(type, medication)
                                               phases.append("medication")
                                               finish(true, nil)
                                           }, completion: { result in
                                               guard case .success = result else {
                                                   return XCTFail("A successful medication request must complete")
                                               }
                                               phases.append("complete")
                                           })
        XCTAssertEqual(phases, ["medication", "complete"])

        let mixed = try XCTUnwrap(HealthKitBatchAuthorization.plan(for: ["steps", "medications"]))
        XCTAssertEqual(mixed.readTypes, [HKObjectType.quantityType(forIdentifier: .stepCount)!])
        XCTAssertTrue(mixed.readTypes.allSatisfy { !$0.requiresPerObjectAuthorization() })
        var finishSamples: HealthKitReadAuthorization.Completion?
        var finishMedication: HealthKitReadAuthorization.Completion?
        phases = []
        HealthKitReadAuthorization.request(readTypes: mixed.readTypes, perObjectReadTypes: mixed.perObjectReadTypes,
                                           standard: { types, finish in
                                               XCTAssertEqual(types, mixed.readTypes)
                                               phases.append("samples")
                                               finishSamples = finish
                                           }, perObject: { type, finish in
                                               XCTAssertEqual(type, medication)
                                               phases.append("medication")
                                               finishMedication = finish
                                           }, completion: { result in
                                               guard case let .failure(failure) = result else {
                                                   return XCTFail("A declined medication request must report its failure")
                                               }
                                               XCTAssertEqual(failure, .medicationRequestFailed)
                                               phases.append("cancelled")
                                           })
        XCTAssertEqual(phases, ["samples"], "The two HealthKit sheets must not overlap")
        try XCTUnwrap(finishSamples)(true, nil)
        XCTAssertEqual(phases, ["samples", "medication"])
        try XCTUnwrap(finishMedication)(false, nil)
        XCTAssertEqual(phases, ["samples", "medication", "cancelled"])

        let privateFailure = NSError(domain: "HealthKitAuthorizationRegression", code: 1,
                                     userInfo: [NSLocalizedDescriptionKey: "private native detail"])
        var standardFailure: HealthKitReadAuthorization.Failure?
        HealthKitReadAuthorization.request(readTypes: mixed.readTypes, perObjectReadTypes: mixed.perObjectReadTypes,
                                           standard: { _, finish in finish(false, privateFailure) },
                                           perObject: { _, _ in XCTFail("A failed first request must stop the consent sequence") },
                                           completion: { result in
                                               guard case let .failure(failure) = result else {
                                                   return XCTFail("A failed sample request must report a sanitized failure")
                                               }
                                               standardFailure = failure
                                           })
        XCTAssertEqual(standardFailure, .standardRequestFailed)
        XCTAssertEqual(standardFailure?.stage, "standardRequest")
        XCTAssertEqual(standardFailure?.code, "requestFailed")
        XCTAssertEqual(standardFailure?.bridgeCode, "HEALTHKIT_AUTHORIZATION_STANDARD_REQUEST_FAILED")
        XCTAssertFalse(standardFailure?.bridgeMessage.contains("private native detail") ?? true)

        var medicationFailure: HealthKitReadAuthorization.Failure?
        HealthKitReadAuthorization.request(readTypes: [], perObjectReadTypes: [medication],
                                           standard: { _, _ in XCTFail("Medication-only requests skip sample authorization") },
                                           perObject: { _, finish in finish(false, privateFailure) },
                                           completion: { result in
                                               guard case let .failure(failure) = result else {
                                                   return XCTFail("A failed medication request must report its stage")
                                               }
                                               medicationFailure = failure
                                           })
        XCTAssertEqual(medicationFailure, .medicationRequestFailed)
        XCTAssertEqual(medicationFailure?.stage, "medicationRequest")
        XCTAssertEqual(medicationFailure?.code, "requestFailed")
        XCTAssertEqual(medicationFailure?.bridgeCode, "HEALTHKIT_AUTHORIZATION_MEDICATION_REQUEST_FAILED")
    }

    /// Page-local ISO-8601 formatter and cached units preserve exact sample serialization and order.
    func testBatchSampleSnapshotMatchesPerSampleSerialization() throws {
        XCTAssertTrue(try HealthKitBoundary.snapshotsWithDerivedShape([], feature: "heartRate", phase: .anchoredPage).isEmpty)
        let hrType = try XCTUnwrap(HKObjectType.quantityType(forIdentifier: .heartRate))
        let bpm = HKUnit.count().unitDivided(by: .minute())
        let base = Date(timeIntervalSince1970: 1_704_067_200.125)
        let hrSamples: [HKSample] = (0 ..< 200).map { index in
            let at = base.addingTimeInterval(Double(index) * 60)
            return HKQuantitySample(type: hrType, quantity: HKQuantity(unit: bpm, doubleValue: Double(60 + (index % 40))), start: at, end: at)
        }
        let batch = try HealthKitBoundary.snapshotsWithDerivedShape(hrSamples, feature: "heartRate", phase: .anchoredPage)
        XCTAssertEqual(batch.count, hrSamples.count)
        for index in [0, 1, 99, 199] {
            let expected = try HealthKitBoundary.snapshot(hrSamples[index])
            XCTAssertEqual(batch[index]["id"] as? String, expected["id"] as? String)
            XCTAssertEqual(batch[index]["startDate"] as? String, expected["startDate"] as? String)
            XCTAssertEqual(batch[index]["endDate"] as? String, expected["endDate"] as? String)
            XCTAssertEqual(batch[index]["value"] as? Double, expected["value"] as? Double)
            XCTAssertEqual(batch[index]["unit"] as? String, expected["unit"] as? String)
        }
        let sysType = try XCTUnwrap(HKObjectType.quantityType(forIdentifier: .bloodPressureSystolic))
        let diaType = try XCTUnwrap(HKObjectType.quantityType(forIdentifier: .bloodPressureDiastolic))
        let bpType = try XCTUnwrap(HKObjectType.correlationType(forIdentifier: .bloodPressure))
        let mmHg = HKUnit.millimeterOfMercury()
        let correlation = HKCorrelation(type: bpType, start: base, end: base, objects: [
            HKQuantitySample(type: sysType, quantity: HKQuantity(unit: mmHg, doubleValue: 120), start: base, end: base),
            HKQuantitySample(type: diaType, quantity: HKQuantity(unit: mmHg, doubleValue: 80), start: base, end: base),
        ])
        let bpBatch = try HealthKitBoundary.snapshotsWithDerivedShape([correlation], feature: "bloodPressure", phase: .anchoredPage)
        let bpExpected = try HealthKitBoundary.snapshot(correlation)
        XCTAssertEqual(bpBatch.count, 1)
        XCTAssertEqual(bpBatch[0]["startDate"] as? String, bpExpected["startDate"] as? String)
        XCTAssertEqual((bpBatch[0]["components"] as? [[String: Any]])?.count, 2)
    }

    func testSyntheticSleepNormalizationAndAnchorResume() async throws {
        let summary = try await run("sleep-import")
        for field in ["stage=asleepUnspecified", "category=1", "interval=preserved", "anchorResume=passed", "anchoredNormalization=passed", "readAuthorization=notObservable", "source=synthetic", "realSamples=unverified"] {
            XCTAssertTrue(summary.contains(field), summary)
        }
        XCTAssertNotNil(summary.range(of: "availability=(available|unavailable)", options: .regularExpression))
        XCTAssertNotNil(summary.range(of: "sleepAuthorization=(completed|notRequested)", options: .regularExpression))
    }

    private func run(_ name: String) async throws -> String {
        // DEBUG supplies Simulator fixtures; these assertions cannot prove a physical device's sample access.
        let result = try await TestOperationBroker.shared.request(name)
        XCTAssertEqual(result["platform"] as? String, "ios")
        XCTAssertEqual(result["runtime"] as? String, "Hermes")
        XCTAssertEqual(result["synthetic"] as? Bool, true)
        let attachment = try XCTAttachment(data: JSONSerialization.data(withJSONObject: result), uniformTypeIdentifier: "public.json")
        attachment.name = "health-\(name)"
        attachment.lifetime = .keepAlways
        add(attachment)
        return try XCTUnwrap(result["summary"] as? String)
    }
}
