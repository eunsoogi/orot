import Foundation
import HealthKit

/// Maps named Orot features to narrow HealthKit types while keeping read grants unobservable.
enum HealthKitBoundary {
    enum AnchorError: Error {
        case invalid
    }

    struct SampleRequest {
        let feature: String
        let sampleKind: String
        let startDate: Date
        let endDate: Date
        let limit: Int
    }

    static func decodeSampleQuery(_ raw: NSDictionary) -> SampleRequest? {
        guard let value = raw as? [String: Any],
              let feature = value["feature"] as? String,
              let kind = value["sampleKind"] as? String,
              let start = date(value["startDate"]), let end = date(value["endDate"]),
              let number = value["limit"] as? NSNumber else { return nil }
        let limit = number.intValue
        guard number.doubleValue == Double(limit), (1 ... 500).contains(limit), start <= end,
              isValidSampleKind(kind, for: feature) else { return nil }
        return SampleRequest(feature: feature, sampleKind: kind, startDate: start, endDate: end, limit: limit)
    }

    private static func date(_ value: Any?) -> Date? {
        guard let raw = value as? String else { return nil }
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter.date(from: raw) ?? ISO8601DateFormatter().date(from: raw)
    }

    static func isSupported(_ feature: String) -> Bool {
        guard ["medications", "bloodPressure", "sleep", "heartRate", "restingHeartRate", "walkingHeartRateAverage", "steps", "bodyMass", "workouts"].contains(feature) else {
            return false
        }
        if feature == "medications" {
            if #available(iOS 26.0, *) {
                return true
            }
            return false
        }
        return true
    }

    static func isValidSampleKind(_ kind: String, for feature: String) -> Bool {
        switch (feature, kind) {
        case ("medications", "medicationDoseEvents"), ("bloodPressure", "bloodPressure"),
             ("sleep", "sleep"), ("heartRate", "heartRate"), ("steps", "steps"),
             ("restingHeartRate", "restingHeartRate"), ("walkingHeartRateAverage", "walkingHeartRateAverage"),
             ("bodyMass", "bodyMass"), ("workouts", "workouts"):
            true
        default:
            false
        }
    }

    static func sampleType(feature: String, kind: String) -> HKSampleType? {
        guard isValidSampleKind(kind, for: feature) else { return nil }
        switch feature {
        case "medications":
            if #available(iOS 26.0, *) {
                return HKObjectType.medicationDoseEventType()
            }
            return nil
        case "bloodPressure":
            return HKObjectType.correlationType(forIdentifier: .bloodPressure)
        case "sleep":
            return HKObjectType.categoryType(forIdentifier: .sleepAnalysis)
        case "heartRate":
            return HKObjectType.quantityType(forIdentifier: .heartRate)
        case "restingHeartRate":
            return HKObjectType.quantityType(forIdentifier: .restingHeartRate)
        case "walkingHeartRateAverage":
            return HKObjectType.quantityType(forIdentifier: .walkingHeartRateAverage)
        case "steps":
            return HKObjectType.quantityType(forIdentifier: .stepCount)
        case "workouts":
            return HKObjectType.workoutType()
        case "bodyMass":
            return HKObjectType.quantityType(forIdentifier: .bodyMass)
        default:
            return nil
        }
    }

    /// Creates a per-page ISO-8601 formatter; instances are not shared across threads.
    static func makeISO8601Formatter() -> ISO8601DateFormatter {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter
    }

    /// Serializes one HealthKit sample with a page-local formatter to avoid per-sample allocation.
    static func snapshot(_ sample: HKSample, formatter: ISO8601DateFormatter = makeISO8601Formatter()) throws -> [String: Any] {
        var result: [String: Any] = [
            "id": sample.uuid.uuidString,
            "typeIdentifier": sample.sampleType.identifier,
            "startDate": formatter.string(from: sample.startDate),
            "endDate": formatter.string(from: sample.endDate),
            "sourceIdentifier": sample.sourceRevision.source.bundleIdentifier,
            "sourceName": sample.sourceRevision.source.name,
        ]
        if let version = sample.sourceRevision.version {
            result["sourceVersion"] = version
        }
        if let productType = sample.sourceRevision.productType {
            result["sourceProductType"] = productType
        }
        if let device = sample.device {
            let deviceSnapshot = [
                "manufacturer": device.manufacturer, "model": device.model,
                "hardwareVersion": device.hardwareVersion, "softwareVersion": device.softwareVersion,
            ].compactMapValues { $0 }
            if !deviceSnapshot.isEmpty {
                result["device"] = deviceSnapshot
            }
        }
        if let quantity = sample as? HKQuantitySample {
            let unit = Self.unit(for: quantity.quantityType.identifier)
            result["value"] = quantity.quantity.doubleValue(for: unit)
            result["unit"] = unit.unitString
            result.merge(Self.derivedHeartRateSampleSummary(quantity, unit: unit) ?? [:]) { _, value in value }
            // The query uses a canonical unit because HealthKit omits each entry's display unit.
            result["sourceRepresentation"] = [
                "status": "unavailable",
                "reason": "healthkit_does_not_expose_original_display_unit",
            ]
        }
        if let workout = sample as? HKWorkout {
            // Preserve the duration provided by HealthKit, including its pause semantics; never derive it from start/end.
            result.merge(Self.workoutValues(activity: workout.workoutActivityType, duration: workout.duration)) { _, value in value }
        }
        if let category = sample as? HKCategorySample {
            result["categoryValue"] = category.value
        }
        if let correlation = sample as? HKCorrelation {
            result["components"] = try correlation.objects.map { try Self.snapshot($0, formatter: formatter) }
        }
        if #available(iOS 26.0, *), let dose = sample as? HKMedicationDoseEvent {
            result["medicationConceptIdentifier"] = try Self.encodedIdentifier(dose.medicationConceptIdentifier)
            if let scheduledDate = dose.scheduledDate {
                result["scheduledDate"] = formatter.string(from: scheduledDate)
            }
            if let quantity = dose.doseQuantity {
                result["doseQuantity"] = quantity
            }
            result["doseUnit"] = dose.unit.unitString
            result["doseStatus"] = dose.logStatus.rawValue
            result["doseStatusName"] = Self.doseStatusName(dose.logStatus.rawValue)
            result["scheduleType"] = dose.scheduleType.rawValue
            result["scheduleTypeName"] = Self.scheduleTypeName(dose.scheduleType.rawValue)
        }
        return result
    }

    /// Shared conversion accepts the SDK duration, never a reconstructed start/end interval.
    static func workoutValues(activity: HKWorkoutActivityType, duration: TimeInterval) -> [String: Any] {
        ["value": duration / 60, "unit": "min", "workoutActivityType": activity.rawValue,
         "workoutActivityName": workoutActivityName(activity)]
    }

    /// Stable app-owned names retain unknown source codes without guessing the activity.
    private static func workoutActivityName(_ activity: HKWorkoutActivityType) -> String {
        switch activity {
        case .walking: "walking"
        case .running: "running"
        case .cycling: "cycling"
        case .swimming: "swimming"
        case .hiking: "hiking"
        case .yoga: "yoga"
        case .traditionalStrengthTraining: "strength"
        case .functionalStrengthTraining: "functionalStrength"
        case .mixedCardio: "cardio"
        case .highIntensityIntervalTraining: "interval"
        default: "other"
        }
    }

    // Reuse immutable HKUnit values across samples.
    private static let beatsPerMinuteUnit = HKUnit.count().unitDivided(by: .minute())
    private static let countUnit = HKUnit.count()
    private static let kilogramUnit = HKUnit.gramUnit(with: .kilo)
    private static let millimeterOfMercuryUnit = HKUnit.millimeterOfMercury()

    private static func unit(for identifier: String) -> HKUnit {
        switch identifier {
        case HKQuantityTypeIdentifier.heartRate.rawValue, HKQuantityTypeIdentifier.restingHeartRate.rawValue,
             HKQuantityTypeIdentifier.walkingHeartRateAverage.rawValue: beatsPerMinuteUnit
        case HKQuantityTypeIdentifier.stepCount.rawValue: countUnit
        case HKQuantityTypeIdentifier.bodyMass.rawValue: kilogramUnit
        case HKQuantityTypeIdentifier.bloodPressureSystolic.rawValue,
             HKQuantityTypeIdentifier.bloodPressureDiastolic.rawValue: millimeterOfMercuryUnit
        default: countUnit
        }
    }

    static func authorizationResult(availability: String, status: String) -> NSDictionary {
        ["availability": availability, "requestStatus": status, "readAuthorization": "notObservable"] as NSDictionary
    }

    static func sampleResult(availability: String, samples: [[String: Any]]?) -> NSDictionary {
        var result: [String: Any] = ["availability": availability, "readAuthorization": "notObservable"]
        if let samples {
            result["status"] = "completed"; result["samples"] = samples
        } else {
            result["status"] = "notRun"
        }
        return result as NSDictionary
    }

    static func medicationResult(availability: String,
                                 medications: [[String: Any]]?,
                                 completeSnapshot: Bool = false) -> NSDictionary
    {
        var result: [String: Any] = ["availability": availability, "readAuthorization": "notObservable"]
        if let medications {
            result["status"] = "completed"
            result["medications"] = medications
            result["completeSnapshot"] = completeSnapshot
        } else {
            result["status"] = "notRun"
        }
        return result as NSDictionary
    }

    static func sampleChangesResult(availability: String,
                                    addedSamples: [[String: Any]]?,
                                    deletedSampleIDs: [String] = [],
                                    cursor: String? = nil,
                                    hasMore: Bool = false) -> NSDictionary
    {
        var result: [String: Any] = ["availability": availability, "readAuthorization": "notObservable"]
        if let addedSamples {
            result["status"] = "completed"
            result["addedSamples"] = addedSamples
            result["deletedSampleIds"] = deletedSampleIDs
            result["cursor"] = cursor as Any? ?? NSNull()
            result["hasMore"] = hasMore
        } else {
            result["status"] = "notRun"
        }
        return result as NSDictionary
    }
}
