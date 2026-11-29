import CoreFoundation
import CryptoKit
import Foundation
import LocalAuthentication
import Security

/// The protected SQLite enrollment identifies consent, but never stores this
/// device-only key or any data derived from media. The native file manifest
/// authenticates independently with the key after both authorities agree.
@MainActor
struct ConversationPhotoDeviceSeal {
    typealias Issuer = ConversationPhotoSettingsEnrollmentIssuer
    typealias Metadata = ConversationPhotoSettingsDeviceMetadata

    struct Binding: Codable, Equatable {
        let deviceGeneration: String
        let enrollmentDigest: Data
        fileprivate let selectedDigest: Data

        init?(generation: String, selectionKey: String, activationID: String, selected: Issuer.Selection) {
            guard Issuer.Selection.isGeneration(generation),
                  (1 ... 4096).contains(selectionKey.utf8.count),
                  let fields = try? JSONDecoder().decode([String].self, from: Data(selectionKey.utf8)),
                  fields.count == 5, fields[0] == selected.providerID, fields[1] == selected.modelID,
                  fields[3] == selected.authorityGeneration, fields[4] == selected.credentialEpoch,
                  [selected.authorityGeneration + "-model", selected.authorityGeneration + "-conversation-model"].contains(activationID),
                  let identity = try? JSONEncoder().encode([selectionKey, activationID]),
                  let selectedDigest = Self.digest(selected)
            else { return nil }
            deviceGeneration = generation
            enrollmentDigest = Data(SHA256.hash(data: identity))
            self.selectedDigest = selectedDigest
        }

        fileprivate static func digest(_ selected: Issuer.Selection) -> Data? {
            guard let bytes = try? JSONEncoder().encode([
                selected.providerID, selected.modelID, selected.authorityGeneration, selected.credentialEpoch,
            ]) else { return nil }
            return Data(SHA256.hash(data: bytes))
        }
    }

    /// Content authentication is opaque to the settings and React code. Neither
    /// the secret nor a filesystem handle needs to cross the app native boundary.
    @MainActor
    final class Authentication {
        private let key: SymmetricKey
        private var active = true

        fileprivate init(key: Data) {
            self.key = SymmetricKey(data: key)
        }

        fileprivate func retire() {
            active = false
        }

        func authenticate(_ record: Data) -> Data? {
            guard active else { return nil }
            return Data(HMAC<SHA256>.authenticationCode(for: record, using: key))
        }

        func verifies(_ tag: Data, record: Data) -> Bool {
            active && HMAC<SHA256>.isValidAuthenticationCode(tag, authenticating: record, using: key)
        }
    }

    private struct Envelope: Codable, Equatable {
        let version: Int
        let binding: Binding
        let key: Data
    }

    private enum Item {
        case absent, denied, found(Envelope)
    }

    private static let service = "com.orot.mobile.sent-photo-manifest-seal.v1"
    private static let account = "sent-photo-manifest-seal"
    private let accessGroup: String
    private let access: Metadata.SecurityAccess
    private let metadata: Metadata
    private let random: () -> SymmetricKey

    init?(
        checkedApplicationIdentifier: String,
        access: Metadata.SecurityAccess,
        random: @escaping () -> SymmetricKey = { SymmetricKey(size: .bits256) },
    ) {
        // The existing signed-group parser and pinned private Security
        // transport are the trust root; no fallback to an unrestricted query.
        guard let metadata = Metadata(checkedApplicationIdentifier: checkedApplicationIdentifier, access: access)
        else { return nil }
        accessGroup = checkedApplicationIdentifier
        self.access = access
        self.metadata = metadata
        self.random = random
    }

