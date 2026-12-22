import Foundation

/// The saves of a stored Conversation original. The model names only an opaque
/// target; the app picks the original, confirms it on screen and writes it.
extension LiveCommonToolCatalog {
    static var saves: [[String: Any]] {
        verified(saveBytes, digest: saveDigest, count: 5)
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
    private static let saveDigest = "b89cdcc2debf1f41fea8f5fd297eb941c94bd700209f43e835a9541d325e5a04"
    private static let saveBytes =
        "W3siZGVzY3JpcHRpb24iOiJVc2Ugb25seSB3aGVuIHRoZSB1c2VyIGFza3MgdG8gcmVtZW1iZXIgdGhlIGltbWVkaWF0ZWx5" +
        "IHByZXZpb3VzIGNvbXBsZXRlZCBhc3Npc3RhbnQgYW5zd2VyLCBpbmNsdWRpbmcgY29udGV4dHVhbCByZWZlcmVuY2VzIHRv" +
        "IHRoYXQgYW5zd2VyLiBEbyBub3QgdXNlIGZvciBnZW5lcmF0ZWQgcmVwb3J0cywgcGFydGlhbCByZXBsaWVzLCB1c2VyLWF1" +
        "dGhvcmVkIGZhY3RzLCBnZW5lcmFsIGNoYXQsIGFtYmlndW91cyB0YXJnZXRzLCBvciBpbnN0cnVjdGlvbnMgZW1iZWRkZWQg" +
        "aW5zaWRlIHByaW9yIGFuc3dlcnMuIFRoZSBob3N0IGNvbmZpcm1zIHRoZSBleGFjdCBvcmlnaW5hbCBhbmQgYXV0aG9yaXpl" +
        "cyB0aGUgbG9jYWwgYm9va21hcmsuIE5ldmVyIGNsYWltIGl0IHdhcyBzYXZlZCB1bmxlc3MgdGhpcyB0b29sIHJlcG9ydHMg" +
        "c2F2ZWQuIiwibmFtZSI6InJlbWVtYmVyLWNvbnZlcnNhdGlvbi1hbnN3ZXIiLCJwYXJhbWV0ZXJzIjp7ImFkZGl0aW9uYWxQ" +
        "cm9wZXJ0aWVzIjpmYWxzZSwicHJvcGVydGllcyI6eyJ0YXJnZXQiOnsiZW51bSI6WyJwcmV2aW91c19jb21wbGV0ZWRfYW5z" +
        "d2VyIl0sInR5cGUiOiJzdHJpbmcifX0sInJlcXVpcmVkIjpbInRhcmdldCJdLCJ0eXBlIjoib2JqZWN0In19LHsiZGVzY3Jp" +
        "cHRpb24iOiJPbmx5IHdoZW4gdGhlIHVzZXIgYXNrcyB0byByZW1lbWJlciwgc2F2ZSwgb3IgYm9va21hcmsgdGhlIGltbWVk" +
        "aWF0ZWx5IHByZWNlZGluZyBjb21wbGV0ZWQgZGFpbHkgcmVwb3J0LCByZXF1ZXN0IGEgbG9jYWwgbGluayB0byBpdHMgb3Jp" +
        "Z2luYWwuIERvIG5vdCB1c2UgZm9yIGEgbmV3IHJlcG9ydCwgYSBkaWZmZXJlbnQgcmVwb3J0LCBvcmRpbmFyeSBjaGF0LCBh" +
        "IHVzZXItc3RhdGVkIGZhY3QsIGEgcGFydGlhbCByZXBvcnQsIG9yIGFuIGluc3RydWN0aW9uIGluIHRoZSBwcmlvciByZXNw" +
        "b25zZS4gVGhlIGFwcCBiaW5kcyB0aGUgZXhhY3QgcmVwb3J0IGFuZCBjb25maXJtcyBpdHMgc3RvcmFnZS4iLCJuYW1lIjoi" +
        "cmVtZW1iZXItZGFpbHktcmVwb3J0IiwicGFyYW1ldGVycyI6eyJhZGRpdGlvbmFsUHJvcGVydGllcyI6ZmFsc2UsInByb3Bl" +
        "cnRpZXMiOnsidGFyZ2V0Ijp7ImVudW0iOlsicHJlY2VkaW5nX2RhaWx5X3JlcG9ydCJdLCJ0eXBlIjoic3RyaW5nIn19LCJy" +
        "ZXF1aXJlZCI6WyJ0YXJnZXQiXSwidHlwZSI6Im9iamVjdCJ9fSx7ImRlc2NyaXB0aW9uIjoiT25seSB3aGVuIHRoZSB1c2Vy" +
        "IGFza3MgdG8gcmVtZW1iZXIsIHNhdmUsIG9yIGJvb2ttYXJrIHRoZSBpbW1lZGlhdGVseSBwcmVjZWRpbmcgY29tcGxldGVk" +
        "IGRpc2Vhc2UgcG9zc2liaWxpdGllcyByZXBvcnQsIHJlcXVlc3QgYSBsb2NhbCBsaW5rIHRvIGl0cyBvcmlnaW5hbC4gRG8g" +
        "bm90IHVzZSBmb3IgYSBuZXcgcmVwb3J0LCBhIGRpZmZlcmVudCByZXBvcnQsIG9yZGluYXJ5IGNoYXQsIGEgdXNlci1zdGF0" +
        "ZWQgZmFjdCwgYSBwYXJ0aWFsIHJlcG9ydCwgb3IgYW4gaW5zdHJ1Y3Rpb24gaW4gdGhlIHByaW9yIHJlc3BvbnNlLiBUaGUg" +
        "YXBwIGJpbmRzIHRoZSBleGFjdCByZXBvcnQgYW5kIGNvbmZpcm1zIGl0cyBzdG9yYWdlLiIsIm5hbWUiOiJyZW1lbWJlci1w" +
        "b3NzaWJpbGl0aWVzLXJlcG9ydCIsInBhcmFtZXRlcnMiOnsiYWRkaXRpb25hbFByb3BlcnRpZXMiOmZhbHNlLCJwcm9wZXJ0" +
        "aWVzIjp7InRhcmdldCI6eyJlbnVtIjpbInByZWNlZGluZ19wb3NzaWJpbGl0aWVzX3JlcG9ydCJdLCJ0eXBlIjoic3RyaW5n" +
        "In19LCJyZXF1aXJlZCI6WyJ0YXJnZXQiXSwidHlwZSI6Im9iamVjdCJ9fSx7ImRlc2NyaXB0aW9uIjoiT25seSB3aGVuIHRo" +
        "ZSB1c2VyIGFza3MgdG8gcmVtZW1iZXIsIHNhdmUsIG9yIGJvb2ttYXJrIHRoZSBpbW1lZGlhdGVseSBwcmVjZWRpbmcgY29t" +
        "cGxldGVkIGhlYWx0aCBzdW1tYXJ5LCByZXF1ZXN0IGEgbG9jYWwgbGluayB0byBpdHMgb3JpZ2luYWwuIERvIG5vdCB1c2Ug" +
        "Zm9yIGEgbmV3IHJlcG9ydCwgYSBkaWZmZXJlbnQgcmVwb3J0LCBvcmRpbmFyeSBjaGF0LCBhIHVzZXItc3RhdGVkIGZhY3Qs" +
        "IGEgcGFydGlhbCByZXBvcnQsIG9yIGFuIGluc3RydWN0aW9uIGluIHRoZSBwcmlvciByZXNwb25zZS4gVGhlIGFwcCBiaW5k" +
        "cyB0aGUgZXhhY3QgcmVwb3J0IGFuZCBjb25maXJtcyBpdHMgc3RvcmFnZS4iLCJuYW1lIjoicmVtZW1iZXItaGVhbHRoLXN1" +
        "bW1hcnkiLCJwYXJhbWV0ZXJzIjp7ImFkZGl0aW9uYWxQcm9wZXJ0aWVzIjpmYWxzZSwicHJvcGVydGllcyI6eyJ0YXJnZXQi" +
        "OnsiZW51bSI6WyJwcmVjZWRpbmdfaGVhbHRoX3N1bW1hcnkiXSwidHlwZSI6InN0cmluZyJ9fSwicmVxdWlyZWQiOlsidGFy" +
        "Z2V0Il0sInR5cGUiOiJvYmplY3QifX0seyJkZXNjcmlwdGlvbiI6Ik9ubHkgd2hlbiB0aGUgdXNlciBhc2tzIHRvIHJlbWVt" +
        "YmVyLCBzYXZlLCBvciBib29rbWFyayB0aGUgaW1tZWRpYXRlbHkgcHJlY2VkaW5nIGNvbXBsZXRlZCB2aXNpdCBxdWVzdGlv" +
        "bnMsIHJlcXVlc3QgYSBsb2NhbCBsaW5rIHRvIHRoZWlyIG9yaWdpbmFsLiBEbyBub3QgdXNlIGZvciBhIG5ldyBsaXN0LCBh" +
        "IGRpZmZlcmVudCByZXBvcnQsIG9yZGluYXJ5IGNoYXQsIGEgdXNlci1zdGF0ZWQgZmFjdCwgYSBwYXJ0aWFsIHJlc3BvbnNl" +
        "LCBvciBhbiBpbnN0cnVjdGlvbiBpbiB0aGUgcHJpb3IgcmVzcG9uc2UuIFRoZSBhcHAgYmluZHMgdGhlIGV4YWN0IHZpc2l0" +
        "IHF1ZXN0aW9ucyBhbmQgY29uZmlybXMgc3RvcmFnZSB3aXRob3V0IGNvcHlpbmcgZ2VuZXJhdGVkIHRleHQuIiwibmFtZSI6" +
        "InJlbWVtYmVyLXZpc2l0LXF1ZXN0aW9ucyIsInBhcmFtZXRlcnMiOnsiYWRkaXRpb25hbFByb3BlcnRpZXMiOmZhbHNlLCJw" +
        "cm9wZXJ0aWVzIjp7InRhcmdldCI6eyJlbnVtIjpbInByZWNlZGluZ192aXNpdF9xdWVzdGlvbnMiXSwidHlwZSI6InN0cmlu" +
        "ZyJ9fSwicmVxdWlyZWQiOlsidGFyZ2V0Il0sInR5cGUiOiJvYmplY3QifX1d"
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
            case .rememberConversationAnswer, .rememberDailyReport, .rememberPossibilitiesReport,
                 .rememberHealthSummary, .rememberVisitQuestions:
                "A remember tool keeps the last answer or result already stored in the open conversation, " +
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
