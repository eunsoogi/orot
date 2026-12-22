import CryptoKit
import Foundation

/// Compiled-in descriptor bytes derived from the ordinary Conversation contract.
enum LiveStockHealthAttestation {
    // BEGIN GENERATED CHAT HEALTH DESCRIPTOR
    // Generated from the stock Conversation contract; do not edit.
    private static let stockDigest = "af4f31b86d8905416708573a6df0c62c9bf481a8afdd1c79f36a97f1eae2022f"
    private static let stockBytes =
        "eyJkZXNjcmlwdGlvbiI6IlJlYWQgaW1wb3J0ZWQgaGVhbHRoIGRhdGEgZm9yIGEgcGVyaW9kLCBvciBhbGwgb2YgaXQgd2l0" +
        "aG91dCBvbmU6IG1lZGljYXRpb25zIGFuZCBkb3NlcywgbWVhc3VyZW1lbnRzLCBhY3Rpdml0eSwgc2xlZXAgYW5kIHN5bXB0" +
        "b21zLiIsIm5hbWUiOiJsb2NhbC1oZWFsdGgtY29udGV4dCIsInBhcmFtZXRlcnMiOnsiYWRkaXRpb25hbFByb3BlcnRpZXMi" +
        "OmZhbHNlLCJwcm9wZXJ0aWVzIjp7ImRheXMiOnsiZGVzY3JpcHRpb24iOiJQb3NpdGl2ZSBsb2NhbCBjYWxlbmRhciBkYXlz" +
        "IG9ubHkgZm9yIGEgcmVxdWVzdGVkIHJlbGF0aXZlIHBlcmlvZDsgb21pdCBmb3IgYWxsIGF2YWlsYWJsZSBoaXN0b3J5LiIs" +
        "InR5cGUiOiJpbnRlZ2VyIn0sImRldGFpbCI6eyJlbnVtIjpbInN1bW1hcnkiLCJ3ZWVrbHkiLCJkYWlseSJdLCJ0eXBlIjoi" +
        "c3RyaW5nIn0sIm51bWVyaWMiOnsiZGVzY3JpcHRpb24iOiJVc2UgY29tcHV0ZWQgZmFjdHMuIGRpZmY6YmVmb3JlU3RhcnQs" +
        "YmVmb3JlRW5kLGFmdGVyU3RhcnQsYWZ0ZXJFbmQgKFlZWVktTU0tREQsIGVuZHMgZXhjbHVzaXZlKTsgY291bnQ6Y29uY2Vw" +
        "dCx1bml0LGd0fGd0ZXxsdHxsdGUsdmFsdWUgKHNsZWVwX2FzbGVlcCxtaW4pLiBKb2luIHdpdGggOy4gU2luZ2xlLWRheSB2" +
        "YWx1ZTogcmVxdWVzdCB0aGF0IGRheS4iLCJ0eXBlIjoic3RyaW5nIn0sInRvcGljcyI6eyJpdGVtcyI6eyJlbnVtIjpbIm1l" +
        "ZGljYXRpb25zIiwibWVhc3VyZW1lbnRzIiwiYWN0aXZpdHkiLCJzbGVlcCIsInN5bXB0b21zIl0sInR5cGUiOiJzdHJpbmci" +
        "fSwibWF4SXRlbXMiOjUsIm1pbkl0ZW1zIjoxLCJ0eXBlIjoiYXJyYXkifSwid2luZG93Ijp7ImFkZGl0aW9uYWxQcm9wZXJ0" +
        "aWVzIjpmYWxzZSwiZGVzY3JpcHRpb24iOiJQZXJpb2QgZm9yIHNlbGVjdGVkIHRvcGljczogZXhwbGljaXQgSVNPIGluc3Rh" +
        "bnQgZnJvbUluY2x1c2l2ZSBhbmQgdG9FeGNsdXNpdmUsIElBTkEgdGltZVpvbmUuIE9taXQgZGF5cy4gT3B0aW9uYWwgZG9z" +
        "ZUhpc3RvcnkgeyBtZWRpY2F0aW9uTmFtZT86IGV4YWN0IG5hbWUsIHBhZ2U6IHplcm8tYmFzZWQgaW50ZWdlciwgcGFnZVNp" +
        "emU6IDEtMjAgfSBpcyBtZWRpY2F0aW9ucy1vbmx5LiIsInByb3BlcnRpZXMiOnsiZG9zZUhpc3RvcnkiOnsiYWRkaXRpb25h" +
        "bFByb3BlcnRpZXMiOmZhbHNlLCJwcm9wZXJ0aWVzIjp7Im1lZGljYXRpb25OYW1lIjp7InR5cGUiOiJzdHJpbmcifSwicGFn" +
        "ZSI6eyJ0eXBlIjoiaW50ZWdlciJ9LCJwYWdlU2l6ZSI6eyJ0eXBlIjoiaW50ZWdlciJ9fSwicmVxdWlyZWQiOlsicGFnZSIs" +
        "InBhZ2VTaXplIl0sInR5cGUiOiJvYmplY3QifSwiZnJvbUluY2x1c2l2ZSI6eyJ0eXBlIjoic3RyaW5nIn0sImhlYXJ0UmF0" +
        "ZSI6eyJkZXNjcmlwdGlvbiI6Ik9uZSBjYXRlZ29yeSBmb3IgYXQgbW9zdCAzMSBkYXlzOyBuZXZlciBhIHN1YnN0aXR1dGUg" +
        "Zm9yIGFub3RoZXIuIiwiZW51bSI6WyJvcmRpbmFyeV9hdmVyYWdlIiwicmVzdGluZ19oZWFydF9yYXRlIiwid2Fsa2luZ19o" +
        "ZWFydF9yYXRlX2F2ZXJhZ2UiLCJ3b3Jrb3V0X2hlYXJ0X3JhdGUiXSwidHlwZSI6InN0cmluZyJ9LCJ0aW1lWm9uZSI6eyJ0" +
        "eXBlIjoic3RyaW5nIn0sInRvRXhjbHVzaXZlIjp7InR5cGUiOiJzdHJpbmcifX0sInJlcXVpcmVkIjpbImZyb21JbmNsdXNp" +
        "dmUiLCJ0b0V4Y2x1c2l2ZSIsInRpbWVab25lIl0sInR5cGUiOiJvYmplY3QifX0sInR5cGUiOiJvYmplY3QifX0="
    // END GENERATED CHAT HEALTH DESCRIPTOR

