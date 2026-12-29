import Foundation

/// The saves of the user's own words, then of a stored Conversation original.
/// The model proposes words or names an opaque target; the app finds them in its
/// own record, confirms them on screen and writes them.
extension LiveCommonToolCatalog {
    static var saves: [[String: Any]] {
        verified(saveBytes, digest: saveDigest, count: 9)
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
    private static let saveDigest = "dcfd75ab1631aa8d4e204daabc03d80ca12b218f75e91721f6e01f166e366ee4"
    private static let saveBytes =
        "W3siZGVzY3JpcHRpb24iOiJPcHRpb25hbGx5IG5vbWluYXRlIGEgcmVwbHkgcHJlZmVyZW5jZSBvciBkYWlseSByb3V0aW5l" +
        "IHRoZSB1c2VyIG1lbnRpb25zIGluIHBhc3NpbmcsIGNvcGllZCB3b3JkIGZvciB3b3JkOyBuZXZlciB3aGVuIHRoZXkgYXNr" +
        "IHRvIHJlbWVtYmVyIG9yIHNhdmUgc29tZXRoaW5nLiIsIm5hbWUiOiJzYXZlLW9yZGluYXJ5LWNvbnZlcnNhdGlvbi1tZW1v" +
        "cnkiLCJwYXJhbWV0ZXJzIjp7ImFkZGl0aW9uYWxQcm9wZXJ0aWVzIjpmYWxzZSwicHJvcGVydGllcyI6eyJzdGF0ZW1lbnQi" +
        "OnsidHlwZSI6InN0cmluZyJ9fSwicmVxdWlyZWQiOlsic3RhdGVtZW50Il0sInR5cGUiOiJvYmplY3QifX0seyJkZXNjcmlw" +
        "dGlvbiI6IlNhdmUgcGFzdCBoZWFsdGggaGlzdG9yeSB3aGVuIHRoZSB1c2VyIGFza3MgdG8gcmVtZW1iZXIgaXQsIGNvcHlp" +
        "bmcgb25lIGNvbXBsZXRlIG1lc3NhZ2Ugb2YgdGhlaXJzIHdvcmQgZm9yIHdvcmQuIiwibmFtZSI6InNhdmUtcGFzdC1oZWFs" +
        "dGgtaGlzdG9yeSIsInBhcmFtZXRlcnMiOnsiYWRkaXRpb25hbFByb3BlcnRpZXMiOmZhbHNlLCJwcm9wZXJ0aWVzIjp7InVz" +
        "ZXJNZXNzYWdlIjp7InR5cGUiOiJzdHJpbmcifX0sInJlcXVpcmVkIjpbInVzZXJNZXNzYWdlIl0sInR5cGUiOiJvYmplY3Qi" +
        "fX0seyJkZXNjcmlwdGlvbiI6IlVzZSB3aGVuIHRoZSB1c2VyIGV4cGxpY2l0bHkgYXNrcyB0byByZW1lbWJlciBzb21ldGhp" +
        "bmcgdGhleSBzYWlkIGluIGFuIGVhcmxpZXIgbWVzc2FnZTsgY29weSB0aGF0IGNvbXBsZXRlIG1lc3NhZ2Ugd29yZCBmb3Ig" +
        "d29yZC4iLCJuYW1lIjoicmVtZW1iZXItcHJpb3ItdXNlci1zdGF0ZW1lbnQiLCJwYXJhbWV0ZXJzIjp7ImFkZGl0aW9uYWxQ" +
        "cm9wZXJ0aWVzIjpmYWxzZSwicHJvcGVydGllcyI6eyJ1c2VyTWVzc2FnZSI6eyJ0eXBlIjoic3RyaW5nIn19LCJyZXF1aXJl" +
        "ZCI6WyJ1c2VyTWVzc2FnZSJdLCJ0eXBlIjoib2JqZWN0In19LHsiZGVzY3JpcHRpb24iOiJVc2Ugd2hlbiB0aGUgdXNlciBl" +
        "eHBsaWNpdGx5IGFza3MgdG8gcmVtZW1iZXIgYSBmYWN0LCBwbGFuLCBnb2FsIG9yIHByZWZlcmVuY2Ugc3RhdGVkIGluIHRo" +
        "aXMgc2FtZSBtZXNzYWdlOyBjb3B5IHRoYXQgb25lIGNvbXBsZXRlIHNlbnRlbmNlIHdvcmQgZm9yIHdvcmQuIiwibmFtZSI6" +
        "InJlbWVtYmVyLWN1cnJlbnQtdXNlci1zdGF0ZW1lbnQiLCJwYXJhbWV0ZXJzIjp7ImFkZGl0aW9uYWxQcm9wZXJ0aWVzIjpm" +
        "YWxzZSwicHJvcGVydGllcyI6eyJzdGF0ZW1lbnQiOnsidHlwZSI6InN0cmluZyJ9fSwicmVxdWlyZWQiOlsic3RhdGVtZW50" +
        "Il0sInR5cGUiOiJvYmplY3QifX0seyJkZXNjcmlwdGlvbiI6IlVzZSB3aGVuIHRoZSB1c2VyIGFza3MgdG8gcmVtZW1iZXIg" +
        "b3Igc2F2ZSB0aGUgYXNzaXN0YW50J3MgcHJldmlvdXMgYW5zd2VyOyBib29rbWFya3MgdGhhdCBhbnN3ZXIsIG5vdCBhbnl0" +
        "aGluZyB0aGUgdXNlciBzYWlkLiIsIm5hbWUiOiJyZW1lbWJlci1jb252ZXJzYXRpb24tYW5zd2VyIiwicGFyYW1ldGVycyI6" +
        "eyJhZGRpdGlvbmFsUHJvcGVydGllcyI6ZmFsc2UsInByb3BlcnRpZXMiOnsidGFyZ2V0Ijp7ImVudW0iOlsicHJldmlvdXNf" +
        "Y29tcGxldGVkX2Fuc3dlciJdLCJ0eXBlIjoic3RyaW5nIn19LCJyZXF1aXJlZCI6WyJ0YXJnZXQiXSwidHlwZSI6Im9iamVj" +
        "dCJ9fSx7ImRlc2NyaXB0aW9uIjoiQm9va21hcmsgdGhlIGRhaWx5IHJlcG9ydCBqdXN0IGdpdmVuIHdoZW4gdGhlIHVzZXIg" +
        "YXNrcyB0byBzYXZlIGl0LiIsIm5hbWUiOiJyZW1lbWJlci1kYWlseS1yZXBvcnQiLCJwYXJhbWV0ZXJzIjp7ImFkZGl0aW9u" +
        "YWxQcm9wZXJ0aWVzIjpmYWxzZSwicHJvcGVydGllcyI6eyJ0YXJnZXQiOnsiZW51bSI6WyJwcmVjZWRpbmdfZGFpbHlfcmVw" +
        "b3J0Il0sInR5cGUiOiJzdHJpbmcifX0sInJlcXVpcmVkIjpbInRhcmdldCJdLCJ0eXBlIjoib2JqZWN0In19LHsiZGVzY3Jp" +
        "cHRpb24iOiJCb29rbWFyayB0aGUgZGlzZWFzZSBwb3NzaWJpbGl0aWVzIHJlcG9ydCBqdXN0IGdpdmVuIHdoZW4gdGhlIHVz" +
        "ZXIgYXNrcyB0byBzYXZlIGl0LiIsIm5hbWUiOiJyZW1lbWJlci1wb3NzaWJpbGl0aWVzLXJlcG9ydCIsInBhcmFtZXRlcnMi" +
        "OnsiYWRkaXRpb25hbFByb3BlcnRpZXMiOmZhbHNlLCJwcm9wZXJ0aWVzIjp7InRhcmdldCI6eyJlbnVtIjpbInByZWNlZGlu" +
        "Z19wb3NzaWJpbGl0aWVzX3JlcG9ydCJdLCJ0eXBlIjoic3RyaW5nIn19LCJyZXF1aXJlZCI6WyJ0YXJnZXQiXSwidHlwZSI6" +
        "Im9iamVjdCJ9fSx7ImRlc2NyaXB0aW9uIjoiQm9va21hcmsgdGhlIGhlYWx0aCBzdW1tYXJ5IGp1c3QgZ2l2ZW4gd2hlbiB0" +
        "aGUgdXNlciBhc2tzIHRvIHNhdmUgaXQuIiwibmFtZSI6InJlbWVtYmVyLWhlYWx0aC1zdW1tYXJ5IiwicGFyYW1ldGVycyI6" +
        "eyJhZGRpdGlvbmFsUHJvcGVydGllcyI6ZmFsc2UsInByb3BlcnRpZXMiOnsidGFyZ2V0Ijp7ImVudW0iOlsicHJlY2VkaW5n" +
        "X2hlYWx0aF9zdW1tYXJ5Il0sInR5cGUiOiJzdHJpbmcifX0sInJlcXVpcmVkIjpbInRhcmdldCJdLCJ0eXBlIjoib2JqZWN0" +
        "In19LHsiZGVzY3JpcHRpb24iOiJCb29rbWFyayB0aGUgdmlzaXQgcXVlc3Rpb25zIGp1c3QgZ2l2ZW4gd2hlbiB0aGUgdXNl" +
        "ciBhc2tzIHRvIHNhdmUgdGhlbS4iLCJuYW1lIjoicmVtZW1iZXItdmlzaXQtcXVlc3Rpb25zIiwicGFyYW1ldGVycyI6eyJh" +
        "ZGRpdGlvbmFsUHJvcGVydGllcyI6ZmFsc2UsInByb3BlcnRpZXMiOnsidGFyZ2V0Ijp7ImVudW0iOlsicHJlY2VkaW5nX3Zp" +
        "c2l0X3F1ZXN0aW9ucyJdLCJ0eXBlIjoic3RyaW5nIn19LCJyZXF1aXJlZCI6WyJ0YXJnZXQiXSwidHlwZSI6Im9iamVjdCJ9" +
        "fV0="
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
        case saveOrdinaryConversationMemory = "save-ordinary-conversation-memory"
        case savePastHealthHistory = "save-past-health-history"
        case rememberPriorUserStatement = "remember-prior-user-statement"
        case rememberCurrentUserStatement = "remember-current-user-statement"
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
            case .saveOrdinaryConversationMemory, .savePastHealthHistory,
                 .rememberPriorUserStatement, .rememberCurrentUserStatement:
                "Save what will matter in later conversations: a concern the user is following, a plan, a preference, " +
                    "or something they ask to come back to. The app's settings and confirmations decide whether it is " +
                    "saved. To keep something the user said on this call, pass their own complete sentence, word for " +
                    "word and in their language, without the request to remember it. Never summarize, translate or add to it. " +
                    "The app compares it with its own transcript and asks the user to confirm on screen. Say it was " +
                    "saved only when status is saved; for any other status, say it was not saved or could not be " +
                    "confirmed, and never call the tool again for unknown."
            case .rememberConversationAnswer, .rememberDailyReport, .rememberPossibilitiesReport,
                 .rememberHealthSummary, .rememberVisitQuestions:
                "A tool that remembers an answer, report, summary or question list keeps the last answer or result already stored in the open conversation, " +
                    "not something said on this call. The app asks the user to confirm on screen. Say it was saved " +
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
