import Foundation
#if canImport(Orot)
    @testable import Orot
#elseif OROT_HOST_SWIFT_TESTS
    @testable import NativeSwiftRegressions
#endif
import XCTest

#if canImport(Orot)
    typealias MedicationDoseCursorTestCase = OrotFailFastTestCase
#else
    typealias MedicationDoseCursorTestCase = XCTestCase
#endif

/// Uses synthetic opaque identifiers; never deletes personal Health data to test reconciliation.
final class MedicationDoseCursorTests: MedicationDoseCursorTestCase {
    func testCatalogShrinkageAndEmptyVisibilityRetainDeletionScope() throws {
        let initial = MedicationDoseCursor(anchor: "page", concepts: ["A", "B"])
        let restored = try MedicationDoseCursor.decode(initial.encoded(anchor: initial.anchor))
        let shrunk = try restored.merging(.success(["B"]), replay: false)
        XCTAssertEqual(shrunk.concepts, ["A", "B"], "A tombstones must still match the anchored query")
        XCTAssertEqual(shrunk.anchor, "page")
        let empty = try shrunk.merging(.success([]), replay: false)
        XCTAssertEqual(empty.concepts, ["A", "B"])
        XCTAssertEqual(empty.anchor, "page", "Empty visibility is not deletion or permission evidence")
        let fresh = try MedicationDoseCursor.decode(nil).merging(.success([]), replay: false)
        XCTAssertTrue(fresh.concepts.isEmpty, "An initial empty scope must stay restrictive")
        XCTAssertNil(fresh.anchor)
    }

    func testRejectedAnchorReplayAndContinuationKeepTheSameConcepts() throws {
        let original = MedicationDoseCursor(anchor: "invalid", concepts: ["A", "B"])
        let reset = try original.freezingScope(retaining: ["A"], resettingRejectedAnchor: true) {
            $0 == "invalid"
        }
        XCTAssertNil(reset.anchor)
        XCTAssertEqual(try reset.confirmingFrozenVisibility(["B"]).concepts, ["A", "B"])
        XCTAssertThrowsError(try reset.confirmingFrozenVisibility(["B", "new-medication"]))
        XCTAssertThrowsError(try original.freezingScope(retaining: ["new-medication"], resettingRejectedAnchor: true) {
            $0 == "invalid"
        })

        let next = try MedicationDoseCursor.decode(reset.encoded(anchor: "valid"))
        let continued = try next.freezingScope(retaining: [], resettingRejectedAnchor: false) {
            $0 == "invalid"
        }
        XCTAssertEqual(try continued.confirmingFrozenVisibility([]).anchor, "valid")
        XCTAssertEqual(continued.concepts, original.concepts)
        XCTAssertThrowsError(try continued.confirmingFrozenVisibility(["new-medication"]))
        // Ordinary catalog expansion keeps the existing user-initiated replay semantics.
        XCTAssertEqual(try next.merging(.success(["new-medication"]), replay: true).concepts,
                       ["A", "B", "new-medication"])
    }

    func testFrozenScopeRejectsUnconfirmedOrMissingInnerAnchor() {
        let valid = MedicationDoseCursor(anchor: "valid", concepts: ["A"])
        let empty = MedicationDoseCursor(anchor: nil, concepts: ["A"])
        let invalid = MedicationDoseCursor(anchor: "invalid", concepts: ["A"])
        XCTAssertThrowsError(try valid.freezingScope(retaining: [], resettingRejectedAnchor: true) { _ in false })
        XCTAssertThrowsError(try empty.freezingScope(retaining: [], resettingRejectedAnchor: true) { _ in true })
        XCTAssertThrowsError(try empty.freezingScope(retaining: [], resettingRejectedAnchor: false) { _ in false })
        XCTAssertThrowsError(try invalid.freezingScope(retaining: [], resettingRejectedAnchor: false) { _ in true })
    }

    func testReplayExpansionAndErrorsPreserveCheckpointInvariants() throws {
        let previous = MedicationDoseCursor(anchor: "page", concepts: ["A", "B"])
        let replay = try previous.merging(.success(["B"]), replay: true)
        XCTAssertNil(replay.anchor)
        XCTAssertEqual(replay.concepts, ["A", "B"])
        let expanded = try previous.merging(.success(["C"]), replay: false)
        XCTAssertNil(expanded.anchor, "New concepts require their older dose history")
        XCTAssertEqual(expanded.concepts, ["A", "B", "C"])
        let failure = NSError(domain: "SyntheticMedicationCatalog", code: 1)
        XCTAssertThrowsError(try previous.merging(.failure(failure), replay: false))
        XCTAssertEqual(previous.anchor, "page")
        XCTAssertEqual(previous.concepts, ["A", "B"])
        XCTAssertThrowsError(try MedicationDoseCursor.decode(MedicationDoseCursor.prefix + "broken"))
        XCTAssertNil(try MedicationDoseCursor.decode("legacy-anchor").anchor)
    }
}