    // BEGIN GENERATED LIVE SEARCH CATALOG
    // Generated from the stock Conversation search definitions; do not edit.
    private static let searchDigest = "03a8449d0a0bd52ad935ff29b2d3783c0df1f27832d86375a69e98a522a73a22"
    private static let searchBytes =
        "W3siZGVzY3JpcHRpb24iOiJTZWFyY2ggdGhlIHB1YmxpYyB3ZWIgZm9yIGEgZ2VuZXJhbCBoZWFsdGggdG9waWMuIiwibmFt" +
        "ZSI6InB1YmxpYy13ZWItc2VhcmNoIiwicGFyYW1ldGVycyI6eyJhZGRpdGlvbmFsUHJvcGVydGllcyI6ZmFsc2UsInByb3Bl" +
        "cnRpZXMiOnsidG9waWNzIjp7ImRlc2NyaXB0aW9uIjoiQ2hvb3NlIHB1YmxpYyB0b3BpY3M6IHRoZSBhcHAgY29uc3RydWN0" +
        "cyB0aGUgcXVlcnkgd2l0aG91dCByZWNvcmQgdmFsdWVzLiIsIml0ZW1zIjp7ImVudW0iOlsiZ2VuZXJhbF9oZWFsdGgiLCJi" +
        "bG9vZF9wcmVzc3VyZSIsImhlYXJ0X3JhdGUiLCJoZWFydF9yaHl0aG0iLCJwaHlzaWNhbF9hY3Rpdml0eSIsIndhbGtpbmci" +
        "LCJzbGVlcCIsImFkdWx0X3NsZWVwX2R1cmF0aW9uIiwibWVkaWNhdGlvbl9hZGhlcmVuY2UiLCJtZWRpY2F0aW9uX2VmZmVj" +
        "dHMiLCJudXRyaXRpb24iLCJoeWRyYXRpb24iLCJibG9vZF9nbHVjb3NlIiwib3h5Z2VuX3NhdHVyYXRpb24iLCJib2R5X3dl" +
        "aWdodCIsImJvZHlfdGVtcGVyYXR1cmUiLCJyZXNwaXJhdG9yeV9yYXRlIiwic3RyZXNzIiwicGFpbiIsImZhdGlndWUiLCJk" +
        "aXp6aW5lc3MiLCJoZWFkYWNoZSJdLCJ0eXBlIjoic3RyaW5nIn0sIm1heEl0ZW1zIjo0LCJtaW5JdGVtcyI6MSwidHlwZSI6" +
        "ImFycmF5In19LCJyZXF1aXJlZCI6WyJ0b3BpY3MiXSwidHlwZSI6Im9iamVjdCJ9fSx7ImRlc2NyaXB0aW9uIjoiU2VhcmNo" +
        "IEV1cm9wZSBQTUMgZm9yIHB1Ymxpc2hlZCBtZWRpY2FsIHJlc2VhcmNoIG9uIGEgdG9waWMuIiwibmFtZSI6ImV1cm9wZS1w" +
        "bWMtcHVibGljYXRpb24tc2VhcmNoIiwicGFyYW1ldGVycyI6eyJhZGRpdGlvbmFsUHJvcGVydGllcyI6ZmFsc2UsInByb3Bl" +
        "cnRpZXMiOnsidG9waWNzIjp7ImRlc2NyaXB0aW9uIjoiQ2hvb3NlIHB1YmxpYyB0b3BpY3M6IHRoZSBhcHAgY29uc3RydWN0" +
        "cyB0aGUgcXVlcnkgd2l0aG91dCByZWNvcmQgdmFsdWVzLiIsIml0ZW1zIjp7ImVudW0iOlsiZ2VuZXJhbF9oZWFsdGgiLCJi" +
        "bG9vZF9wcmVzc3VyZSIsImhlYXJ0X3JhdGUiLCJoZWFydF9yaHl0aG0iLCJwaHlzaWNhbF9hY3Rpdml0eSIsIndhbGtpbmci" +
        "LCJzbGVlcCIsImFkdWx0X3NsZWVwX2R1cmF0aW9uIiwibWVkaWNhdGlvbl9hZGhlcmVuY2UiLCJtZWRpY2F0aW9uX2VmZmVj" +
        "dHMiLCJudXRyaXRpb24iLCJoeWRyYXRpb24iLCJibG9vZF9nbHVjb3NlIiwib3h5Z2VuX3NhdHVyYXRpb24iLCJib2R5X3dl" +
        "aWdodCIsImJvZHlfdGVtcGVyYXR1cmUiLCJyZXNwaXJhdG9yeV9yYXRlIiwic3RyZXNzIiwicGFpbiIsImZhdGlndWUiLCJk" +
        "aXp6aW5lc3MiLCJoZWFkYWNoZSJdLCJ0eXBlIjoic3RyaW5nIn0sIm1heEl0ZW1zIjo0LCJtaW5JdGVtcyI6MSwidHlwZSI6" +
        "ImFycmF5In19LCJyZXF1aXJlZCI6WyJ0b3BpY3MiXSwidHlwZSI6Im9iamVjdCJ9fV0="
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