    /// Called under the issuer's exact one-use review and process-wide
    /// writer exclusion, after positive primary SQL commit. A new generation
    /// may rotate the previous seal but cannot overwrite a same-generation key.
    func finalize(_ pending: Issuer.PendingSeal, current: () -> Bool) -> Bool {
        let candidate = pending.candidate
        guard current(),
              let binding = Binding(generation: candidate.deviceGeneration, selectionKey: candidate.selectionKey,
                                    activationID: candidate.activationID, selected: pending.selected),
              metadata.readSelected() == pending.selected,
              metadata.isSuspended(candidate.deviceGeneration),
              let base = query(), current()
        else { return false }
        let envelope = Envelope(version: 1, binding: binding, key: random().withUnsafeBytes { Data($0) })
        guard envelope.key.count == 32, let data = try? JSONEncoder().encode(envelope) else { return false }
        switch lookup(base) {
        case .denied:
            return false
        case let .found(existing):
            guard existing.binding.deviceGeneration != binding.deviceGeneration, current(),
                  access.update(base, [kSecValueData as String: data]) == errSecSuccess
            else { return false }
        case .absent:
            guard current() else { return false }
            var create = base
            create[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
            create[kSecValueData as String] = data
            create.removeValue(forKey: kSecUseAuthenticationContext as String)
            guard access.add(create) == errSecSuccess else { return false }
        }
        guard current(), case let .found(readback) = lookup(base), readback == envelope,
              metadata.isSuspended(binding.deviceGeneration),
              metadata.readSelected() == pending.selected, current()
        else { return false }
        return true
    }

    /// Both closure arguments must come from the app-native same-connection
    /// authority; never construct a read proof from React claims or a backup row.
    /// Reprove immediately after use; a lock/replacement cannot yield output.
    func withAuthentication<Result>(
        _ binding: Binding,
        selected expectedSelection: Issuer.Selection,
        currentPair: () -> Bool,
        use: (Authentication) -> Result,
    ) -> Result? {
        func current() -> Bool {
            currentPair() && metadata.isSuspended(binding.deviceGeneration) &&
                metadata.readSelected() == expectedSelection && currentPair()
        }
        guard Binding.digest(expectedSelection) == binding.selectedDigest,
              current(), let base = query(), case let .found(envelope) = lookup(base),
              envelope.binding == binding, current()
        else { return nil }
        let authentication = Authentication(key: envelope.key)
        defer { authentication.retire() }
        let result = use(authentication)
        return current() ? result : nil
    }

    private func query() -> [String: Any]? {
        guard let authentication = access.noninteractiveContext() else { return nil }
        return [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: Self.service,
            kSecAttrAccount as String: Self.account,
            kSecAttrAccessGroup as String: accessGroup,
            kSecAttrSynchronizable as String: false,
            kSecUseDataProtectionKeychain as String: true,
            kSecUseAuthenticationContext as String: authentication,
        ]
    }

    private func lookup(_ base: [String: Any]) -> Item {
        var request = base
        request[kSecMatchLimit as String] = kSecMatchLimitOne
        request[kSecReturnAttributes as String] = true
        request[kSecReturnData as String] = true
        let (status, row) = access.copy(request)
        if status == errSecItemNotFound {
            return .absent
        }
        guard status == errSecSuccess, let row,
              row[kSecAttrService as String] as? String == Self.service,
              row[kSecAttrAccount as String] as? String == Self.account,
              row[kSecAttrAccessGroup as String] as? String == accessGroup,
              row[kSecAttrAccessible as String] as? String == kSecAttrAccessibleWhenUnlockedThisDeviceOnly as String,
              let data = row[kSecValueData as String] as? Data, (1 ... 512).contains(data.count),
              let envelope = try? JSONDecoder().decode(Envelope.self, from: data),
              envelope.version == 1,
              envelope.key.count == 32,
              envelope.binding.enrollmentDigest.count == 32,
              envelope.binding.selectedDigest.count == 32,
              Issuer.Selection.isGeneration(envelope.binding.deviceGeneration)
        else { return .denied }
        if let sync = row[kSecAttrSynchronizable as String] {
            guard let bit = sync as? NSNumber, CFGetTypeID(bit) == CFBooleanGetTypeID(), !bit.boolValue
            else { return .denied }
        }
        return .found(envelope)
    }
}
