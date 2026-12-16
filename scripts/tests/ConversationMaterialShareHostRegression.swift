import CryptoKit
import Foundation
import SQLite3

/// Exercise the shipping query with synthetic records on host SQLite.
/// The production SQLCipher connection and UIKit presentation are separate checks.
final class MaterialStore: ConversationMaterialReading {
    let db: OpaquePointer
    var open = true
    var inspecting = false
    private(set) var reads = 0
    let selection: ConversationMaterialSelection

    init(pattern: Bool = false, path: String = ":memory:") {
        var handle: OpaquePointer?
        precondition(sqlite3_open(path, &handle) == SQLITE_OK)
        db = handle!
        let kind = pattern ? "health_pattern" : "possibilities"
        let field = pattern ? "'$.healthPattern.status','ready'" : "'$.entryIntent','possibilities'"
        let schema = """
        CREATE TABLE conversation_artifacts(id,session_id,created_at,result_json);
        CREATE TABLE conversation_artifact_sessions(id,version,hidden,generation);
        CREATE TABLE conversation_artifact_generation(singleton,generation);
        CREATE TABLE conversation_requests(id,session_id,session_version,created_at,status,question,input_json,interruption_reason,local_outcome_json);
        CREATE TABLE conversation_completions(message_id,session_id,request_id);
        CREATE TABLE conversation_artifact_removed_sessions(id);
        CREATE TABLE conversation_deleted_artifacts(id);
        CREATE TABLE conversation_invalid_parents(id);
        CREATE TABLE conversation_request_sources(request_id);
        CREATE TABLE source_records(id,revision);
        INSERT INTO source_records VALUES('source',1);
        INSERT INTO conversation_artifact_sessions VALUES('owned',3,0,7);
        INSERT INTO conversation_artifact_generation VALUES(1,7);
        INSERT INTO conversation_requests VALUES('chosen','owned',3,'date','completed','private question',NULL,NULL,NULL);
        INSERT INTO conversation_completions VALUES('chosen','owned','chosen');
        INSERT INTO conversation_artifacts VALUES('chosen','owned','date',
          json_set(json_object('id','chosen','sessionId','owned','createdAt','date','question','private question',
            'status','complete','answer','저장한 답변','modelId','private model'),\(field)));
        INSERT INTO conversation_artifacts VALUES('peer','owned','date','{}');
        """
        precondition(sqlite3_exec(db, schema, nil, nil, nil) == SQLITE_OK)
        let fields: [String: Any] = [
            "id": "chosen", "session": "owned", "version": 3, "generation": 7, "schema": 10,
            "createdAt": "date", "kind": kind, "anchor": "generated-report-owner-local-conversation:chosen",
        ]
        selection = ConversationMaterialSelection.decode(fields)!
        for invalid in [["kind": "daily_report"], ["anchor": "other"], ["answer": "caller supplied"]] {
            precondition(ConversationMaterialSelection.decode(fields.merging(invalid) { _, new in new }) == nil)
        }
    }

    deinit {
        sqlite3_close(db)
    }

    func change(_ sql: String) {
        precondition(sqlite3_exec(db, sql, nil, nil, nil) == SQLITE_OK)
    }

    func withConversationMaterial(id: String, inspect: (String) -> Bool) -> Bool {
        guard open, !inspecting else { return false }
        reads += 1
        change("BEGIN IMMEDIATE")
        defer { change("ROLLBACK") }
        var statement: OpaquePointer?
        precondition(sqlite3_prepare_v2(db, OrotConversationMaterialQuery(), -1, &statement, nil) == SQLITE_OK)
        defer { sqlite3_finalize(statement) }
        return id.withCString { key in
            guard sqlite3_bind_text(statement, 1, key, -1, nil) == SQLITE_OK,
                  sqlite3_step(statement) == SQLITE_ROW, let raw = sqlite3_column_text(statement, 0)
            else { return false }
            let sample = String(cString: raw)
            precondition(!sample.contains("private question") && !sample.contains("private model"))
            guard sqlite3_step(statement) == SQLITE_DONE else { return false }
            inspecting = true
            defer { inspecting = false }
            return inspect(sample)
        }
    }
}

@main
@MainActor
enum ConversationMaterialShareHostRegression {
    private static let digest = SHA256.hash(data: Data("저장한 답변".utf8)).map { String(format: "%02x", $0) }.joined()

    static func issue(_ store: MaterialStore) -> ConversationMaterialGrant {
        ConversationMaterialGrant(selection: store.selection, store: store, current: { true })!
    }

    static func present(_ grant: ConversationMaterialGrant, _ store: MaterialStore, beforeConfirmation: () -> Void = {}) {
        var shown = 0
        precondition(grant.present(approvedDigest: digest, current: { true }) {
            precondition(store.inspecting)
            shown += 1
        })
        precondition(shown == 1)
        precondition(!grant.deliver(current: { true }) { _ in fatalError("Premature content") })
        beforeConfirmation()
        precondition(grant.confirmPresentation())
    }

