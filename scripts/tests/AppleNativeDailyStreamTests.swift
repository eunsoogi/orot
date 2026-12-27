import Foundation
import XCTest
#if canImport(Orot)
    @testable import Orot
#elseif OROT_HOST_SWIFT_TESTS
    @testable import NativeSwiftRegressions
#endif

final class AppleNativeDailyStreamTests: AppleNativeToolLifecycleTestCase {
    /// A Daily report that streams its reply stops showing progress as soon as protection changes.
    func testDailyStreamWithholdsTextAfterProtectionChange() async throws {
        let registry = AppleNativeToolRegistry()
        var epoch = "1"
        var permitted: [Bool] = []
        do {
            _ = try await registry.run(["dailyOwner": "daily", "dailyProtection": "1"], requestId: "stream", protectionEpoch: { epoch }) { generation in
                permitted.append(generation.permitsSnapshot())
                epoch = "2"
                permitted.append(generation.permitsSnapshot())
                return ["text": "synthetic"]
            }
            XCTFail("A retired Daily reply was accepted")
        } catch {}
        XCTAssertEqual(permitted, [true, false])
    }
}
