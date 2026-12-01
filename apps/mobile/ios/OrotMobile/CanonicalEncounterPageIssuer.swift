import CryptoKit
import Foundation
import OpenAIProvider

@MainActor
protocol CanonicalEncounterPageReading: AnyObject {
    var isOpen: Bool { get }
    func withPage(source: String, offset: Int, inspect: ([String: Any]) -> Bool) -> Bool
}

/// A claim becomes a permit only after the selected canonical rows, the
/// Settings grant and the device account describe the very same outgoing page.
@MainActor
final class CanonicalEncounterPageIssuer {
    private let store: any CanonicalEncounterPageReading
    private let settings: (String, String, String) -> SelectedEncounterSettingsWitness?
    private let protection: () -> String?

    init(
        store: any CanonicalEncounterPageReading,
        settings: @escaping (String, String, String) -> SelectedEncounterSettingsWitness?,
        protection: @escaping () -> String?,
    ) {
        self.store = store
        self.settings = settings
        self.protection = protection
    }

    func issue(_ claim: SelectedEncounterPageClaim) -> ProtectedPlanPageOwner.Permit? {
        guard let source = String(data: claim.source, encoding: .utf8),
              let account = String(data: claim.account, encoding: .utf8),
              let model = String(data: claim.model, encoding: .utf8),
              let offset = Self.pageOffset(claim.operation),
              let generation = protection()
        else { return nil }

        /// Each read holds a short SQLite writer reservation on the original
        /// primary. No async callback or network work runs under that fence.
        func withBinding(_ use: (ProtectedPlanPageOwner.Binding, () -> Bool) -> Bool) -> Bool {
            guard protection() == generation else { return false }
            return store.withPage(source: source, offset: offset) { snapshot in
                guard let recording = snapshot["source"] as? String,
                      let raw = snapshot["segments"] as? [String],
                      let changes = snapshot["changes"] as? NSNumber,
                      let dataVersion = snapshot["dataVersion"] as? String,
                      let grant = snapshot["grant"] as? String,
                      SelectedEncounterPageWire.matches(claim, source: source, raws: raw),
                      let observedSettings = settings(grant, account, model),
                      protection() == generation, store.isOpen
                else { return false }

                // A change on the primary or another SQLite connection
                // invalidates the prepared page even if its rows still match.
                let version = ([recording, changes.stringValue, dataVersion] + raw).joined(separator: "\0")
                let revision = Data(SHA256.hash(data: Data(version.utf8)))
                return use(.init(
                    operation: claim.operation, source: claim.source, recordingRevision: revision,
                    revisions: claim.revisions, account: claim.account, subject: observedSettings.subject,
                    model: claim.model, credentialEpoch: observedSettings.credential, consentEpoch: observedSettings.settings,
                    protection: generation, roles: claim.roles,
                )) {
                    settings(grant, account, model) == observedSettings
                }
            }
        }

        var fenced: (binding: ProtectedPlanPageOwner.Binding, settingsCurrent: () -> Bool)?
        func current() -> ProtectedPlanPageOwner.Binding? {
            if let fenced {
                // Keychain has its own writer. Read selection and both
                // generations again at native resume while SQL stays fenced.
                return protection() == generation && store.isOpen && fenced.settingsCurrent() ? fenced.binding : nil
            }
            var observed: ProtectedPlanPageOwner.Binding?
            guard withBinding({ binding, _ in observed = binding; return true }) else { return nil }
            return observed
        }

        guard let binding = current() else { return nil }
        return .init(
            binding: binding,
            deadline: ContinuousClock.now.advanced(by: .seconds(30)),
            current: current,
            dispatchFence: { expected, start in
                withBinding { actual, settingsCurrent in
                    guard actual == expected else { return false }
                    return withoutActuallyEscaping(settingsCurrent) { scopedSettings in
                        fenced = (actual, scopedSettings)
                        defer { fenced = nil }
                        return start()
                    }
                }
            },
        )
    }

    private static func pageOffset(_ operation: Data) -> Int? {
        guard let operation = String(data: operation, encoding: .utf8),
              let match = operation.range(of: #"^encounter-remote-long-[0-9a-f]{32}:page:"#,
                                          options: .regularExpression),
              match.lowerBound == operation.startIndex,
              let index = Int(operation[match.upperBound...]), index >= 0, index <= Int.max / 8,
              operation[match.upperBound...] == String(index)
        else { return nil }
        return index * 8
    }
}
