import CoreFoundation
import Foundation
import LocalAuthentication
import OpenAIProvider
import Security

/// Re-resolve the persisted selection, Settings identity, and native credential
/// scope independently of the page claim. The SQL grant is read on the same
/// canonical connection as source rows while the request-start fence is held.
struct SelectedEncounterSettingsWitness: Equatable {
    typealias Generation = ProtectedPlanPageOwner.SettingsGeneration
    let subject: Data
    let settings: Generation
    let credential: Generation

    static func resolve(
        _ grantJSON: String, account: String, model: String, store: any ChatGPTCredentialStore,
        read: (String, String) -> [String: Any]? = readKeychain,
    ) -> Self? {
        let provider = "chatgpt-plan:\(account):\(model)"
        guard let grant = (try? JSONSerialization.jsonObject(with: Data(grantJSON.utf8))) as? [String: Any],
              Set(grant.keys) == ["version", "catalogVersion", "identity", "permissions"],
              isVersionOne(grant["version"]), grant["catalogVersion"] as? String == "model-settings-v1",
              let identity = grant["identity"] as? [String: String],
              Set(identity.keys) == ["providerId", "modelId", "recipient", "authorityGeneration", "credentialEpoch"],
              matches(identity["providerId"], provider), matches(identity["modelId"], model),
              identity["recipient"] == "선택한 ChatGPT 계정",
              let permissions = grant["permissions"] as? [[String: Any]],
              permissions.filter({ $0["purpose"] as? String == "encounter_transcript_review" }).count == 1,
              permissions.contains(where: validRecordingPermission),
              let selected = read("com.orot.mobile.provider-selection.v1", "provider-selection"),
              matches(selected["providerId"] as? String, provider), matches(selected["modelId"] as? String, model),
              let settings = authority(read("com.orot.mobile.settings-consent-authority.v1.conversation", "settings-consent-authority"), expect: identity["authorityGeneration"]),
              let credential = authority(read("com.orot.mobile.chatgpt-consent-credential.v1", "chatgpt-consent-credential"), expect: identity["credentialEpoch"]),
              let stored = try? store.loadAccount(issuedClientID: account),
              matches(stored.issuedClientID, account), stored.hasDirectPlanAccess, !stored.subject.isEmpty
        else { return nil }
        return Self(subject: Data(stored.subject.utf8), settings: settings, credential: credential)
    }

    private static func isVersionOne(_ value: Any?) -> Bool {
        guard let value = value as? NSNumber, CFGetTypeID(value) != CFBooleanGetTypeID() else { return false }
        return value.doubleValue == 1
    }

    private static func validRecordingPermission(_ row: [String: Any]) -> Bool {
        Set(row.keys) == ["purpose", "policyVersion", "dataCategories", "sourceKinds"] &&
            row["purpose"] as? String == "encounter_transcript_review" &&
            row["policyVersion"] as? String == "single-recording-v1" &&
            row["dataCategories"] as? [String] == ["selected_recording_transcript"] &&
            row["sourceKinds"] as? [String] == ["personal_record"]
    }

    private static func matches(_ actual: String?, _ expected: String) -> Bool {
        actual?.utf8.elementsEqual(expected.utf8) == true
    }

    private static func authority(_ row: [String: Any]?, expect expected: String?) -> Generation? {
        guard let row, let expected, Set(row.keys) == ["version", "status", "generation"],
              isVersionOne(row["version"]), row["status"] as? String == "active",
              matches(row["generation"] as? String, expected)
        else { return nil }
        return Generation(expected)
    }

    private static func readKeychain(_ service: String, _ account: String) -> [String: Any]? {
        let context = LAContext()
        context.interactionNotAllowed = true
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecAttrSynchronizable as String: false,
            kSecMatchLimit as String: kSecMatchLimitOne,
            kSecReturnAttributes as String: true,
            kSecReturnData as String: true,
            kSecUseAuthenticationContext as String: context,
        ]
        var item: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess,
              let item = item as? [String: Any],
              item[kSecAttrAccessible as String] as? String == kSecAttrAccessibleWhenUnlockedThisDeviceOnly as String,
              let data = item[kSecValueData as String] as? Data
        else { return nil }
        return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
    }
}
