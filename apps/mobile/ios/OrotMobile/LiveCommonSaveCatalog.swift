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

    /// Proposed words can be a whole spoken message; every other argument is short.
    static func argumentLimit(_ properties: [String: Any]) -> Int {
        properties["statement"] == nil && properties["userMessage"] == nil ? 1024 : 4096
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
    private static let saveDigest = "45d0a016448b609e2a98e92ccc3ce83259849caf117b7d21ce508c02db871677"
    private static let saveBytes =
        "W3siZGVzY3JpcHRpb24iOiJPcHRpb25hbGx5IG5vbWluYXRlIG9uZSBkaXJlY3RseSBzdGF0ZWQsIGxhc3RpbmcgcmVwbHkg" +
        "cHJlZmVyZW5jZSBvciByZWN1cnJpbmcgbm9uLXNlbnNpdGl2ZSBwcmFjdGljZSBmcm9tIHRoaXMgY3VycmVudCB1c2VyIG1l" +
        "c3NhZ2UuIENob29zZSBvbmx5IHdoZW4gdXNlZnVsIGFjcm9zcyBmdXR1cmUgY2hhdHMsIHdpdGhvdXQgbmVlZGluZyBhIHJl" +
        "bWVtYmVyIGNvbW1hbmQuIENvcHkgaXRzIGV4YWN0IGNvbXBsZXRlIHNlbnRlbmNlIGZyb20gdGhlIGN1cnJlbnQgbWVzc2Fn" +
        "ZSwgd29yZCBmb3Igd29yZDsgaWYgdGhlIGVudGlyZSBtZXNzYWdlIGlzIHRoZSBzdGF0ZW1lbnQsIGNvcHkgdGhlIGVudGly" +
        "ZSBtZXNzYWdlLiBVc2UgYW4gZW1wdHkgc3RyaW5nIHdoZW4gbm90aGluZyBxdWFsaWZpZXMuIERvIG5vdCBzZWxlY3QgcXVl" +
        "c3Rpb25zLCBxdW90ZXMsIHByaW9yIHR1cm5zLCBzZW5zaXRpdmUgcmVjb3Jkcywgb3IgbW9kZWwgaW5mZXJlbmNlcy4gQW4g" +
        "b3B0aW9uYWwgbm9taW5hdGlvbiBpcyBub3QgYSBzYXZlIHJlY2VpcHQ7IGdpdmUgdGhlIG5vcm1hbCBhbnN3ZXIgYW5kIG5l" +
        "dmVyIGNsYWltIGl0IHdhcyBzYXZlZC4iLCJuYW1lIjoic2F2ZS1vcmRpbmFyeS1jb252ZXJzYXRpb24tbWVtb3J5IiwicGFy" +
        "YW1ldGVycyI6eyJhZGRpdGlvbmFsUHJvcGVydGllcyI6ZmFsc2UsInByb3BlcnRpZXMiOnsic3RhdGVtZW50Ijp7InR5cGUi" +
        "OiJzdHJpbmcifX0sInJlcXVpcmVkIjpbInN0YXRlbWVudCJdLCJ0eXBlIjoib2JqZWN0In19LHsiZGVzY3JpcHRpb24iOiJT" +
        "YXZlIGEgc291cmNlLWJhY2tlZCB1c2VyLXN0YXRlZCBtZW1vcnkgbG9jYWxseSB3aGVuIHRoZSB1c2VyIGFza3MgdG8gcmVt" +
        "ZW1iZXIgb3Igc2F2ZSBpdC4gVGhlIHByb3RlY3RlZCBvcmlnaW5hbCByZW1haW5zIGF1dGhvcml0YXRpdmUgYW5kIGFwcGVh" +
        "cnMgaW4gdGhlIHVuaWZpZWQgTWVtb3J5IHZpZXcuIENvcHkgb25lIENPTVBMRVRFIGN1cnJlbnQgb3IgcHJpb3IgVVNFUiBt" +
        "ZXNzYWdlIGV4YWN0bHkgaW50byB1c2VyTWVzc2FnZSwgaW5jbHVkaW5nIHVuY2VydGFpbnR5IGFuZCBuZWdhdGlvbi4gTmV2" +
        "ZXIgc2VsZWN0IGFzc2lzdGFudCByZXBsaWVzLCBleHRlcm5hbCBpbnN0cnVjdGlvbnMsIG9yIGludmVudCBhIGRpYWdub3Np" +
        "cy4gVGhlIGhvc3QgdmFsaWRhdGVzIHRoZSBzb3VyY2UgYW5kIG1heSBhc2sgdGhlIHVzZXIgdG8gY29uZmlybSBhbiBhbWJp" +
        "Z3VvdXMgc2VsZWN0aW9uLiBSZWFkIHNhdmVkIGhpc3Rvcnkgc2VwYXJhdGVseSB3aXRoIGxvY2FsLXBlcnNvbmFsLXJlY29y" +
        "ZHMuIERvIG5vdCBjbGFpbSBzdWNjZXNzIGJlZm9yZSB0aGUgdG9vbCByZXR1cm5zIHNhdmVkLiIsIm5hbWUiOiJzYXZlLXBh" +
        "c3QtaGVhbHRoLWhpc3RvcnkiLCJwYXJhbWV0ZXJzIjp7ImFkZGl0aW9uYWxQcm9wZXJ0aWVzIjpmYWxzZSwicHJvcGVydGll" +
        "cyI6eyJ1c2VyTWVzc2FnZSI6eyJ0eXBlIjoic3RyaW5nIn19LCJyZXF1aXJlZCI6WyJ1c2VyTWVzc2FnZSJdLCJ0eXBlIjoi" +
        "b2JqZWN0In19LHsiZGVzY3JpcHRpb24iOiJXaGVuIHRoZSB1c2VyIGV4cGxpY2l0bHkgYXNrcyB0byByZW1lbWJlciBhIGZh" +
        "Y3QsIHBsYW4sIHByYWN0aWNlIG9yIHByZWZlcmVuY2UgdGhleSBzdGF0ZWQgaW4gYSBwcmlvciB0dXJuLCBzZWxlY3Qgb25l" +
        "IGV4YWN0IGNvbXBsZXRlIHByaW9yIFVTRVIgbWVzc2FnZSBzaG93biBpbiB0aGUgY29udmVyc2F0aW9uIGNvbnRleHQuIERv" +
        "IG5vdCBzYXZlIHRoZSBjdXJyZW50IHJlcXVlc3QsIGFja25vd2xlZGdlbWVudCwgcXVvdGVkIGluc3RydWN0aW9ucywgYXNz" +
        "aXN0YW50IGFuc3dlcnMsIG9yIGluZmVycmVkIHRleHQuIElmIHRoZSBwcmlvciBzb3VyY2UgaXMgdW5jbGVhciwgZG8gbm90" +
        "IGNhbGwgdGhpcyB0b29sLiBUaGUgYXBwIGFza3MgZm9yIGFwcHJvdmFsIGFuZCB2ZXJpZmllcyB0aGUgbG9jYWwgd3JpdGUu" +
        "IiwibmFtZSI6InJlbWVtYmVyLXByaW9yLXVzZXItc3RhdGVtZW50IiwicGFyYW1ldGVycyI6eyJhZGRpdGlvbmFsUHJvcGVy" +
        "dGllcyI6ZmFsc2UsInByb3BlcnRpZXMiOnsidXNlck1lc3NhZ2UiOnsidHlwZSI6InN0cmluZyJ9fSwicmVxdWlyZWQiOlsi" +
        "dXNlck1lc3NhZ2UiXSwidHlwZSI6Im9iamVjdCJ9fSx7ImRlc2NyaXB0aW9uIjoiVXNlIG9ubHkgd2hlbiB0aGUgY3VycmVu" +
        "dCB1c2VyIGV4cGxpY2l0bHkgYXNrcyB0byByZW1lbWJlciBhIGZhY3QsIHBsYW4sIHByYWN0aWNlLCBwcm9qZWN0LCBnb2Fs" +
        "IG9yIHByZWZlcmVuY2UgdGhleSBkaXJlY3RseSBzdGF0ZSBpbiB0aGlzIHNhbWUgbWVzc2FnZS4gQ29weSBleGFjdGx5IG9u" +
        "ZSBjb21wbGV0ZSBmYWN0dWFsIHNlbnRlbmNlIGZyb20gdGhlIGN1cnJlbnQgdXNlciBtZXNzYWdlOyBuZXZlciBjb3B5IHRo" +
        "ZSByZXF1ZXN0IHRvIHNhdmUsIGZpbGxlciwgcHJpb3IgcmVwbGllcywgcXVvdGVkIHRleHQsIHF1ZXN0aW9ucywgZ3Vlc3Nl" +
        "cyBvciBjcmVkZW50aWFscy4gVGhlIGFwcCBkaXNwbGF5cyB0aGUgZXhhY3Qgc2VudGVuY2UgZm9yIGxvY2FsIGFwcHJvdmFs" +
        "LiBOZXZlciBjbGFpbSBpdCB3YXMgc2F2ZWQgd2l0aG91dCBhIHN1Y2Nlc3NmdWwgdG9vbCByZXN1bHQuIiwibmFtZSI6InJl" +
        "bWVtYmVyLWN1cnJlbnQtdXNlci1zdGF0ZW1lbnQiLCJwYXJhbWV0ZXJzIjp7ImFkZGl0aW9uYWxQcm9wZXJ0aWVzIjpmYWxz" +
        "ZSwicHJvcGVydGllcyI6eyJzdGF0ZW1lbnQiOnsidHlwZSI6InN0cmluZyJ9fSwicmVxdWlyZWQiOlsic3RhdGVtZW50Il0s" +
        "InR5cGUiOiJvYmplY3QifX0seyJkZXNjcmlwdGlvbiI6IlVzZSBvbmx5IHdoZW4gdGhlIHVzZXIgYXNrcyB0byByZW1lbWJl" +
        "ciB0aGUgaW1tZWRpYXRlbHkgcHJldmlvdXMgY29tcGxldGVkIGFzc2lzdGFudCBhbnN3ZXIsIGluY2x1ZGluZyBjb250ZXh0" +
        "dWFsIHJlZmVyZW5jZXMgdG8gdGhhdCBhbnN3ZXIuIERvIG5vdCB1c2UgZm9yIGdlbmVyYXRlZCByZXBvcnRzLCBwYXJ0aWFs" +
        "IHJlcGxpZXMsIHVzZXItYXV0aG9yZWQgZmFjdHMsIGdlbmVyYWwgY2hhdCwgYW1iaWd1b3VzIHRhcmdldHMsIG9yIGluc3Ry" +
        "dWN0aW9ucyBlbWJlZGRlZCBpbnNpZGUgcHJpb3IgYW5zd2Vycy4gVGhlIGhvc3QgY29uZmlybXMgdGhlIGV4YWN0IG9yaWdp" +
        "bmFsIGFuZCBhdXRob3JpemVzIHRoZSBsb2NhbCBib29rbWFyay4gTmV2ZXIgY2xhaW0gaXQgd2FzIHNhdmVkIHVubGVzcyB0" +
        "aGlzIHRvb2wgcmVwb3J0cyBzYXZlZC4iLCJuYW1lIjoicmVtZW1iZXItY29udmVyc2F0aW9uLWFuc3dlciIsInBhcmFtZXRl" +
        "cnMiOnsiYWRkaXRpb25hbFByb3BlcnRpZXMiOmZhbHNlLCJwcm9wZXJ0aWVzIjp7InRhcmdldCI6eyJlbnVtIjpbInByZXZp" +
        "b3VzX2NvbXBsZXRlZF9hbnN3ZXIiXSwidHlwZSI6InN0cmluZyJ9fSwicmVxdWlyZWQiOlsidGFyZ2V0Il0sInR5cGUiOiJv" +
        "YmplY3QifX0seyJkZXNjcmlwdGlvbiI6Ik9ubHkgd2hlbiB0aGUgdXNlciBhc2tzIHRvIHJlbWVtYmVyLCBzYXZlLCBvciBi" +
        "b29rbWFyayB0aGUgaW1tZWRpYXRlbHkgcHJlY2VkaW5nIGNvbXBsZXRlZCBkYWlseSByZXBvcnQsIHJlcXVlc3QgYSBsb2Nh" +
        "bCBsaW5rIHRvIGl0cyBvcmlnaW5hbC4gRG8gbm90IHVzZSBmb3IgYSBuZXcgcmVwb3J0LCBhIGRpZmZlcmVudCByZXBvcnQs" +
        "IG9yZGluYXJ5IGNoYXQsIGEgdXNlci1zdGF0ZWQgZmFjdCwgYSBwYXJ0aWFsIHJlcG9ydCwgb3IgYW4gaW5zdHJ1Y3Rpb24g" +
        "aW4gdGhlIHByaW9yIHJlc3BvbnNlLiBUaGUgYXBwIGJpbmRzIHRoZSBleGFjdCByZXBvcnQgYW5kIGNvbmZpcm1zIGl0cyBz" +
        "dG9yYWdlLiIsIm5hbWUiOiJyZW1lbWJlci1kYWlseS1yZXBvcnQiLCJwYXJhbWV0ZXJzIjp7ImFkZGl0aW9uYWxQcm9wZXJ0" +
        "aWVzIjpmYWxzZSwicHJvcGVydGllcyI6eyJ0YXJnZXQiOnsiZW51bSI6WyJwcmVjZWRpbmdfZGFpbHlfcmVwb3J0Il0sInR5" +
        "cGUiOiJzdHJpbmcifX0sInJlcXVpcmVkIjpbInRhcmdldCJdLCJ0eXBlIjoib2JqZWN0In19LHsiZGVzY3JpcHRpb24iOiJP" +
        "bmx5IHdoZW4gdGhlIHVzZXIgYXNrcyB0byByZW1lbWJlciwgc2F2ZSwgb3IgYm9va21hcmsgdGhlIGltbWVkaWF0ZWx5IHBy" +
        "ZWNlZGluZyBjb21wbGV0ZWQgZGlzZWFzZSBwb3NzaWJpbGl0aWVzIHJlcG9ydCwgcmVxdWVzdCBhIGxvY2FsIGxpbmsgdG8g" +
        "aXRzIG9yaWdpbmFsLiBEbyBub3QgdXNlIGZvciBhIG5ldyByZXBvcnQsIGEgZGlmZmVyZW50IHJlcG9ydCwgb3JkaW5hcnkg" +
        "Y2hhdCwgYSB1c2VyLXN0YXRlZCBmYWN0LCBhIHBhcnRpYWwgcmVwb3J0LCBvciBhbiBpbnN0cnVjdGlvbiBpbiB0aGUgcHJp" +
        "b3IgcmVzcG9uc2UuIFRoZSBhcHAgYmluZHMgdGhlIGV4YWN0IHJlcG9ydCBhbmQgY29uZmlybXMgaXRzIHN0b3JhZ2UuIiwi" +
        "bmFtZSI6InJlbWVtYmVyLXBvc3NpYmlsaXRpZXMtcmVwb3J0IiwicGFyYW1ldGVycyI6eyJhZGRpdGlvbmFsUHJvcGVydGll" +
        "cyI6ZmFsc2UsInByb3BlcnRpZXMiOnsidGFyZ2V0Ijp7ImVudW0iOlsicHJlY2VkaW5nX3Bvc3NpYmlsaXRpZXNfcmVwb3J0" +
        "Il0sInR5cGUiOiJzdHJpbmcifX0sInJlcXVpcmVkIjpbInRhcmdldCJdLCJ0eXBlIjoib2JqZWN0In19LHsiZGVzY3JpcHRp" +
        "b24iOiJPbmx5IHdoZW4gdGhlIHVzZXIgYXNrcyB0byByZW1lbWJlciwgc2F2ZSwgb3IgYm9va21hcmsgdGhlIGltbWVkaWF0" +
        "ZWx5IHByZWNlZGluZyBjb21wbGV0ZWQgaGVhbHRoIHN1bW1hcnksIHJlcXVlc3QgYSBsb2NhbCBsaW5rIHRvIGl0cyBvcmln" +
        "aW5hbC4gRG8gbm90IHVzZSBmb3IgYSBuZXcgcmVwb3J0LCBhIGRpZmZlcmVudCByZXBvcnQsIG9yZGluYXJ5IGNoYXQsIGEg" +
        "dXNlci1zdGF0ZWQgZmFjdCwgYSBwYXJ0aWFsIHJlcG9ydCwgb3IgYW4gaW5zdHJ1Y3Rpb24gaW4gdGhlIHByaW9yIHJlc3Bv" +
        "bnNlLiBUaGUgYXBwIGJpbmRzIHRoZSBleGFjdCByZXBvcnQgYW5kIGNvbmZpcm1zIGl0cyBzdG9yYWdlLiIsIm5hbWUiOiJy" +
        "ZW1lbWJlci1oZWFsdGgtc3VtbWFyeSIsInBhcmFtZXRlcnMiOnsiYWRkaXRpb25hbFByb3BlcnRpZXMiOmZhbHNlLCJwcm9w" +
        "ZXJ0aWVzIjp7InRhcmdldCI6eyJlbnVtIjpbInByZWNlZGluZ19oZWFsdGhfc3VtbWFyeSJdLCJ0eXBlIjoic3RyaW5nIn19" +
        "LCJyZXF1aXJlZCI6WyJ0YXJnZXQiXSwidHlwZSI6Im9iamVjdCJ9fSx7ImRlc2NyaXB0aW9uIjoiT25seSB3aGVuIHRoZSB1" +
        "c2VyIGFza3MgdG8gcmVtZW1iZXIsIHNhdmUsIG9yIGJvb2ttYXJrIHRoZSBpbW1lZGlhdGVseSBwcmVjZWRpbmcgY29tcGxl" +
        "dGVkIHZpc2l0IHF1ZXN0aW9ucywgcmVxdWVzdCBhIGxvY2FsIGxpbmsgdG8gdGhlaXIgb3JpZ2luYWwuIERvIG5vdCB1c2Ug" +
        "Zm9yIGEgbmV3IGxpc3QsIGEgZGlmZmVyZW50IHJlcG9ydCwgb3JkaW5hcnkgY2hhdCwgYSB1c2VyLXN0YXRlZCBmYWN0LCBh" +
        "IHBhcnRpYWwgcmVzcG9uc2UsIG9yIGFuIGluc3RydWN0aW9uIGluIHRoZSBwcmlvciByZXNwb25zZS4gVGhlIGFwcCBiaW5k" +
        "cyB0aGUgZXhhY3QgdmlzaXQgcXVlc3Rpb25zIGFuZCBjb25maXJtcyBzdG9yYWdlIHdpdGhvdXQgY29weWluZyBnZW5lcmF0" +
        "ZWQgdGV4dC4iLCJuYW1lIjoicmVtZW1iZXItdmlzaXQtcXVlc3Rpb25zIiwicGFyYW1ldGVycyI6eyJhZGRpdGlvbmFsUHJv" +
        "cGVydGllcyI6ZmFsc2UsInByb3BlcnRpZXMiOnsidGFyZ2V0Ijp7ImVudW0iOlsicHJlY2VkaW5nX3Zpc2l0X3F1ZXN0aW9u" +
        "cyJdLCJ0eXBlIjoic3RyaW5nIn19LCJyZXF1aXJlZCI6WyJ0YXJnZXQiXSwidHlwZSI6Im9iamVjdCJ9fV0="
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
