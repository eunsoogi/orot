import Foundation
import HealthKit
@testable import Orot
import React
import XCTest

/// This opt-in check uses the actual HealthKit selectors on an owned empty Simulator.
/// Neither the medication catalog nor dose callbacks use the synthetic bridge fixture.
final class NativeMedicationQueryTests: XCTestCase {
    private enum Reply {
        case resolved(NSDictionary?)
        case rejected(String)
    }

    private enum ProbeError: Error {
        case unavailable
        case nonemptyCatalog
        case unexpectedReply
    }

    func testEmptyNativeMedicationDoseChangesPreserveCursor() throws {
        let module = try emptyCatalogModule()
        // Noncanonical whitespace proves the existing composite is preserved verbatim.
        let existing = MedicationDoseCursor.prefix +
            Data("{ \"concepts\" : [] }".utf8).base64EncodedString()
        let cursors: [String?] = [nil, existing]
        for cursor in cursors {
            try assertEmptyChanges(call { resolve, reject in
                module.querySampleChanges(changesRequest(cursor: cursor) as NSDictionary, resolver: resolve, rejecter: reject)
            }, cursor: cursor)
        }

        // Recovery may not manufacture an advance for a frozen empty domain.
        // The importer can still reject the unchanged replay as it did before.
        let rejected = try invalidInnerCursor()
        var retry = changesRequest(cursor: rejected)
        retry["freezeMedicationDoseScope"] = true
        retry["resetAnchor"] = true
        try assertEmptyChanges(call { resolve, reject in
            module.querySampleChanges(retry as NSDictionary, resolver: resolve, rejecter: reject)
        }, cursor: rejected)
    }

    func testEmptyNativeMedicationSnapshotCompletes() throws {
        let module = try emptyCatalogModule()
        let request: NSDictionary = [
            "feature": "medications", "sampleKind": "medicationDoseEvents",
            "startDate": "2025-01-01T00:00:00Z", "endDate": "2025-01-02T00:00:00Z", "limit": 2,
        ]
        let result = try completed(call { resolve, reject in
            module.querySamples(request, resolver: resolve, rejecter: reject)
        })
        XCTAssertTrue(try XCTUnwrap(result["samples"] as? [Any]).isEmpty)
    }

    func testEmptyNativeMedicationScopeStillRejectsInvalidInnerAnchor() throws {
        let module = try emptyCatalogModule()
        let cursor = try invalidInnerCursor()
        let reply = try call { resolve, reject in
            module.querySampleChanges(changesRequest(cursor: cursor) as NSDictionary, resolver: resolve, rejecter: reject)
        }
        guard case let .rejected(code) = reply else {
            return XCTFail("An invalid inner anchor cannot be a successful empty query")
        }
        XCTAssertEqual(code, "INVALID_MEDICATION_DOSE_ANCHOR")
    }

    private func emptyCatalogModule() throws -> HealthKitModule {
        #if !targetEnvironment(simulator)
            throw XCTSkip("Only an explicitly allocated disposable Simulator is permitted")
        #else
            try XCTSkipUnless(
                ProcessInfo.processInfo.environment["OROT_EMPTY_MEDICATION_SYSTEM_TEST"] == "YES",
                "Requires an explicitly allocated Simulator with no annotated medications",
            )
            guard #available(iOS 26.0, *), HKHealthStore.isHealthDataAvailable() else {
                throw ProbeError.unavailable
            }
            // A fresh module does not activate any synthetic fixture.
            let module = HealthKitModule()
            let catalog = try completed(call { resolve, reject in
                module.queryMedicationDefinitions(0, resolver: resolve, rejecter: reject)
            })
            guard catalog["completeSnapshot"] as? Bool == true,
                  (catalog["medications"] as? [Any])?.isEmpty == true
            else { throw ProbeError.nonemptyCatalog }
            return module
        #endif
    }

    private func changesRequest(cursor: String?) -> [String: Any] {
        [
            "feature": "medications", "sampleKind": "medicationDoseEvents",
            "limit": 2, "cursor": cursor as Any? ?? NSNull(),
        ]
    }

    private func invalidInnerCursor() throws -> String {
        let invalid = "not-a-valid-archived-anchor"
        return try MedicationDoseCursor(anchor: invalid, concepts: []).encoded(anchor: invalid)
    }

    private func assertEmptyChanges(_ reply: Reply, cursor: String?) throws {
        let result = try completed(reply)
        XCTAssertTrue(try XCTUnwrap(result["addedSamples"] as? [Any]).isEmpty)
        XCTAssertTrue(try XCTUnwrap(result["deletedSampleIds"] as? [Any]).isEmpty)
        XCTAssertEqual(result["hasMore"] as? Bool, false)
        if let cursor {
            XCTAssertEqual(result["cursor"] as? String, cursor)
        } else {
            XCTAssertTrue(result["cursor"] is NSNull)
        }
    }

    private func completed(_ reply: Reply) throws -> NSDictionary {
        guard case let .resolved(value) = reply else {
            XCTFail("The native HealthKit selector rejected rather than completing")
            throw ProbeError.unexpectedReply
        }
        let result = try XCTUnwrap(value)
        XCTAssertEqual(result["availability"] as? String, "available")
        XCTAssertEqual(result["status"] as? String, "completed")
        XCTAssertEqual(result["readAuthorization"] as? String, "notObservable")
        return result
    }

    /// Observe the real React Native bridge callback without exposing provider data in test logs.
    private func call(_ start: (@escaping RCTPromiseResolveBlock, @escaping RCTPromiseRejectBlock) -> Void) throws -> Reply {
        let finished = expectation(description: "Native HealthKit selector settled")
        finished.assertForOverFulfill = true
        let lock = NSLock()
        var reply: Reply?
        func settle(_ result: Reply) {
            lock.lock()
            if case nil = reply {
                reply = result
            }
            lock.unlock()
            finished.fulfill()
        }
        start({ settle(.resolved($0 as? NSDictionary)) },
              { code, _, _ in settle(.rejected(code ?? "")) })
        XCTAssertEqual(XCTWaiter.wait(for: [finished], timeout: 30), .completed)
        lock.lock()
        defer { lock.unlock() }
        return try XCTUnwrap(reply)
    }
}
