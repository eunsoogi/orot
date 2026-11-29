import Foundation
@testable import OpenAIProvider
import XCTest

final class PhotoTerminalReceiptGateTests: XCTestCase {
    private let row = "photo-reply:0123456789abcdef0123456789abcdef"
    private let otherRow = "photo-reply:1123456789abcdef0123456789abcdef"

    private final class LifetimeProbe {
        let closed: () -> Void
        init(_ closed: @escaping () -> Void) {
            self.closed = closed
        }

        deinit { closed() }
    }

    func testReceiptRequiresSameOwnerEmitterAndExactOneUseChallenge() {
        let gate = PhotoTerminalReceiptGate()
        let emitter = NSObject()
        let other = NSObject()
        let owner = PhotoTerminalReceiptGate.Owner { true }
        XCTAssertNil(gate.offer(request: row, emitter: emitter, owner: owner))
        XCTAssertFalse(gate.bind(request: "ordinary-request", account: "local", emitter: emitter, owner: owner))
        XCTAssertTrue(gate.bind(request: row, account: "local", emitter: emitter, owner: owner))
        XCTAssertNil(gate.offer(request: "other", emitter: emitter, owner: owner))
        XCTAssertNil(gate.offer(request: row, emitter: other, owner: owner))
        let receipt = gate.offer(request: row, emitter: emitter, owner: owner) ?? ""
        XCTAssertNotNil(UUID(uuidString: receipt))
        XCTAssertNil(gate.offer(request: row, emitter: emitter, owner: owner))
        XCTAssertFalse(gate.consume(request: row, receipt: "other", emitter: emitter))
        XCTAssertFalse(gate.consume(request: "other", receipt: receipt, emitter: emitter))
        XCTAssertFalse(gate.consume(request: row, receipt: receipt, emitter: other))
        XCTAssertTrue(gate.consume(request: row, receipt: receipt, emitter: emitter))
        XCTAssertFalse(gate.consume(request: row, receipt: receipt, emitter: emitter))
        XCTAssertFalse(gate.bind(request: row, account: "local", emitter: emitter, owner: owner))
    }

    func testSignOutStopAndLeaseLossDoNotAuthorizeReplacement() {
        let gate = PhotoTerminalReceiptGate()
        let emitter = NSObject()
        var current = true
        let owner = PhotoTerminalReceiptGate.Owner { current }
        XCTAssertTrue(gate.bind(request: row, account: "local", emitter: emitter, owner: owner))
        let receipt = gate.offer(request: row, emitter: emitter, owner: owner) ?? ""
        gate.retire(account: "different", emitter: emitter)
        current = false
        XCTAssertFalse(gate.consume(request: row, receipt: receipt, emitter: emitter))
        current = true
        let newOwner = PhotoTerminalReceiptGate.Owner { true }
        XCTAssertTrue(gate.bind(request: row, account: "local", emitter: emitter, owner: newOwner))
        XCTAssertNil(gate.offer(request: row, emitter: emitter, owner: owner))
        let later = gate.offer(request: row, emitter: emitter, owner: newOwner) ?? ""
        gate.retire(request: row, emitter: emitter)
        XCTAssertFalse(gate.consume(request: row, receipt: later, emitter: emitter))
        let accountOwner = PhotoTerminalReceiptGate.Owner { true }
        XCTAssertTrue(gate.bind(request: otherRow, account: "local", emitter: emitter, owner: accountOwner))
        let other = gate.offer(request: otherRow, emitter: emitter, owner: accountOwner) ?? ""
        gate.retire(account: "local", emitter: emitter)
        XCTAssertFalse(gate.consume(request: otherRow, receipt: other, emitter: emitter))
    }

    func testWeakEmitterAndRetiredForegroundEpochCannotRevive() throws {
        let gate = PhotoTerminalReceiptGate()
        let owner = PhotoTerminalReceiptGate.Owner { true }
        var deallocated = false
        var emitter: LifetimeProbe? = LifetimeProbe { deallocated = true }
        let receipt: String
        do {
            let candidate = try XCTUnwrap(emitter)
            XCTAssertTrue(gate.bind(request: row, account: "local", emitter: candidate, owner: owner))
            receipt = try XCTUnwrap(gate.offer(request: row, emitter: candidate, owner: owner))
        }
        emitter = nil
        XCTAssertTrue(deallocated)
        XCTAssertFalse(gate.consume(request: row, receipt: receipt, emitter: NSObject()))
        let replacement = NSObject()
        XCTAssertFalse(gate.bind(request: row, account: "local", emitter: replacement, owner: owner))
        gate.retire()
        XCTAssertFalse(gate.consume(request: row, receipt: receipt, emitter: replacement))
    }
}
