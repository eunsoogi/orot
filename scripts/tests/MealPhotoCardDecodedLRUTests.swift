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
}
