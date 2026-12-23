import Foundation
@testable import Orot
import XCTest

extension RealtimeVoiceLifecycleTests {
    @MainActor
    func testPreparedBatchRejectsMissingDuplicateAndReorderedOutputs() {
        let owner = LiveResponsesAdmission.Owner(callID: "call", sessionID: "session", epoch: UUID())
        let expected = ["first", "second"].map {
            LiveResponsesAdmission.Request(owner: owner, delegationID: "delegation", responseID: "response",
                                           functionID: $0, name: "local-health-context")
        }
        // The app seals only the explicitly observed slots at the owned completion.
        var observed = LiveCompletedFunctionSet()
        func observe(_ type: String, _ fields: [String: Any]) -> Bool {
            observed.observe(["response_id": "response"], event: fields, type: type, response: "response")
        }
        for (index, request) in expected.enumerated() {
            XCTAssertTrue(observe("response.output_item.added", [
                "output_index": index, "item": ["id": "item-" + request.functionID, "type": "function_call", "call_id": request.functionID],
            ]))
        }
        let terminal = ["response": ["id": "response", "status": "completed"]]
        XCTAssertFalse(observe("response.completed", terminal))
        for (index, request) in expected.enumerated().reversed() {
            XCTAssertTrue(observe("response.output_item.done", [
                "output_index": index, "item": ["id": "item-" + request.functionID, "type": "function_call", "call_id": request.functionID],
            ]))
        }
        XCTAssertNil(observed.completedRequests(expected))
        XCTAssertTrue(observe("response.completed", terminal))
        XCTAssertFalse(observe("response.completed", terminal))
        XCTAssertNil(observed.completedRequests([expected[0], expected[0]]))
        XCTAssertNil(observed.completedRequests([expected[0]]))
        guard let ordered = observed.completedRequests(Array(expected.reversed())) else {
            XCTFail("The owned completion must yield its observed ordered calls"); return
        }
        XCTAssertEqual(ordered, expected)
        let valid = ["first", "second"]
        for mode in ["owned", "unapproved", "no-source", "no-recipient", "cancelled", "replaced"] {
            var issued = [String](), delivered = 0
            let approvals = Set(mode == "unapproved" ? ["first"] : valid)
            let sources = Set(mode == "no-source" ? ["first"] : valid)
            var admission = LiveResponsesAdmission(
                backendModel: "gpt-6-luna", functionName: "local-health-context", backendAllowed: { true },
                mayRun: { _ in true }, approve: { _, finish in finish(false); return {} },
                execute: { _, _ in XCTFail("Preparation cannot execute a tool"); return {} },
                mayDisclose: { request, output in
                    output == "synthetic" && approvals.contains(request.functionID) && sources.contains(request.functionID)
                },
            )
            admission.batchRecipient = { mode == "no-recipient" ? nil : fixtureBatchRecipient }
            admission.batchProof = { request, output in
                issued.append(request.functionID)
                let scope = LiveNativeResultBatch.Owner(call: owner.callID, session: owner.sessionID, epoch: owner.epoch,
                                                        delegation: request.delegationID, response: request.responseID, recipient: fixtureBatchRecipient)
                return .init(owner: scope, function: request.functionID, text: output, kind: .aggregate,
                             sourceCurrent: { $0 == scope && $1 == request.functionID && $2 == Data(output.utf8) }, release: {})
            }
            for ids in [["first"], ["first", "first"], ["second", "first"], ["first", "foreign"], valid] {
                let outputs = ids.map { LiveNativeResultBatch.PreparedOutput(id: $0, output: "synthetic") }
                let allowed = mode == "owned" && ids == valid
                let current = { !["cancelled", "replaced"].contains(mode) }
                XCTAssertEqual(admission.queuePreparedProofBatch(outputs, expected: ordered, current: current) { batch in
                    delivered += 1; batch.retire(); return true
                }, allowed, mode)
                XCTAssertEqual(issued, allowed ? valid : [], mode)
                XCTAssertEqual(delivered, allowed ? 1 : 0, mode)
            }
        }
    }
}

func assertRejectedV3Batch(mode: String, generated: [[String: Any]], decoded: [[String: Any]],
                           written: [[String: Any]], releases: Int, hasProof: Bool) throws
{
    XCTAssertEqual(releases, 0)
    // Without a proof source both calls are answered as not run; the first answer awaits its receipt.
    let answers = written.map { ($0["item"] as? [String: String])?["output"] }
    XCTAssertEqual(answers, mode == "no-terminal-call-list" ? [LiveResponsesAdmission.notRun] : [], mode)
    guard mode == "no-terminal-call-list" else { return }
    XCTAssertFalse(hasProof)
    let tail = generated.compactMap { $0["event_id"] as? String }.filter { $0.hasSuffix("-function-tail") }
    XCTAssertEqual(tail, ["added-function-tail", "done-function-tail"])
    let items = decoded.compactMap { ($0["event"] as? [String: Any])?["item"] as? [String: Any] }
    XCTAssertEqual(Set(items.compactMap { $0["call_id"] as? String }), Set(["function-a", "function-b"]))
    let terminal = try XCTUnwrap(decoded.last?["event"] as? [String: Any])
    XCTAssertEqual(terminal["type"] as? String, "response.completed")
    let response = try XCTUnwrap(terminal["response"] as? [String: Any])
    XCTAssertTrue(try XCTUnwrap(response["output"] as? [Any]).isEmpty)
}
