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
                XCTAssertEqual(admission.queuePreparedProofBatch(outputs, expected: expected, current: current) { batch in
                    delivered += 1; batch.retire(); return true
                }, allowed, mode)
                XCTAssertEqual(issued, allowed ? valid : [], mode)
                XCTAssertEqual(delivered, allowed ? 1 : 0, mode)
            }
        }
    }
}
