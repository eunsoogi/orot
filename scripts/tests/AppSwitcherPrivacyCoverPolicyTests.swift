@testable import NativeSwiftRegressions
import XCTest

/// Replays the scene lifecycle orders iOS delivers around the app switcher and
/// asserts when the shipping policy shows or removes the privacy cover.
final class AppSwitcherPrivacyCoverPolicyTests: XCTestCase {
    private typealias Event = AppSwitcherPrivacyCoverPolicy.Event

    private func replay(_ events: [Event]) -> [Bool] {
        var policy = AppSwitcherPrivacyCoverPolicy()
        return events.map { policy.apply($0) }
    }

    func testColdActiveLaunchShowsNoCover() {
        XCTAssertEqual(replay([.willEnterForeground, .didBecomeActive]), [false, false])
    }

    func testBackgroundRoundTripCoversTheSnapshotAndRevealsOnActivation() {
        XCTAssertEqual(
            replay([.willResignActive, .didEnterBackground, .willEnterForeground, .didBecomeActive]),
            [true, true, true, false],
        )
    }

    func testSwitcherOpenedAndClosedWithoutBackgroundRevealsOnActivation() {
        XCTAssertEqual(replay([.willResignActive, .didBecomeActive]), [true, false])
    }

    func testQuickReturnBeforeForegroundCallbacksStillReveals() {
        // A fast return can deliver activation right after background with no
        // separate will-enter-foreground callback observed by the scene.
        XCTAssertEqual(replay([.willResignActive, .didEnterBackground, .didBecomeActive]), [true, true, false])
    }

    func testForegroundWithoutActivationKeepsTheCover() {
        // The switcher can bring the scene to foreground inactive; private
        // content must not reappear until the scene is active.
        XCTAssertEqual(
            replay([.willResignActive, .didEnterBackground, .willEnterForeground, .willResignActive]),
            [true, true, true, true],
        )
    }

    func testBackgroundWithoutResignStillCovers() {
        XCTAssertEqual(replay([.didEnterBackground]), [true])
    }

    func testRepeatedCallbacksAreIdempotent() {
        XCTAssertEqual(
            replay([.willResignActive, .willResignActive, .didBecomeActive, .didBecomeActive]),
            [true, true, false, false],
        )
    }

    func testRepeatedRoundTripsAlwaysEndRevealed() {
        let round: [Event] = [.willResignActive, .didEnterBackground, .willEnterForeground, .didBecomeActive]
        XCTAssertEqual(replay(round + round + [.willResignActive, .didBecomeActive]).last, false)
    }

    func testDisconnectRetiresTheCover() {
        XCTAssertEqual(replay([.willResignActive, .didEnterBackground, .didDisconnect]), [true, true, false])
    }
}