    private static func refuse(_ grant: ConversationMaterialGrant, visible: Bool = true) {
        precondition(!grant.deliver(current: { visible }) { _ in fatalError("Stale delivery") })
        precondition(!grant.delivered)
    }

    private static func validateRevisions() {
        for mutation in [
            "DELETE FROM conversation_artifacts WHERE id='chosen'",
            "UPDATE conversation_artifacts SET result_json=json_set(result_json,'$.answer','other') WHERE id='chosen'",
            "UPDATE conversation_artifact_sessions SET version=4",
            "UPDATE conversation_artifact_sessions SET hidden=1",
            "UPDATE conversation_artifact_generation SET generation=8",
            "UPDATE conversation_requests SET question='different'",
            "UPDATE conversation_requests SET input_json='{}'",
            "UPDATE conversation_requests SET interruption_reason='interrupted'",
            "UPDATE conversation_requests SET local_outcome_json='{}'",
            "UPDATE conversation_requests SET status='interrupted'",
            "DELETE FROM conversation_completions",
            "INSERT INTO conversation_artifact_removed_sessions VALUES('owned')",
            "INSERT INTO conversation_deleted_artifacts VALUES('chosen')",
            "INSERT INTO conversation_invalid_parents VALUES('chosen')",
            "INSERT INTO conversation_request_sources VALUES('chosen')",
            "UPDATE source_records SET revision=2",
            "UPDATE source_records SET revision=2; UPDATE source_records SET revision=1",
            "UPDATE conversation_artifacts SET result_json=json_set(result_json,'$.answer','other') WHERE id='chosen'; UPDATE conversation_artifacts SET result_json=json_set(result_json,'$.answer','저장한 답변') WHERE id='chosen'",
            "CREATE TABLE changed_schema(id)",
        ] {
            let store = MaterialStore()
            let before = issue(store)
            let after = issue(store)
            present(after, store)
            store.change(mutation)
            precondition(!before.present(approvedDigest: digest, current: { true }) { fatalError("Stale presentation") })
            refuse(after)
        }
    }

    private static func validateRefusals() {
        // These originals must not become offers, even with a fresh revision.
        for change in [
            "'$.answer','   '", "'$.status','interrupted'", "'$.sessionId','foreign'",
            "'$.possibilityPhotoSources',json_object()", "'$.treatmentContext',json_object()",
            "'$.dailyReport',json_object()", "'$.visitQuestions',json_array()",
            "'$.healthSummary',json_object()", "'$.submittedInput',json_object()",
            "'$.entryIntent','other'", "'$.healthPattern.status','ready'",
        ] {
            let store = MaterialStore()
            store.change("UPDATE conversation_artifacts SET result_json=json_set(result_json,\(change)) WHERE id='chosen'")
            precondition(ConversationMaterialGrant(selection: store.selection, store: store, current: { true }) == nil)
        }
        let store = MaterialStore()
        let grant = issue(store)
        present(grant, store)
        // Lose the view after entering the native read. No positive check on
        // a later call can revive an offer that crossed this transition.
        precondition(!grant.deliver(current: { !store.inspecting }) { _ in fatalError("Departed during handoff") })
        refuse(grant)
        let other = issue(store)
        precondition(!other.present(approvedDigest: digest, current: { !store.inspecting }) { fatalError("Departed during presentation") })
        precondition(!other.confirmPresentation())
    }

    private static func validateExternalChange() throws {
        let file = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: file) }
        let store = MaterialStore(path: file.path)
        let grant = issue(store)
        present(grant, store)
        var writer: OpaquePointer?
        precondition(sqlite3_open(file.path, &writer) == SQLITE_OK)
        defer { sqlite3_close(writer) }
        precondition(sqlite3_exec(writer, "UPDATE source_records SET revision=2", nil, nil, nil) == SQLITE_OK)
        refuse(grant)
    }

    static func main() throws {
        for pattern in [false, true] {
            let store = MaterialStore(pattern: pattern)
            let grant = issue(store)
            present(grant, store)
            var result: String?
            precondition(grant.deliver(current: { true }) {
                precondition(store.inspecting)
                result = $0
            })
            precondition(result == "저장한 답변" && grant.delivered)
            grant.retire()
            precondition(!grant.deliver(current: { true }) { _ in fatalError("Retired item") })
        }
        let store = MaterialStore()
        let cancelled = issue(store)
        present(cancelled, store)
        cancelled.retire()
        refuse(cancelled)
        let moved = issue(store)
        present(moved, store)
        refuse(moved, visible: false)
        refuse(moved)
        let stale = issue(store)
        precondition(!stale.present(approvedDigest: digest, current: { false }) { fatalError("Departed route") })
        let wrong = issue(store)
        precondition(!wrong.present(approvedDigest: "other", current: { true }) { fatalError("Unapproved text") })
        let retired = issue(store)
        present(retired, store)
        store.open = false
        refuse(retired)
        validateRevisions()
        validateRefusals()
        try validateExternalChange()
        #if OROT_TESTS && targetEnvironment(macCatalyst)
            validateDestinationRequests()
        #endif
        print("Conversation material query, revision and delivery checks passed")
    }
}
