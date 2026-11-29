@testable import OpenAIProvider
import XCTest

final class ChatGPTRequestLifecycleGateTests: XCTestCase {
    func testSignOutClaimsAQueuedTerminalTicketAndSuppressesItsCompletion() throws {
        let gate = ChatGPTRequestLifecycleGate()
        let ticket = try acceptedTicket(gate)
        var delivered = [String]()
        let queuedDelta = {
            gate.deliver(ticket, terminal: false) { delivered.append("delta") }
        }
        XCTAssertTrue(gate.reserveTerminal(ticket))

        let cancelled = try XCTUnwrap(gate.beginSignOut(for: ticket.issuedClientID))
        XCTAssertEqual(cancelled.map(\.id), [ticket.id])
        XCTAssertFalse(queuedDelta())
        XCTAssertFalse(gate.deliver(ticket, terminal: true) { delivered.append("completed") })

        XCTAssertTrue(delivered.isEmpty)
    }

    func testQueuedDeltaIsDeliveredBeforeReservedTerminalPacket() throws {
        let gate = ChatGPTRequestLifecycleGate()
        let ticket = try acceptedTicket(gate)
        var delivered = [String]()
        // Model an earlier main-queue callback draining after the stream reserves completion.
        let queuedDelta = {
            gate.deliver(ticket, terminal: false) { delivered.append("delta") }
        }

        XCTAssertTrue(gate.reserveTerminal(ticket))
        XCTAssertTrue(queuedDelta())
        XCTAssertTrue(gate.deliver(ticket, terminal: true) { delivered.append("completed") })

        XCTAssertEqual(delivered, ["delta", "completed"])
    }

    func testDeliveredTerminalWinsBeforeLaterSignOut() throws {
        let gate = ChatGPTRequestLifecycleGate()
        let ticket = try acceptedTicket(gate)
        XCTAssertTrue(gate.reserveTerminal(ticket))
        var delivered = [String]()

        XCTAssertTrue(gate.deliver(ticket, terminal: true) { delivered.append("completed") })
        XCTAssertEqual(gate.beginSignOut(for: ticket.issuedClientID)?.count, 0)

        XCTAssertEqual(delivered, ["completed"])
    }

    func testPhotoStopRetiresReservedCompletionWithoutAffectingReusedID() throws {
        let gate = ChatGPTRequestLifecycleGate()
        let stopped = try acceptedTicket(gate, cancelReservedTerminal: true)
        var delivered = [String]()
        let lateCompletion = { gate.deliver(stopped, terminal: true) { delivered.append("stale") } }
        XCTAssertTrue(gate.reserveTerminal(stopped))
        XCTAssertTrue(gate.cancel(stopped))
        let current = try acceptedTicket(gate, cancelReservedTerminal: true)
        XCTAssertTrue(gate.reserveTerminal(current))
        XCTAssertFalse(lateCompletion())
        XCTAssertTrue(gate.deliver(current, terminal: true) { delivered.append("current") })
        XCTAssertFalse(gate.cancel(current))
        XCTAssertEqual(delivered, ["current"])
    }

    func testGenericTerminalStillWinsOverLateStop() throws {
        let gate = ChatGPTRequestLifecycleGate()
        let ticket = try acceptedTicket(gate)
        XCTAssertTrue(gate.reserveTerminal(ticket))
        XCTAssertFalse(gate.cancel(ticket))
        var delivered = false
        XCTAssertTrue(gate.deliver(ticket, terminal: true) { delivered = true })
        XCTAssertTrue(delivered)
    }

    private func acceptedTicket(_ gate: ChatGPTRequestLifecycleGate, cancelReservedTerminal: Bool = false) throws -> ChatGPTRequestLifecycleGate.Ticket {
        guard case let .accepted(ticket) = gate.register("request-1", issuedClientID: "account-1", cancelReservedTerminal: cancelReservedTerminal) else {
            throw GateTestError.registrationFailed
        }
        return ticket
    }
}

private enum GateTestError: Error {
    case registrationFailed
}
