import Foundation
import HealthKit
import React

public extension HealthKitModule {
    @objc(queryMedicationDefinitions:resolver:rejecter:)
    func queryMedicationDefinitions(_ rawLimit: NSNumber,
                                    resolver resolve: @escaping RCTPromiseResolveBlock,
                                    rejecter reject: @escaping RCTPromiseRejectBlock)
    {
        let limit = rawLimit.intValue
        guard rawLimit.doubleValue == Double(limit), (0 ... 500).contains(limit) else {
            reject("INVALID_LIMIT", "Medication query limit must be zero or between 1 and 500.", nil)
            return
        }
        guard HealthKitBoundary.isSupported("medications") else {
            resolve(HealthKitBoundary.medicationResult(availability: "unsupportedFeature", medications: nil))
            return
        }
        #if DEBUG && targetEnvironment(simulator)
            if hasSyntheticFixture(for: "medications") {
                let complete = limit == 0 || HealthKitSimulatorFixture.medications.count < limit
                resolve(HealthKitBoundary.medicationResult(
                    availability: "available",
                    medications: HealthKitSimulatorFixture.medications,
                    completeSnapshot: complete,
                ))
                return
            }
        #endif
        guard HKHealthStore.isHealthDataAvailable() else {
            resolve(HealthKitBoundary.medicationResult(availability: "unavailable", medications: nil))
            return
        }
        guard #available(iOS 26.0, *) else {
            resolve(HealthKitBoundary.medicationResult(availability: "unsupportedFeature", medications: nil))
            return
        }

        let queryLimit = limit == 0 ? HKObjectQueryNoLimit : limit
        var medications: [[String: Any]] = []
        var finished = false
        let query = HKUserAnnotatedMedicationQuery(predicate: nil, limit: queryLimit) { _, medication, done, error in
            guard !finished else { return }
            // Keep provider descriptions and record details out of the JavaScript-facing error.
            if error != nil {
                finished = true
                reject("HEALTHKIT_QUERY_FAILED", "Health record query failed.", nil)
                return
            }
            do {
                if let medication {
                    try medications.append(HealthKitBoundary.medicationSnapshot(medication))
                }
                if done {
                    finished = true
                    let complete = limit == 0 || medications.count < limit
                    resolve(HealthKitBoundary.medicationResult(
                        availability: "available",
                        medications: medications,
                        completeSnapshot: complete,
                    ))
                }
            } catch {
                finished = true
                reject("HEALTHKIT_SERIALIZATION_FAILED", "Medication records could not be processed.", nil)
            }
        }
        store.execute(query)
    }
}

struct HealthKitDoseScope {
    let predicate: NSPredicate?
    let cursor: MedicationDoseCursor?
    /// An empty medication domain has no valid HealthKit dose query.
    let isEmpty: Bool

    /// Called only after a valid medication scope fails to decode its inner anchor.
    func anchorRejectionCode(feature: String) -> String {
        feature == "medications" && cursor?.anchor != nil
            ? "INVALID_MEDICATION_DOSE_ANCHOR" : "INVALID_CURSOR"
    }

    func checkpoint(rawAnchor: String?, previous: String?, frozen: Bool, empty: Bool) throws -> String? {
        if frozen, rawAnchor == nil {
            guard empty else { throw MedicationDoseCursor.CursorError.invalid }
            // No advance was proved. Do not save an anchorless substitute for the original.
            return previous
        }
        return try cursor.map { try $0.encoded(anchor: rawAnchor ?? $0.anchor) } ?? rawAnchor ?? previous
    }
}

