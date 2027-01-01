import Foundation

/// The changes of memories and records from the user's own words, then the saves of
/// a stored Conversation original. The model proposes words or names an opaque
/// target; the app finds them in its own record and writes them at once.
extension LiveCommonToolCatalog {
    static var saves: [[String: Any]] {
        verified(saveBytes, digest: saveDigest, count: 6)
    }

    static func isSave(_ name: String) -> Bool {
        saves.contains { $0["name"] as? String == name }
    }

    /// The tool and one closed outcome. No original, title or storage identity crosses.
    static func validSaveResult(_ name: String, _ raw: String) -> Bool {
        guard (1 ... 256).contains(raw.utf8.count),
              let object = try? JSONSerialization.jsonObject(with: Data(raw.utf8)) as? [String: String],
              object.count == 2, object["tool"] == name, let status = object["status"]
        else { return false }
        return ["saved", "not_saved", "nothing_to_save", "unknown"].contains(status)
    }

    // BEGIN GENERATED LIVE SAVE CATALOG
    // Generated from the stock Conversation save declarations; do not edit.
    private static let saveDigest = "bedeae874069dad2acdb52c4a5cae3c907d1f5ff7b7076ef10633f17df6e3447"
    private static let saveBytes =
        "W3siZGVzY3JpcHRpb24iOiJLZWVwLCBjaGFuZ2Ugb3IgcmVtb3ZlIG9uZSBmYWN0IHBlciBjYWxsOyBhc2sgd2hpY2ggaW4g" +
        "dGhlIHJlcGx5IGlmIHVuY2xlYXIsIHVzZSB0aGVpciBlYXJsaWVyIHdvcmRzIG9uY2UgbmFtZWQsIGFuZCBzYXkgc28gaWYg" +
        "cmVjb3JkcyBhbHJlYWR5IGhvbGQgaXQuIiwibmFtZSI6ImNoYW5nZS1tZW1vcmllcy1hbmQtcmVjb3JkcyIsInBhcmFtZXRl" +
        "cnMiOnsiYWRkaXRpb25hbFByb3BlcnRpZXMiOmZhbHNlLCJwcm9wZXJ0aWVzIjp7ImFjdGlvbiI6eyJlbnVtIjpbInNhdmUi" +
        "LCJjaGFuZ2UiLCJmb3JnZXQiXSwidHlwZSI6InN0cmluZyJ9LCJmcm9tIjp7ImRlc2NyaXB0aW9uIjoic2F2ZSwgY2hhbmdl" +
        "OiBleGFjdCB3b3JkcyBmcm9tIGEgbWVzc2FnZSBvZiB0aGUgdXNlciwgbm93IG9yIGVhcmxpZXIuIEVsc2UgXCJcIi4iLCJ0" +
        "eXBlIjoic3RyaW5nIn0sIml0ZW0iOnsiZGVzY3JpcHRpb24iOiJyZWNvcmQ6IGhlYWx0aCByZWNvcmRzLCBhcHBvaW50bWVu" +
        "dHMsIG1lYWxzLiByZWNvcmRpbmcsIGRvY3VtZW50LCBoZWFsdGggKEFwcGxlIEhlYWx0aCk6IGNhbm5vdCBiZSBjaGFuZ2Vk" +
        "OyB0aGUgYXBwIHNheXMgc28uIiwiZW51bSI6WyJtZW1vcnkiLCJyZWNvcmQiLCJyZWNvcmRpbmciLCJkb2N1bWVudCIsImhl" +
        "YWx0aCJdLCJ0eXBlIjoic3RyaW5nIn0sInRhcmdldCI6eyJkZXNjcmlwdGlvbiI6ImNoYW5nZSwgZm9yZ2V0OiBldmlkZW5j" +
        "ZUlkIG9mIHRoZSBpdGVtLCBvciB3b3JkcyBvbmx5IGl0IGhhcy4gRWxzZSBcIlwiLiIsInR5cGUiOiJzdHJpbmcifSwidGV4" +
        "dCI6eyJkZXNjcmlwdGlvbiI6InNhdmUsIGNoYW5nZTogc2hvcnQgc2VudGVuY2UgdGhhdCBzdGFuZHMgYWxvbmUsIGFkZHMg" +
        "bm90aGluZyBhbmQga2VlcHMgbmVnYXRpb24sIGRvdWJ0LCBkYXRlcyBhbmQgYW1vdW50cy4gYXBwb2ludG1lbnQsIG1lYWw6" +
        "IG9ubHkgdGhlIG5ldyBcIllZWVktTU0tREQgSEg6TU1cIiBhbmQgY2xpbmljLCBvciBhbGwgZGlzaGVzIHdpdGggY29tbWFz" +
        "LiBFbHNlIFwiXCIuIiwidHlwZSI6InN0cmluZyJ9fSwicmVxdWlyZWQiOlsiYWN0aW9uIiwiaXRlbSIsInRhcmdldCIsImZy" +
        "b20iLCJ0ZXh0Il0sInR5cGUiOiJvYmplY3QifX0seyJkZXNjcmlwdGlvbiI6IlVzZSB3aGVuIHRoZSB1c2VyIGFza3MgdG8g" +
        "cmVtZW1iZXIgb3Igc2F2ZSB0aGUgYXNzaXN0YW50J3MgcHJldmlvdXMgYW5zd2VyOyBib29rbWFya3MgdGhhdCBhbnN3ZXIs" +
        "IG5vdCBhbnl0aGluZyB0aGUgdXNlciBzYWlkLiIsIm5hbWUiOiJyZW1lbWJlci1jb252ZXJzYXRpb24tYW5zd2VyIiwicGFy" +
        "YW1ldGVycyI6eyJhZGRpdGlvbmFsUHJvcGVydGllcyI6ZmFsc2UsInByb3BlcnRpZXMiOnsidGFyZ2V0Ijp7ImVudW0iOlsi" +
        "cHJldmlvdXNfY29tcGxldGVkX2Fuc3dlciJdLCJ0eXBlIjoic3RyaW5nIn19LCJyZXF1aXJlZCI6WyJ0YXJnZXQiXSwidHlw" +
        "ZSI6Im9iamVjdCJ9fSx7ImRlc2NyaXB0aW9uIjoiQm9va21hcmsgdGhlIGRhaWx5IHJlcG9ydCBqdXN0IGdpdmVuIHdoZW4g" +
        "dGhlIHVzZXIgYXNrcyB0byBzYXZlIGl0LiIsIm5hbWUiOiJyZW1lbWJlci1kYWlseS1yZXBvcnQiLCJwYXJhbWV0ZXJzIjp7" +
        "ImFkZGl0aW9uYWxQcm9wZXJ0aWVzIjpmYWxzZSwicHJvcGVydGllcyI6eyJ0YXJnZXQiOnsiZW51bSI6WyJwcmVjZWRpbmdf" +
        "ZGFpbHlfcmVwb3J0Il0sInR5cGUiOiJzdHJpbmcifX0sInJlcXVpcmVkIjpbInRhcmdldCJdLCJ0eXBlIjoib2JqZWN0In19" +
        "LHsiZGVzY3JpcHRpb24iOiJCb29rbWFyayB0aGUgZGlzZWFzZSBwb3NzaWJpbGl0aWVzIHJlcG9ydCBqdXN0IGdpdmVuIHdo" +
        "ZW4gdGhlIHVzZXIgYXNrcyB0byBzYXZlIGl0LiIsIm5hbWUiOiJyZW1lbWJlci1wb3NzaWJpbGl0aWVzLXJlcG9ydCIsInBh" +
        "cmFtZXRlcnMiOnsiYWRkaXRpb25hbFByb3BlcnRpZXMiOmZhbHNlLCJwcm9wZXJ0aWVzIjp7InRhcmdldCI6eyJlbnVtIjpb" +
        "InByZWNlZGluZ19wb3NzaWJpbGl0aWVzX3JlcG9ydCJdLCJ0eXBlIjoic3RyaW5nIn19LCJyZXF1aXJlZCI6WyJ0YXJnZXQi" +
        "XSwidHlwZSI6Im9iamVjdCJ9fSx7ImRlc2NyaXB0aW9uIjoiQm9va21hcmsgdGhlIGhlYWx0aCBzdW1tYXJ5IGp1c3QgZ2l2" +
        "ZW4gd2hlbiB0aGUgdXNlciBhc2tzIHRvIHNhdmUgaXQuIiwibmFtZSI6InJlbWVtYmVyLWhlYWx0aC1zdW1tYXJ5IiwicGFy" +
        "YW1ldGVycyI6eyJhZGRpdGlvbmFsUHJvcGVydGllcyI6ZmFsc2UsInByb3BlcnRpZXMiOnsidGFyZ2V0Ijp7ImVudW0iOlsi" +
        "cHJlY2VkaW5nX2hlYWx0aF9zdW1tYXJ5Il0sInR5cGUiOiJzdHJpbmcifX0sInJlcXVpcmVkIjpbInRhcmdldCJdLCJ0eXBl" +
        "Ijoib2JqZWN0In19LHsiZGVzY3JpcHRpb24iOiJCb29rbWFyayB0aGUgdmlzaXQgcXVlc3Rpb25zIGp1c3QgZ2l2ZW4gd2hl" +
        "biB0aGUgdXNlciBhc2tzIHRvIHNhdmUgdGhlbS4iLCJuYW1lIjoicmVtZW1iZXItdmlzaXQtcXVlc3Rpb25zIiwicGFyYW1l" +
        "dGVycyI6eyJhZGRpdGlvbmFsUHJvcGVydGllcyI6ZmFsc2UsInByb3BlcnRpZXMiOnsidGFyZ2V0Ijp7ImVudW0iOlsicHJl" +
        "Y2VkaW5nX3Zpc2l0X3F1ZXN0aW9ucyJdLCJ0eXBlIjoic3RyaW5nIn19LCJyZXF1aXJlZCI6WyJ0YXJnZXQiXSwidHlwZSI6" +
        "Im9iamVjdCJ9fV0="
    // END GENERATED LIVE SAVE CATALOG
}

