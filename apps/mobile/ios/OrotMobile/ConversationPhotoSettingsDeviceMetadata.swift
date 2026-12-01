import CoreFoundation
import Foundation
import LocalAuthentication
import Security

/// Exactly one app-native issuer owns this device-only metadata. No OAuth
/// credential, API key, media, SQL handle or remote recipient is read here.
struct ConversationPhotoSettingsDeviceMetadata: Sendable {
    private enum Slot: Sendable {
        case selection, conversationAuthority, chatGPTCredential, retention

        var key: (String, String) {
            switch self {
            case .selection:
                ("com.orot.mobile.provider-selection.v1", "provider-selection")
            case .conversationAuthority:
                ("com.orot.mobile.settings-consent-authority.v1.conversation", "settings-consent-authority")
            case .chatGPTCredential:
                ("com.orot.mobile.chatgpt-consent-credential.v1", "chatgpt-consent-credential")
            case .retention:
                ("com.orot.mobile.sent-photo-local-retention-authority.v1", "sent-photo-local-retention-authority")
            }
        }
    }

    private enum Item {
        case absent, unavailable, data(Data)
    }

    private struct State {
        let status: String
        let generation: String

        init?(data: Data) {
            guard data.count <= 512, let fields = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  fields.count == 3, let version = fields["version"] as? NSNumber,
                  CFGetTypeID(version) != CFBooleanGetTypeID(), version.doubleValue == 1,
                  let status = fields["status"] as? String, ["active", "suspended", "revoked"].contains(status),
                  let value = fields["generation"] as? String,
                  ConversationPhotoSettingsEnrollmentIssuer.Selection.isGeneration(value)
            else { return nil }
            self.status = status
            generation = value
        }
    }

    struct SecurityAccess: Sendable {
        let noninteractiveContext: @Sendable () -> LAContext?
        let copy: @Sendable ([String: Any]) -> (OSStatus, [String: Any]?)
        let update: @Sendable ([String: Any], [String: Any]) -> OSStatus
        let add: @Sendable ([String: Any]) -> OSStatus

        fileprivate static let system = Self(
            noninteractiveContext: {
                let context = LAContext()
                context.interactionNotAllowed = true
                return context.interactionNotAllowed ? context : nil
            },
            copy: { query in
                var result: CFTypeRef?
                let status = SecItemCopyMatching(query as CFDictionary, &result)
                return (status, result as? [String: Any])
            },
            update: { query, values in SecItemUpdate(query as CFDictionary, values as CFDictionary) },
            add: { query in SecItemAdd(query as CFDictionary, nil) },
        )
    }

    private let accessGroup: String
    private let access: SecurityAccess

    /// Source is the already signed app Info.plist. An unexpanded value or
    /// mismatched app is rejected; Security also enforces the specified group.
    /// The signed-target gate must compare it with signed application-identifier
    /// before enabling the app Settings native capability.
    static func appTarget() -> Self? {
        guard Bundle.main.bundleIdentifier == "com.orot.mobile",
              let value = Bundle.main.object(forInfoDictionaryKey: "OrotPrivateApplicationIdentifier") as? String,
              let store = Self(checkedApplicationIdentifier: value)
        else { return nil }
        return store
    }

    init?(checkedApplicationIdentifier: String, access: SecurityAccess = .system) {
        let suffix = ".com.orot.mobile"
        let prefix = checkedApplicationIdentifier.utf8.dropLast(suffix.utf8.count)
        guard checkedApplicationIdentifier.hasSuffix(suffix), prefix.count == 10,
              prefix.allSatisfy({ (48 ... 57).contains($0) || (65 ... 90).contains($0) })
        else { return nil }
        accessGroup = checkedApplicationIdentifier
        self.access = access
    }

    func readSelected() -> ConversationPhotoSettingsEnrollmentIssuer.Selection? {
        guard case let .data(bytes) = lookup(.selection), bytes.count <= 4096,
              let fields = try? JSONSerialization.jsonObject(with: bytes) as? [String: Any],
              Set(fields.keys).isSubset(of: ["providerId", "modelId", "presentation"]),
              let provider = fields["providerId"] as? String, provider.hasPrefix("chatgpt-plan:"),
              let model = fields["modelId"] as? String,
              let authority = state(.conversationAuthority), authority.status == "active",
              let credential = state(.chatGPTCredential), credential.status == "active"
        else { return nil }
        return .init(providerID: provider, modelID: model,
                     authorityGeneration: authority.generation, credentialEpoch: credential.generation)
    }

