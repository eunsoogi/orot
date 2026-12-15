import CryptoKit
import Foundation

/// Compiled-in descriptor bytes derived from the ordinary Conversation contract.
enum LiveStockHealthAttestation {
    // BEGIN GENERATED CHAT HEALTH DESCRIPTOR
    // Generated from the stock Conversation contract; do not edit.
    private static let stockDigest = "8e17fe115dc1aa5fbdb76f51e3427f1a844e3e130e206f46bbbba1b5ef30ee6f"
    private static let stockBytes =
        "eyJkZXNjcmlwdGlvbiI6IlJlYWQgbG9uZ2l0dWRpbmFsIGhlYWx0aCBjb250ZXh0IGFjcm9zcyBhbGwgYXZhaWxhYmxlIGlt" +
        "cG9ydGVkIGhpc3RvcnkgYnkgZGVmYXVsdC4gU3BlY2lmeSBwb3NpdGl2ZSBjYWxlbmRhciBkYXlzIG9yIGFuIGV4cGxpY2l0" +
        "IHdpbmRvdyBvbmx5IHdoZW4gdGhlIHJlcXVlc3RlZCBjbGluaWNhbCBwZXJpb2QgaXMgbmFycm93ZXIuIEZvciBicm9hZCBz" +
        "dW1tYXJpZXMgY2hvb3NlIHRvcGljcyBhbmQgc3VtbWFyeSwgd2Vla2x5LCBvciBkYWlseSBkZXRhaWwuIFN0ZXAgc2Vuc29y" +
        "IHN1bXMgYXJlIHNlcGFyYXRlLCBub3QgbWVyZ2VkIHRvdGFscy4gTWVhc3VyZW1lbnRzIGluY2x1ZGUgaGVhcnQtcmF0ZSBz" +
        "YW1wbGUgcmFuZ2VzIGdyb3VwZWQgYnkgdGltZSBvdmVybGFwIHdpdGggYWxyZWFkeSBpbXBvcnRlZCB3b3Jrb3V0IGludGVy" +
        "dmFscywgbm90IHByb29mIG9mIGV4ZXJjaXNlLCByZXN0IG9yIGNhdXNhdGlvbi4gTm8gbmV3IEhlYWx0aEtpdCByZWFkcyBh" +
        "cmUgcGVyZm9ybWVkLiBFeHBsaWNpdCB3aW5kb3dzIGFyZSBbZnJvbUluY2x1c2l2ZSwgdG9FeGNsdXNpdmUpIElTTyBpbnN0" +
        "YW50cyBpbiBhbiBJQU5BIHRpbWUgem9uZS4gQ29udmVydCBjYWxlbmRhciBib3VuZGFyaWVzIHVzaW5nIHRoZSByZXF1ZXN0" +
        "ZWQgem9uZS4gTWVkaWNhdGlvbiBkb3NlSGlzdG9yeSBzdXBwb3J0cyBhbiBleGFjdCBtZWRpY2F0aW9uTmFtZSBhbmQgbm9u" +
        "bmVnYXRpdmUgcGFnZSB3aXRoIHBhZ2VTaXplIDEtMjAuIEZvbGxvdyBoYXNNb3JlLiBSZWdpc3RyYXRpb24gYW5kIHNjaGVk" +
        "dWxlZCB0aW1lcyBhcmUgbm90IGludGFrZTsgYWJzZW50IGV2ZW50cyBhcmUgdW5rbm93bi4iLCJuYW1lIjoibG9jYWwtaGVh" +
        "bHRoLWNvbnRleHQiLCJwYXJhbWV0ZXJzIjp7ImFkZGl0aW9uYWxQcm9wZXJ0aWVzIjpmYWxzZSwicHJvcGVydGllcyI6eyJk" +
        "YXlzIjp7ImRlc2NyaXB0aW9uIjoiUG9zaXRpdmUgbG9jYWwgY2FsZW5kYXIgZGF5cyBvbmx5IGZvciBhIHJlcXVlc3RlZCBy" +
        "ZWxhdGl2ZSBwZXJpb2Q7IG9taXQgZm9yIGFsbCBhdmFpbGFibGUgaGlzdG9yeS4iLCJ0eXBlIjoiaW50ZWdlciJ9LCJkZXRh" +
        "aWwiOnsiZW51bSI6WyJzdW1tYXJ5Iiwid2Vla2x5IiwiZGFpbHkiXSwidHlwZSI6InN0cmluZyJ9LCJudW1lcmljIjp7ImRl" +
        "c2NyaXB0aW9uIjoiVXNlIGNvbXB1dGVkIGZhY3RzLiBkaWZmOmJlZm9yZVN0YXJ0LGJlZm9yZUVuZCxhZnRlclN0YXJ0LGFm" +
        "dGVyRW5kIChZWVlZLU1NLURELCBlbmRzIGV4Y2x1c2l2ZSk7IGNvdW50OmNvbmNlcHQsdW5pdCxndHxndGV8bHR8bHRlLHZh" +
        "bHVlIChzbGVlcF9hc2xlZXAsbWluKS4gSm9pbiB3aXRoIDsuIFNpbmdsZS1kYXkgdmFsdWU6IHJlcXVlc3QgdGhhdCBkYXku" +
        "IiwidHlwZSI6InN0cmluZyJ9LCJ0b3BpY3MiOnsiaXRlbXMiOnsiZW51bSI6WyJtZWRpY2F0aW9ucyIsIm1lYXN1cmVtZW50" +
        "cyIsImFjdGl2aXR5Iiwic2xlZXAiLCJzeW1wdG9tcyJdLCJ0eXBlIjoic3RyaW5nIn0sIm1heEl0ZW1zIjo1LCJtaW5JdGVt" +
        "cyI6MSwidHlwZSI6ImFycmF5In0sIndpbmRvdyI6eyJhZGRpdGlvbmFsUHJvcGVydGllcyI6ZmFsc2UsImRlc2NyaXB0aW9u" +
        "IjoiUGVyaW9kIGZvciBzZWxlY3RlZCB0b3BpY3M6IGV4cGxpY2l0IElTTyBpbnN0YW50IGZyb21JbmNsdXNpdmUgYW5kIHRv" +
        "RXhjbHVzaXZlLCBJQU5BIHRpbWVab25lLiBPbWl0IGRheXMuIE9wdGlvbmFsIGRvc2VIaXN0b3J5IHsgbWVkaWNhdGlvbk5h" +
        "bWU/OiBleGFjdCBuYW1lLCBwYWdlOiB6ZXJvLWJhc2VkIGludGVnZXIsIHBhZ2VTaXplOiAxLTIwIH0gaXMgbWVkaWNhdGlv" +
        "bnMtb25seS4iLCJwcm9wZXJ0aWVzIjp7ImRvc2VIaXN0b3J5Ijp7ImFkZGl0aW9uYWxQcm9wZXJ0aWVzIjpmYWxzZSwicHJv" +
        "cGVydGllcyI6eyJtZWRpY2F0aW9uTmFtZSI6eyJ0eXBlIjoic3RyaW5nIn0sInBhZ2UiOnsidHlwZSI6ImludGVnZXIifSwi" +
        "cGFnZVNpemUiOnsidHlwZSI6ImludGVnZXIifX0sInJlcXVpcmVkIjpbInBhZ2UiLCJwYWdlU2l6ZSJdLCJ0eXBlIjoib2Jq" +
        "ZWN0In0sImZyb21JbmNsdXNpdmUiOnsidHlwZSI6InN0cmluZyJ9LCJ0aW1lWm9uZSI6eyJ0eXBlIjoic3RyaW5nIn0sInRv" +
        "RXhjbHVzaXZlIjp7InR5cGUiOiJzdHJpbmcifX0sInJlcXVpcmVkIjpbImZyb21JbmNsdXNpdmUiLCJ0b0V4Y2x1c2l2ZSIs" +
        "InRpbWVab25lIl0sInR5cGUiOiJvYmplY3QifX0sInR5cGUiOiJvYmplY3QifX0="
    // END GENERATED CHAT HEALTH DESCRIPTOR