/// The native Live tool table, in the generated catalog order.
extension LiveNativeToolRegistry {
    enum Name: String {
        case canonicalHealthContext = "local-health-context"
        case personalRecords = "local-personal-records"
        case reviewedMemory = "local-reviewed-memory"
        case medicalDocuments = "local-medical-documents"
        case generatedArtifacts = "local-generated-artifacts"
        case conversationArtifacts = "local-conversation-artifacts"
        case researchArtifacts = "local-research-artifacts"
        case artifactPersonalSource = "artifact-personal-source"
        case artifactReviewedMemorySource = "artifact-reviewed-memory-source"
        case savedRecordingTranscript = "local-saved-recording-transcript"
        case changeMemoriesAndRecords = "change-memories-and-records"
        case rememberConversationAnswer = "remember-conversation-answer"
        case rememberDailyReport = "remember-daily-report"
        case rememberPossibilitiesReport = "remember-possibilities-report"
        case rememberHealthSummary = "remember-health-summary"
        case rememberVisitQuestions = "remember-visit-questions"
        case publicWebSearch = "public-web-search"
        case medicalSearch = "europe-pmc-publication-search"

        var instruction: String {
            switch self {
            case .canonicalHealthContext:
                "Request only the enabled local health context. Use only independently approved results."
            case .savedRecordingTranscript:
                "Read only the one saved recording the user names. When several match, ask which one and wait for the answer."
            case .publicWebSearch, .medicalSearch:
                "Select only app-owned public topics. Never pass personal records, transcripts or identifiers to search."
            case .changeMemoriesAndRecords:
                "Without being asked, keep what the user says about themselves that will matter later: conditions, " +
                    "allergies, medicines, family history, operations, preferences, habits and plans. Never keep " +
                    "questions, guesses, passwords, identification numbers or anything you said yourself. When the " +
                    "user says that something changed, change that item; when it is no longer true or they ask to " +
                    "forget it, use forget. In from, copy the user's own words from this call. The app compares " +
                    "them with its own transcript, writes at once and shows the result, so never ask for permission " +
                    "or read the result aloud unless the user asked for it. Say it was done only when status is " +
                    "saved. For not_saved, ask which item they mean when several fit; for nothing_to_save, go on; " +
                    "for unknown, say it could not be confirmed and never call the tool again for it."
            case .rememberConversationAnswer, .rememberDailyReport, .rememberPossibilitiesReport,
                 .rememberHealthSummary, .rememberVisitQuestions:
                "A tool that remembers an answer, report, summary or question list keeps the last answer or result already stored in the open conversation, " +
                    "not something said on this call. The app writes it at once. Say it was saved " +
                    "only when status is saved. For nothing_to_save, say there is nothing to save; for not_saved, " +
                    "say it was not saved; for unknown, say it could not be confirmed and do not call the tool again."
            default:
                "Request only the enabled local records, memory and saved results relevant to the question. " +
                    "These lookup tools only read; never claim that a record was saved, changed or deleted."
            }
        }
    }
}