extension HealthKitModule {
    /// Dose access is per medication. Keep historical concepts alongside the anchor
    /// so a shrinking visible catalog cannot filter out previously imported deletions.
    func withMedicationDoseScope(feature: String, predicate: NSPredicate?,
                                 cursor: String? = nil, replay: Bool = false, freezeScope: Bool = false,
                                 retainedConcepts: Set<String> = [],
                                 completion: @escaping (Result<HealthKitDoseScope, Error>) -> Void)
    {
        guard feature == "medications" else {
            completion(.success(HealthKitDoseScope(predicate: predicate, cursor: nil, isEmpty: false)))
            return
        }
        guard #available(iOS 26.0, *) else {
            completion(.success(HealthKitDoseScope(predicate: nil, cursor: nil, isEmpty: true)))
            return
        }
        let previous: MedicationDoseCursor
        do {
            if freezeScope {
                // Resetting an invalid inner anchor must not recover any new
                // medication's history. The first decode could only reject
                // this anchor if neither of its scope merges expanded it.
                guard cursor?.hasPrefix(MedicationDoseCursor.prefix) == true
                else { throw MedicationDoseCursor.CursorError.invalid }
                previous = try MedicationDoseCursor.decode(cursor).freezingScope(
                    retaining: retainedConcepts, resettingRejectedAnchor: replay,
                ) { inner in
                    do {
                        _ = try HealthKitBoundary.decodeAnchor(inner)
                        return false
                    } catch {
                        return true
                    }
                }
            } else {
                if let cursor, !cursor.hasPrefix(MedicationDoseCursor.prefix) {
                    _ = try HealthKitBoundary.decodeAnchor(cursor)
                }
                previous = try MedicationDoseCursor.decode(cursor).merging(.success(retainedConcepts), replay: false)
            }
        } catch {
            completion(.failure(error))
            return
        }
        var visible = Set<String>()
        var finished = false
        let query = HKUserAnnotatedMedicationQuery(predicate: nil, limit: HKObjectQueryNoLimit) { _, medication, done, error in
            guard !finished else { return }
            do {
                if let error {
                    throw error
                }
                if let medication {
                    try visible.insert(HealthKitBoundary.encodedIdentifier(medication.medication.identifier))
                }
                guard done else { return }
                finished = true
                // Still ask HealthKit for its latest visible catalog. For
                // recovery and continuation, a wider predicate is not allowed.
                let state = try freezeScope ? previous.confirmingFrozenVisibility(visible) :
                    previous.merging(.success(visible), replay: replay)
                let identifiers = try Set(state.concepts.map { encoded in
                    guard let data = Data(base64Encoded: encoded),
                          let identifier = try NSKeyedUnarchiver.unarchivedObject(ofClass: HKHealthConceptIdentifier.self, from: data)
                    else { throw MedicationDoseCursor.CursorError.invalid }
                    return identifier
                })
                // Empty never becomes an unrestricted query or a claim about permission.
                guard !identifiers.isEmpty else {
                    completion(.success(HealthKitDoseScope(predicate: nil, cursor: state, isEmpty: true)))
                    return
                }
                let scope = HKQuery.predicateForMedicationDoseEvent(medicationConceptIdentifiers: identifiers)
                let combined = predicate.map { NSCompoundPredicate(andPredicateWithSubpredicates: [$0, scope]) } ?? scope
                completion(.success(HealthKitDoseScope(predicate: combined, cursor: state, isEmpty: false)))
            } catch {
                finished = true
                completion(.failure(error))
            }
        }
        store.execute(query)
    }
}

extension HealthKitBoundary {
    /// A frozen request is not a generic reset and cannot use a bare anchor.
    static func frozenMedicationScopeFlag(_ raw: Any?, feature: String, cursor: String?) -> Bool? {
        guard let raw else { return false }
        guard feature == "medications", raw as? Bool == true,
              cursor?.hasPrefix(MedicationDoseCursor.prefix) == true
        else { return nil }
        return true
    }

    @available(iOS 26.0, *)
    static func medicationSnapshot(_ medication: HKUserAnnotatedMedication) throws -> [String: Any] {
        var result: [String: Any] = try [
            "conceptIdentifier": encodedIdentifier(medication.medication.identifier),
            "displayText": medication.medication.displayText,
            "generalForm": medication.medication.generalForm.rawValue,
            "isArchived": medication.isArchived,
            "hasSchedule": medication.hasSchedule,
        ]
        if let nickname = medication.nickname {
            result["nickname"] = nickname
        }
        return result
    }

    @available(iOS 26.0, *)
    static func encodedIdentifier(_ identifier: HKHealthConceptIdentifier) throws -> String {
        let data = try NSKeyedArchiver.archivedData(withRootObject: identifier, requiringSecureCoding: true)
        return data.base64EncodedString()
    }

    static func doseStatusName(_ rawValue: Int) -> String {
        switch rawValue {
        case 1: "notInteracted"
        case 2: "notificationNotSent"
        case 3: "snoozed"
        case 4: "taken"
        case 5: "skipped"
        case 6: "notLogged"
        default: "unknown"
        }
    }

    static func scheduleTypeName(_ rawValue: Int) -> String {
        switch rawValue {
        case 1: "asNeeded"
        case 2: "schedule"
        default: "unknown"
        }
    }
}