    // BEGIN GENERATED LIVE SEARCH CATALOG
    // Generated from the stock Conversation search definitions; do not edit.
    private static let searchDigest = "a5486fe4fca31cd6cb16ebf7a25f79786a8babe8dba8a93e572abaf43499f524"
    private static let searchBytes =
        "W3siZGVzY3JpcHRpb24iOiJTZWFyY2ggdGhlIGdlbmVyYWwgcHVibGljIHdlYiBiZXlvbmQgRXVyb3BlIFBNQyB1c2luZyBh" +
        "cHAtb3duZWQgcHVibGljIHRvcGljcy4gT3V0cHV0IGlzIGEgY2l0ZWQgbW9kZWwgZXhwbGFuYXRpb24sIG5vdCBvcmlnaW5h" +
        "bCBzb3VyY2UgcGFzc2FnZXMuIiwibmFtZSI6InB1YmxpYy13ZWItc2VhcmNoIiwicGFyYW1ldGVycyI6eyJhZGRpdGlvbmFs" +
        "UHJvcGVydGllcyI6ZmFsc2UsInByb3BlcnRpZXMiOnsidG9waWNzIjp7ImRlc2NyaXB0aW9uIjoiQ2hvb3NlIHB1YmxpYyB0" +
        "b3BpY3M6IHRoZSBhcHAgY29uc3RydWN0cyB0aGUgcXVlcnkgd2l0aG91dCByZWNvcmQgdmFsdWVzLiIsIml0ZW1zIjp7ImVu" +
        "dW0iOlsiZ2VuZXJhbF9oZWFsdGgiLCJibG9vZF9wcmVzc3VyZSIsImhlYXJ0X3JhdGUiLCJoZWFydF9yaHl0aG0iLCJwaHlz" +
        "aWNhbF9hY3Rpdml0eSIsIndhbGtpbmciLCJzbGVlcCIsImFkdWx0X3NsZWVwX2R1cmF0aW9uIiwibWVkaWNhdGlvbl9hZGhl" +
        "cmVuY2UiLCJtZWRpY2F0aW9uX2VmZmVjdHMiLCJudXRyaXRpb24iLCJoeWRyYXRpb24iLCJibG9vZF9nbHVjb3NlIiwib3h5" +
        "Z2VuX3NhdHVyYXRpb24iLCJib2R5X3dlaWdodCIsImJvZHlfdGVtcGVyYXR1cmUiLCJyZXNwaXJhdG9yeV9yYXRlIiwic3Ry" +
        "ZXNzIiwicGFpbiIsImZhdGlndWUiLCJkaXp6aW5lc3MiLCJoZWFkYWNoZSJdLCJ0eXBlIjoic3RyaW5nIn0sIm1heEl0ZW1z" +
        "Ijo0LCJtaW5JdGVtcyI6MSwidHlwZSI6ImFycmF5In19LCJyZXF1aXJlZCI6WyJ0b3BpY3MiXSwidHlwZSI6Im9iamVjdCJ9" +
        "fSx7ImRlc2NyaXB0aW9uIjoiU2VhcmNoIG9yaWdpbmFsIEV1cm9wZSBQTUMgcHVibGljYXRpb25zIHVzaW5nIGFwcC1vd25l" +
        "ZCBwdWJsaWMgdG9waWNzLiIsIm5hbWUiOiJldXJvcGUtcG1jLXB1YmxpY2F0aW9uLXNlYXJjaCIsInBhcmFtZXRlcnMiOnsi" +
        "YWRkaXRpb25hbFByb3BlcnRpZXMiOmZhbHNlLCJwcm9wZXJ0aWVzIjp7InRvcGljcyI6eyJkZXNjcmlwdGlvbiI6IkNob29z" +
        "ZSBwdWJsaWMgdG9waWNzOiB0aGUgYXBwIGNvbnN0cnVjdHMgdGhlIHF1ZXJ5IHdpdGhvdXQgcmVjb3JkIHZhbHVlcy4iLCJp" +
        "dGVtcyI6eyJlbnVtIjpbImdlbmVyYWxfaGVhbHRoIiwiYmxvb2RfcHJlc3N1cmUiLCJoZWFydF9yYXRlIiwiaGVhcnRfcmh5" +
        "dGhtIiwicGh5c2ljYWxfYWN0aXZpdHkiLCJ3YWxraW5nIiwic2xlZXAiLCJhZHVsdF9zbGVlcF9kdXJhdGlvbiIsIm1lZGlj" +
        "YXRpb25fYWRoZXJlbmNlIiwibWVkaWNhdGlvbl9lZmZlY3RzIiwibnV0cml0aW9uIiwiaHlkcmF0aW9uIiwiYmxvb2RfZ2x1" +
        "Y29zZSIsIm94eWdlbl9zYXR1cmF0aW9uIiwiYm9keV93ZWlnaHQiLCJib2R5X3RlbXBlcmF0dXJlIiwicmVzcGlyYXRvcnlf" +
        "cmF0ZSIsInN0cmVzcyIsInBhaW4iLCJmYXRpZ3VlIiwiZGl6emluZXNzIiwiaGVhZGFjaGUiXSwidHlwZSI6InN0cmluZyJ9" +
        "LCJtYXhJdGVtcyI6NCwibWluSXRlbXMiOjEsInR5cGUiOiJhcnJheSJ9fSwicmVxdWlyZWQiOlsidG9waWNzIl0sInR5cGUi" +
        "OiJvYmplY3QifX1d"
    // END GENERATED LIVE SEARCH CATALOG