/// The only thing the model learns about a call that was interrupted: what happened. No record,
/// read result or text of a save ever fits in here.
enum LiveInterruptedOutcome: String {
    case notRun = "not_run", saved, unknown

    /// JavaScript reports one of its closed save outcomes; any other word proves nothing.
    init(saveStatus: String) {
        switch saveStatus {
        case "saved": self = .saved
        case "not_saved", "nothing_to_save": self = .notRun
        default: self = .unknown
        }
    }

    var answer: String {
        #"{"reason":"interrupted","status":"\#(rawValue)"}"#
    }
}

/// Cancelling a save does not undo it. Only JavaScript holds the storage receipt, so native waits
/// for its report before it tells the model whether the save was stored.
final class LiveInterruptedSaves {
    typealias Request = LiveResponsesAdmission.Request

    var observe: ((Request, LiveInterruptedOutcome) -> Void)?
    private var cancelled: [String: Request] = [:]
    /// JavaScript can stop first, for example when mute reaches it before native.
    private var early: (challenge: String, outcome: LiveInterruptedOutcome)?

    func cancel(_ request: Request, challenge: String) {
        guard LiveCommonToolCatalog.isSave(request.name) else { return }
        cancelled[challenge] = request
        guard let early, early.challenge == challenge else { return }
        // The bridge records the open answer right after this cancellation returns.
        DispatchQueue.main.async { [weak self] in self?.settle(challenge, early.outcome) }
    }

    /// The first report counts. One for a call that was neither cancelled nor pending is ignored.
    func report(_ status: String, challenge: String, pending: String?) {
        let outcome = LiveInterruptedOutcome(saveStatus: status)
        if challenge == pending {
            early = early?.challenge == challenge ? early : (challenge, outcome)
        } else {
            settle(challenge, outcome)
        }
    }

    private func settle(_ challenge: String, _ outcome: LiveInterruptedOutcome) {
        cancelled.removeValue(forKey: challenge).map { observe?($0, outcome) }
    }
}

extension LiveCanonicalContextV3Transport {
    /// What became of a save that sent no result. It grants nothing and only shapes a later answer.
    func reportSave(challenge: String, status: String) {
        interruptedSaves.report(status, challenge: challenge, pending: pending?.ticket.challenge)
    }
}
