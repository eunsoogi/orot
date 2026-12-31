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
    private static let saveDigest = "2bc4e16251ba7b7cc93dd82be04e744b5cd5ae24e95501f1f336e382912d4817"
    private static let saveBytes =
        "W3siZGVzY3JpcHRpb24iOiJLZWVwLCBjaGFuZ2Ugb3IgcmVtb3ZlIHdoYXQgdGhlIGFwcCBzdG9yZXMgYWJvdXQgdGhlIHVz" +
        "ZXIsIGZyb20gdGhlaXIgd29yZHMsIG9uZSBmYWN0IHBlciBjYWxsOyBpZiByZWNvcmRzIGhvbGQgaXQsIHNheSBzbzsgaWYg" +
        "c2V2ZXJhbCBpdGVtcyBmaXQsIGFzayB3aGljaC4iLCJuYW1lIjoiY2hhbmdlLW1lbW9yaWVzLWFuZC1yZWNvcmRzIiwicGFy" +
        "YW1ldGVycyI6eyJhZGRpdGlvbmFsUHJvcGVydGllcyI6ZmFsc2UsInByb3BlcnRpZXMiOnsiYWN0aW9uIjp7ImVudW0iOlsi" +
        "c2F2ZSIsImNoYW5nZSIsImZvcmdldCJdLCJ0eXBlIjoic3RyaW5nIn0sImZyb20iOnsiZGVzY3JpcHRpb24iOiJzYXZlLCBj" +
        "aGFuZ2U6IGV4YWN0IHdvcmRzIGZyb20gYSBtZXNzYWdlIG9mIHRoZSB1c2VyLCBub3cgb3IgZWFybGllci4gRWxzZSBcIlwi" +
        "LiIsInR5cGUiOiJzdHJpbmcifSwiaXRlbSI6eyJkZXNjcmlwdGlvbiI6InJlY29yZDogaGVhbHRoIHJlY29yZHMsIGFwcG9p" +
        "bnRtZW50cywgbWVhbHMuIHJlY29yZGluZywgZG9jdW1lbnQsIGhlYWx0aCAoQXBwbGUgSGVhbHRoKTogY2Fubm90IGJlIGNo" +
        "YW5nZWQ7IHRoZSBhcHAgc2F5cyBzby4iLCJlbnVtIjpbIm1lbW9yeSIsInJlY29yZCIsInJlY29yZGluZyIsImRvY3VtZW50" +
        "IiwiaGVhbHRoIl0sInR5cGUiOiJzdHJpbmcifSwidGFyZ2V0Ijp7ImRlc2NyaXB0aW9uIjoiY2hhbmdlLCBmb3JnZXQ6IGV2" +
        "aWRlbmNlSWQgb2YgdGhlIGl0ZW0sIG9yIHdvcmRzIG9ubHkgaXQgaGFzLiBFbHNlIFwiXCIuIiwidHlwZSI6InN0cmluZyJ9" +
        "LCJ0ZXh0Ijp7ImRlc2NyaXB0aW9uIjoic2F2ZSwgY2hhbmdlOiBzaG9ydCBzZW50ZW5jZSB0aGF0IHN0YW5kcyBhbG9uZSwg" +
        "YWRkcyBub3RoaW5nIGFuZCBrZWVwcyBuZWdhdGlvbiwgZG91YnQsIGRhdGVzIGFuZCBhbW91bnRzLiBhcHBvaW50bWVudCwg" +
        "bWVhbDogb25seSB0aGUgbmV3IFwiWVlZWS1NTS1ERCBISDpNTVwiIGFuZCBjbGluaWMsIG9yIGFsbCBkaXNoZXMgd2l0aCBj" +
        "b21tYXMuIEVsc2UgXCJcIi4iLCJ0eXBlIjoic3RyaW5nIn19LCJyZXF1aXJlZCI6WyJhY3Rpb24iLCJpdGVtIiwidGFyZ2V0" +
        "IiwiZnJvbSIsInRleHQiXSwidHlwZSI6Im9iamVjdCJ9fSx7ImRlc2NyaXB0aW9uIjoiVXNlIHdoZW4gdGhlIHVzZXIgYXNr" +
        "cyB0byByZW1lbWJlciBvciBzYXZlIHRoZSBhc3Npc3RhbnQncyBwcmV2aW91cyBhbnN3ZXI7IGJvb2ttYXJrcyB0aGF0IGFu" +
        "c3dlciwgbm90IGFueXRoaW5nIHRoZSB1c2VyIHNhaWQuIiwibmFtZSI6InJlbWVtYmVyLWNvbnZlcnNhdGlvbi1hbnN3ZXIi" +
        "LCJwYXJhbWV0ZXJzIjp7ImFkZGl0aW9uYWxQcm9wZXJ0aWVzIjpmYWxzZSwicHJvcGVydGllcyI6eyJ0YXJnZXQiOnsiZW51" +
        "bSI6WyJwcmV2aW91c19jb21wbGV0ZWRfYW5zd2VyIl0sInR5cGUiOiJzdHJpbmcifX0sInJlcXVpcmVkIjpbInRhcmdldCJd" +
        "LCJ0eXBlIjoib2JqZWN0In19LHsiZGVzY3JpcHRpb24iOiJCb29rbWFyayB0aGUgZGFpbHkgcmVwb3J0IGp1c3QgZ2l2ZW4g" +
        "d2hlbiB0aGUgdXNlciBhc2tzIHRvIHNhdmUgaXQuIiwibmFtZSI6InJlbWVtYmVyLWRhaWx5LXJlcG9ydCIsInBhcmFtZXRl" +
        "cnMiOnsiYWRkaXRpb25hbFByb3BlcnRpZXMiOmZhbHNlLCJwcm9wZXJ0aWVzIjp7InRhcmdldCI6eyJlbnVtIjpbInByZWNl" +
        "ZGluZ19kYWlseV9yZXBvcnQiXSwidHlwZSI6InN0cmluZyJ9fSwicmVxdWlyZWQiOlsidGFyZ2V0Il0sInR5cGUiOiJvYmpl" +
        "Y3QifX0seyJkZXNjcmlwdGlvbiI6IkJvb2ttYXJrIHRoZSBkaXNlYXNlIHBvc3NpYmlsaXRpZXMgcmVwb3J0IGp1c3QgZ2l2" +
        "ZW4gd2hlbiB0aGUgdXNlciBhc2tzIHRvIHNhdmUgaXQuIiwibmFtZSI6InJlbWVtYmVyLXBvc3NpYmlsaXRpZXMtcmVwb3J0" +
        "IiwicGFyYW1ldGVycyI6eyJhZGRpdGlvbmFsUHJvcGVydGllcyI6ZmFsc2UsInByb3BlcnRpZXMiOnsidGFyZ2V0Ijp7ImVu" +
        "dW0iOlsicHJlY2VkaW5nX3Bvc3NpYmlsaXRpZXNfcmVwb3J0Il0sInR5cGUiOiJzdHJpbmcifX0sInJlcXVpcmVkIjpbInRh" +
        "cmdldCJdLCJ0eXBlIjoib2JqZWN0In19LHsiZGVzY3JpcHRpb24iOiJCb29rbWFyayB0aGUgaGVhbHRoIHN1bW1hcnkganVz" +
        "dCBnaXZlbiB3aGVuIHRoZSB1c2VyIGFza3MgdG8gc2F2ZSBpdC4iLCJuYW1lIjoicmVtZW1iZXItaGVhbHRoLXN1bW1hcnki" +
        "LCJwYXJhbWV0ZXJzIjp7ImFkZGl0aW9uYWxQcm9wZXJ0aWVzIjpmYWxzZSwicHJvcGVydGllcyI6eyJ0YXJnZXQiOnsiZW51" +
        "bSI6WyJwcmVjZWRpbmdfaGVhbHRoX3N1bW1hcnkiXSwidHlwZSI6InN0cmluZyJ9fSwicmVxdWlyZWQiOlsidGFyZ2V0Il0s" +
        "InR5cGUiOiJvYmplY3QifX0seyJkZXNjcmlwdGlvbiI6IkJvb2ttYXJrIHRoZSB2aXNpdCBxdWVzdGlvbnMganVzdCBnaXZl" +
        "biB3aGVuIHRoZSB1c2VyIGFza3MgdG8gc2F2ZSB0aGVtLiIsIm5hbWUiOiJyZW1lbWJlci12aXNpdC1xdWVzdGlvbnMiLCJw" +
        "YXJhbWV0ZXJzIjp7ImFkZGl0aW9uYWxQcm9wZXJ0aWVzIjpmYWxzZSwicHJvcGVydGllcyI6eyJ0YXJnZXQiOnsiZW51bSI6" +
        "WyJwcmVjZWRpbmdfdmlzaXRfcXVlc3Rpb25zIl0sInR5cGUiOiJzdHJpbmcifX0sInJlcXVpcmVkIjpbInRhcmdldCJdLCJ0" +
        "eXBlIjoib2JqZWN0In19XQ=="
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