    static var searches: [[String: Any]] {
        guard let data = Data(base64Encoded: searchBytes),
              SHA256.hash(data: data).map({ String(format: "%02x", $0) }).joined() == searchDigest,
              let tools = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]], tools.count == 2
        else { return [] }
        return tools
    }

    /// Only exact bytes derived from Conversation's stock schema can be advertised.
    static var stock: [String: Any] {
        guard let bytes = Data(base64Encoded: stockBytes), verifiesStockDigest(bytes),
              let descriptor = try? JSONSerialization.jsonObject(with: bytes) as? [String: Any],
              Set(descriptor.keys) == ["description", "name", "parameters"],
              descriptor["name"] as? String == RealtimeVoiceCanonicalHealthAdmission.name,
              let description = descriptor["description"] as? String, !description.isEmpty,
              descriptor["parameters"] is [String: Any]
        else { return [:] }
        return descriptor
    }

    /// Compare the untrusted bridge's bounded descriptor, never a caller-provided digest.
    static func attestsStock(_ descriptor: [String: Any]) -> Bool {
        guard !stock.isEmpty,
              JSONSerialization.isValidJSONObject(descriptor),
              let bytes = try? JSONSerialization.data(withJSONObject: descriptor, options: [.sortedKeys, .withoutEscapingSlashes]),
              bytes == Data(base64Encoded: stockBytes)
        else { return false }
        return verifiesStockDigest(bytes)
    }

    private static func verifiesStockDigest(_ bytes: Data) -> Bool {
        SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined() == stockDigest
    }
}

extension LiveCanonicalContextV3Transport {
    /// The registration the selected consent version permits; empty for an unknown version.
    static func registration(_ value: LiveConversationToolsSettingsWitness, catalog selectedCatalog: LiveCommonToolCatalog? = nil) -> [String: Any] {
        guard let catalog = selectedCatalog ?? LiveCommonToolCatalog.named(value.policy),
              catalog.policy == value.policy else { return [:] }
        let tools = catalog.descriptors
        guard !tools.isEmpty else { return [:] }
        return ["policy": catalog.policy, "providerId": "openai-live-responses", "recipient": "OpenAI Responses (Live)",
                "backendModel": value.backendModel, "grantID": value.grantID, "generation": value.generation,
                "credentialEpoch": value.credentialEpoch, "voiceGeneration": value.voiceGeneration,
                "manifestRevision": catalog.revision, "tools": tools]
    }
}
