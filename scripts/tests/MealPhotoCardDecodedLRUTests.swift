import Foundation
@testable import NativeSwiftRegressions
import XCTest

final class MealPhotoCardDecodedLRUTests: XCTestCase {
    final class Pixels {}
    func testRevisitUsesTheSameDecodedPixelsUntilWeightedEviction() {
        var cache = MealPhotoDecodedLRU<Pixels>(limit: 10)
        let pixels = Pixels()
        cache.put(pixels, key: "card/stamp-old", bytes: 4)
        cache.put(Pixels(), key: "other", bytes: 4)
        XCTAssertTrue(cache.value(for: "card/stamp-old") === pixels)
        XCTAssertNil(cache.value(for: "card/stamp-edited"))
        cache.put(Pixels(), key: "card/stamp-edited", bytes: 5)
        XCTAssertNil(cache.value(for: "other"))
        XCTAssertEqual(cache.retainedBytes, 9)
    }

    func testPressureOnlyDiscardsCacheOwnershipAndNeverVisiblePixels() {
        var cache = MealPhotoDecodedLRU<Pixels>(limit: 10)
        cache.put(Pixels(), key: "visible", bytes: 4)
        let displayed = cache.value(for: "visible")
        weak var image = displayed
        cache.clear()
        XCTAssertNil(cache.value(for: "visible"))
        XCTAssertEqual(cache.retainedBytes, 0)
        XCTAssertTrue(image === displayed)
        cache.put(Pixels(), key: "too-big", bytes: 11)
        XCTAssertNil(cache.value(for: "too-big"))
    }

    func testHeldDecodeRetiresOldPixelsButCanRetryAnUnrelatedChangeOnlyOnce() {
        var gate = MealPhotoCardReadAuthority()
        let visible = gate.start("live")
        let removed = gate.start("removed")
        XCTAssertTrue(gate.prepare(visible)) // first decode is now held
        let mutation = gate.begin(.touch(["removed"]))
        XCTAssertTrue(gate.admits("live"))
        XCTAssertFalse(gate.admits("removed"))
        XCTAssertEqual(gate.check(removed), .retired)
        XCTAssertEqual(gate.check(visible), .retry) // held pixels may not be published
        XCTAssertTrue(gate.prepare(visible)) // one new protected lookup
        gate.end(mutation)
        let second = gate.begin(.retain(["live"]))
        XCTAssertEqual(gate.check(visible), .retired) // never loops on another mutation
        gate.end(second)
        XCTAssertEqual(gate.check(removed), .retired)
    }

    func testGlobalOwnerRetirementCannotBecomeARetryOrReadmission() {
        var gate = MealPhotoCardReadAuthority()
        let old = gate.start("same")
        let mutation = gate.begin(.retain([]))
        gate.retireAll()
        XCTAssertFalse(gate.admits("same"))
        gate.end(mutation)
        XCTAssertEqual(gate.check(old), .retired)
        let new = gate.start("other")
        XCTAssertEqual(gate.check(new), .current)
    }

    func testChangingAnUnrelatedPhotoKeepsWarmPixelsAndEvictsOnlyAffectedID() {
        var cache = MealPhotoDecodedLRU<Pixels>(limit: 10)
        let live = Pixels()
        cache.put(live, key: "opaque warm key", bytes: 4, sourceID: "live")
        cache.put(Pixels(), key: "opaque removed key", bytes: 4, sourceID: "removed")
        cache.removeSources(affected: MealPhotoCardReadAuthority.Change.touch(["removed"]).affects)
        XCTAssertTrue(cache.value(for: "opaque warm key") === live)
        XCTAssertNil(cache.value(for: "opaque removed key"))
        XCTAssertEqual(cache.retainedBytes, 4)
    }

    func testQueuedChangesDoNotSpendDecodeRetryAndUndoDoesNotReviveOldTicket() {
        var gate = MealPhotoCardReadAuthority()
        let untouched = gate.start("warm")
        let old = gate.start("undo")
        let stage = gate.begin(.touch(["undo"]))
        gate.end(stage)
        XCTAssertTrue(gate.prepare(untouched))
        XCTAssertEqual(gate.check(untouched), .current)
        let undo = gate.begin(.touch(["undo"]))
        XCTAssertFalse(gate.admits("undo"))
        XCTAssertEqual(gate.check(untouched), .retry)
        gate.end(undo)
        XCTAssertTrue(gate.admits("undo"))
        XCTAssertFalse(gate.prepare(old))
        let current = gate.start("undo")
        XCTAssertTrue(gate.prepare(current))
    }
}