    /// Always suspended: no active writer exists in this portion. The issuer
    /// serializes attempts and only this app-native owner may modify this item.
    func suspendGeneration(_ generation: String) -> Bool {
        guard ConversationPhotoSettingsEnrollmentIssuer.Selection.isGeneration(generation),
              let bytes = try? JSONSerialization.data(withJSONObject: [
                  "version": 1, "status": "suspended", "generation": generation,
              ])
        else { return false }
        guard let whereItem = query(.retention) else { return false }
        switch lookup(.retention) {
        case .unavailable:
            return false
        case let .data(previous):
            guard let state = State(data: previous), state.generation != generation,
                  access.update(whereItem, [kSecValueData as String: bytes]) == errSecSuccess
            else { return false }
        case .absent:
            var newItem = whereItem
            newItem.removeValue(forKey: kSecUseAuthenticationContext as String)
            newItem[kSecValueData as String] = bytes
            newItem[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
            guard access.add(newItem) == errSecSuccess else { return false }
        }
        return isSuspended(generation)
    }

    func isSuspended(_ generation: String) -> Bool {
        guard let value = state(.retention) else { return false }
        return value.status == "suspended" && value.generation == generation
    }

    /// A durable tombstone invalidates the device seal before any cleanup or
    /// SQL can yield. An absent item cannot confer protection or approval.
    func revokeRetention() -> Bool {
        switch lookup(.retention) {
        case .absent: return true
        case .unavailable: return false
        case let .data(previous):
            guard let state = State(data: previous), let item = query(.retention),
                  let bytes = try? JSONSerialization.data(withJSONObject: [
                      "version": 1, "status": "revoked", "generation": state.generation,
                  ])
            else { return false }
            if state.status == "revoked" {
                return true
            }
            guard access.update(item, [kSecValueData as String: bytes]) == errSecSuccess,
                  let readback = self.state(.retention)
            else { return false }
            return readback.status == "revoked" && readback.generation == state.generation
        }
    }

    func retiredRetentionGeneration() -> String? {
        guard let state = state(.retention), state.status == "revoked" else { return nil }
        return state.generation
    }

    static func newGeneration() -> String? {
        var bytes = [UInt8](repeating: 0, count: 32)
        let result = bytes.withUnsafeMutableBytes { raw -> OSStatus in
            guard let base = raw.baseAddress else { return errSecParam }
            return SecRandomCopyBytes(kSecRandomDefault, raw.count, base)
        }
        guard result == errSecSuccess else { return nil }
        return bytes.map { String(format: "%02x", $0) }.joined()
    }

    private func state(_ which: Slot) -> State? {
        guard case let .data(bytes) = lookup(which) else { return nil }
        return State(data: bytes)
    }

    private func query(_ which: Slot) -> [String: Any]? {
        guard let authentication = access.noninteractiveContext() else { return nil }
        let (service, account) = which.key
        return [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecAttrAccessGroup as String: accessGroup,
            kSecAttrSynchronizable as String: false,
            kSecUseDataProtectionKeychain as String: true,
            kSecUseAuthenticationContext as String: authentication,
        ]
    }

    private func lookup(_ which: Slot) -> Item {
        guard var request = query(which) else { return .unavailable }
        request[kSecMatchLimit as String] = kSecMatchLimitOne
        request[kSecReturnAttributes as String] = true
        request[kSecReturnData as String] = true
        let (status, row) = access.copy(request)
        if status == errSecItemNotFound {
            return .absent
        }
        let (service, account) = which.key
        guard status == errSecSuccess, let row,
              row[kSecAttrService as String] as? String == service,
              row[kSecAttrAccount as String] as? String == account,
              row[kSecAttrAccessGroup as String] as? String == accessGroup,
              row[kSecAttrAccessible as String] as? String == kSecAttrAccessibleWhenUnlockedThisDeviceOnly as String,
              let bytes = row[kSecValueData as String] as? Data, (1 ... 4096).contains(bytes.count)
        else { return .unavailable }
        guard Self.acceptsNonsynchronizableAttribute(row[kSecAttrSynchronizable as String]) else { return .unavailable }
        return .data(bytes)
    }

    /// Security can omit the flag or box false as numeric zero rather than CFBoolean.
    static func acceptsNonsynchronizableAttribute(_ attribute: Any?) -> Bool {
        guard let attribute else { return true }
        return (attribute as? NSNumber)?.doubleValue == 0
    }
}

extension ConversationPhotoSettingsEnrollmentIssuer {
    /// Future private iOS Settings owner only. It must supply the exact native
    /// OPDatabase bridge and cannot obtain any activation from this factory.
    static func appSettingsOwner(
        currentPrimary: @escaping () -> Primary?,
        consumeReviewedMarker: @escaping (Candidate) async -> SQLResult,
    ) -> ConversationPhotoSettingsEnrollmentIssuer? {
        guard let metadata = ConversationPhotoSettingsDeviceMetadata.appTarget() else { return nil }
        return Self(ports: Ports(
            currentPrimary: currentPrimary,
            readSelected: { await Task.detached { metadata.readSelected() }.value },
            suspendDeviceGeneration: { value in await Task.detached { metadata.suspendGeneration(value) }.value },
            confirmsSuspended: { value in await Task.detached { metadata.isSuspended(value) }.value },
            consumeReviewedMarker: consumeReviewedMarker,
            mintDeviceGeneration: { ConversationPhotoSettingsDeviceMetadata.newGeneration() },
        ))
    }
}

extension ConversationPhotoDeviceSeal {
    /// The signed target identifier and the same noninteractive Keychain
    /// access must own both enrollment metadata and the file manifest key.
    static func appTarget() -> Self? {
        guard ConversationPhotoSettingsDeviceMetadata.appTarget() != nil,
              let identifier = Bundle.main.object(forInfoDictionaryKey: "OrotPrivateApplicationIdentifier") as? String
        else { return nil }
        return Self(checkedApplicationIdentifier: identifier, access: .system)
    }
}
