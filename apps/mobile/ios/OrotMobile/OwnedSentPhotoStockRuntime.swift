import Foundation
import OpenAIProvider
import UIKit

/// Per React runtime. The same canonical owner is used to seal the Settings
/// decision, install the picker, and reopen ordered groups.
@MainActor
final class OwnedSentPhotoStockRuntime {
    private typealias Issuer = ConversationPhotoSettingsEnrollmentIssuer
    private let canonical: OrotCanonicalOwnedSentPhotoConnection
    private let metadata: ConversationPhotoSettingsDeviceMetadata
    private let device: ConversationPhotoDeviceSeal
    private let gate: OwnedPhotoStockGate
    private let primary: OwnedSentPhotoPrimaryDatabase
    private let runtimeID = UUID()
    private let connectionID = UUID()
    private let credentials: KeychainChatGPTCredentialStore = {
        #if OROT_TESTS && targetEnvironment(simulator)
            // The offline transport owns the synthetic account in a separate Keychain service.
            if OwnedSentPhotoTransportFixture.requested {
                return OwnedSentPhotoTransportFixture.credentials
            }
        #endif
        return KeychainChatGPTCredentialStore()
    }()

    private weak var display: OwnedColdPhotoDisplayModule?
    private weak var picker: MedicalDocumentImportModule?
    private var reviewing = false
    private var installedEpoch: UUID?
    private var installing = false

    private struct Selection: Sendable {
        let selected: Issuer.Selection
        let target: Issuer.Target
        let key: String
        let subject: String
    }

    init?(registry: Any, display: OwnedColdPhotoDisplayModule, gate: OwnedPhotoStockGate) {
        guard let canonical = OrotCanonicalOwnedSentPhotoConnection(moduleRegistry: registry, commitGate: { finalize in
            gate.whileStable {
                ConversationPhotoRouteOwner.shared.whileRouteStable {
                    OwnedPhotoSettingsAnchor.whileStable(finalize)
                }
            }
        }), let picker = OrotCanonicalOwnedSentPhotoConnection.photoPicker(registry: registry) as? MedicalDocumentImportModule,
        let metadata = ConversationPhotoSettingsDeviceMetadata.appTarget(),
        let device = ConversationPhotoDeviceSeal.appTarget()
        else { return nil }
        self.canonical = canonical
        self.metadata = metadata
        self.device = device
        self.gate = gate
        primary = .init(connection: canonical)
        self.display = display
        self.picker = picker
    }

    var isOpen: Bool {
        canonical.isOpen
    }

    private func currentSelection() -> Selection? {
        guard let selected = metadata.readSelected(),
              selected.modelID == "gpt-6.2-sol" || selected.modelID == "gpt-6.2-astra"
        else { return nil }
        let prefix = "chatgpt-plan:"
        let suffix = ":" + selected.modelID
        guard selected.providerID.hasPrefix(prefix), selected.providerID.hasSuffix(suffix),
              selected.providerID.count > prefix.count + suffix.count
        else { return nil }
        let account = String(selected.providerID.dropFirst(prefix.count).dropLast(suffix.count))
        let target = Issuer.Target(issuedClientID: account, modelID: selected.modelID, recipient: "선택한 ChatGPT 계정")
        guard let key = selected.key(for: target),
              let stored = try? credentials.loadAccount(issuedClientID: account), stored.issuedClientID == account,
              stored.hasDirectPlanAccess, !stored.subject.isEmpty
        else { return nil }
        return .init(selected: selected, target: target, key: key, subject: stored.subject)
    }

    private func activeBinding(_ selection: Selection) -> ConversationPhotoDeviceSeal.Binding? {
        guard gate.admitsEnrollment(), let generation = canonical.photoEnrollment(selectionKey: selection.key),
              let activation = canonical.verifiedPhotoSendActivation(selectionKey: selection.key),
              let binding = ConversationPhotoDeviceSeal.Binding(
                  generation: generation, selectionKey: selection.key, activationID: activation, selected: selection.selected,
              ),
              device.withAuthentication(binding, selected: selection.selected,
                                        currentPair: { gate.admitsEnrollment() }, use: { _ in true }) == true
        else { return nil }
        return binding
    }

    func settingsState(token: String) async -> String {
        guard OwnedPhotoSettingsAnchor.current(token) != nil else { return "unavailable" }
        resumeCleanup()
        guard let selection = currentSelection(),
              canonical.verifiedPhotoSendActivation(selectionKey: selection.key) != nil else { return "ineligible" }
        guard activeBinding(selection) != nil else { return "off" }
        await installIfNeeded()
        guard OwnedPhotoSettingsAnchor.current(token) != nil, installedEpoch == gate.capture(),
              activeBinding(selection) != nil else { return "unavailable" }
        return "on"
    }

    func confirm(token: String, complete: @escaping @MainActor (Bool) -> Void) async {
        guard !reviewing, let anchor = OwnedPhotoSettingsAnchor.current(token),
              let presenter = anchor.presenter(), let selection = currentSelection(), activeBinding(selection) == nil,
              canonical.verifiedPhotoSendActivation(selectionKey: selection.key) != nil
        else { complete(false); return }
        let epoch = gate.capture()
        let exactOwner: @MainActor () -> Issuer.Primary? = { [weak self] in
            guard let self, canonical.isOpen, gate.isCurrent(epoch), let live = currentSelection(),
                  live.key == selection.key, live.subject == selection.subject,
                  let app = UIApplication.shared.delegate as? AppDelegate,
                  let protection = app.currentEncounterProtectionGeneration(in: .shared),
                  let protectionEpoch = UUID(uuidString: protection) else { return nil }
            return .init(connection: connectionID, runtime: runtimeID, protectionEpoch: protectionEpoch, selectionEpoch: 1)
        }
        guard let issuer = Issuer.appSettingsOwner(currentPrimary: exactOwner, consumeReviewedMarker: { _ in .denied })
        else { complete(false); return }
        reviewing = true
        let metadata = metadata
        let gate = gate
        let mayReview: @Sendable () -> Bool = {
            gate.isCurrent(epoch) && OwnedPhotoSettingsAnchor.isCurrentToken(token) && metadata.readSelected() == selection.selected
        }
        guard await Task.detached(operation: { [primary] in primary.installSchema(current: mayReview) }).value,
              OwnedPhotoSettingsAnchor.current(token) === anchor, exactOwner() != nil
        else {
            reviewing = false
            complete(false)
            return
        }
        ConversationPhotoMountedReviewOwner.confirmLocalRetention(
            view: anchor, presenter: presenter, route: anchor.reviewOwner(token: token),
            issuer: issuer, target: selection.target, seal: device,
            readSendActivation: { [weak self] in self?.canonical.verifiedPhotoSendActivation(selectionKey: selection.key) },
            persistApproval: { [weak self] candidate in
                guard let self, candidate.selectionKey == selection.key, exactOwner() == candidate.primary else { return .denied }
                let saved = canonical.persistEnrollment(
                    selectionKey: candidate.selectionKey, activation: candidate.activationID,
                    generation: candidate.deviceGeneration,
                ) {
                    gate.isCurrent(epoch) && OwnedPhotoSettingsAnchor.isCurrentToken(token) &&
                        metadata.readSelected() == selection.selected && metadata.isSuspended(candidate.deviceGeneration)
                }
                return saved ? .committed : .denied
            },
            complete: { [weak self] approved in
                guard let self else { complete(false); return }
                reviewing = false
                if approved {
                    gate.enableEnrollment()
                }
                Task { @MainActor in
                    if approved {
                        await self.installIfNeeded()
                    }
                    complete(approved && self.installedEpoch == self.gate.capture() && self.activeBinding(selection) != nil)
                }
            },
        )
    }

    func invalidate() {
        gate.invalidate()
        installedEpoch = nil
        display?.retireCanonicalOwner()
    }

    func installIfNeeded() async {
        let epoch = gate.capture()
        guard installedEpoch != epoch, !installing, let display, let picker, let selection = currentSelection(),
              activeBinding(selection) != nil else { return }
        installing = true
        defer { installing = false }
        let current: @Sendable () -> Bool = { [gate] in gate.isCurrent(epoch) }
        if await OwnedSentPhotoBootstrap.install(
            canonical: canonical, displayModule: display, pickerModule: picker, runtimeCurrent: current,
            mountedEnrollment: { [weak self] route in self?.mountedEnrollment(route: route, epoch: epoch) },
        ) {
            installedEpoch = epoch
        }
        resumeCleanup()
    }

    private func mountedEnrollment(route: UUID, epoch: UUID) -> OwnedSentPhotoBootstrap.MountedEnrollment? {
        guard gate.isCurrent(epoch), let mount = ConversationPhotoRouteOwner.shared.captureMountedSession(for: route),
              let selection = currentSelection(), let binding = activeBinding(selection),
              let generation = canonical.verifiedGeneration(session: mount.hint.id, version: mount.hint.version)?.int64Value,
              let replies = canonical.photoMembers(session: mount.hint.id, version: mount.hint.version,
                                                   generation: generation, enrollment: binding.deviceGeneration)
        else { return nil }
        let membership = Set(replies)
        let selected = selection.selected
        let account = selection.target.issuedClientID
        let subject = selection.subject
        let current: @Sendable () -> Bool = { [gate, metadata, credentials] in
            guard gate.isCurrent(epoch), metadata.isSuspended(binding.deviceGeneration), metadata.readSelected() == selected,
                  let signed = try? credentials.loadAccount(issuedClientID: account),
                  signed.hasDirectPlanAccess, signed.subject == subject else { return false }
            return gate.isCurrent(epoch)
        }
        guard current() else { return nil }
        return .init(
            route: route, sessionID: mount.hint.id, version: mount.hint.version, generation: generation, account: account,
            enrollment: .init(device: device, binding: binding, selected: selected, current: current),
            current: current, observeWorkerLoss: { [gate] notify in gate.observe(epoch, notify: notify) },
            observeDisplayLoss: { [gate] notify in
                gate.observe(epoch) { MainActor.assumeIsolated { notify() } }
            }, admitsDisplay: { membership.contains($0) },
        )
    }

    func resumeCleanup() {
        let retired = metadata.retiredRetentionGeneration()
        let epoch = gate.capture()
        let stillRetired: @Sendable () -> Bool = { [gate, metadata] in
            gate.isCurrent(epoch) && (retired == nil || metadata.retiredRetentionGeneration() == retired)
        }
        if let retired {
            _ = canonical.revokeEnrollment(generation: retired, current: stillRetired)
        }
        Task.detached { [primary] in
            for _ in 0 ..< 24 {
                let now = Int64(Date().timeIntervalSince1970 * 1000)
                if !primary.cleanupNext(now: now, revokedEnrollment: retired, current: stillRetired) {
                    return
                }
            }
        }
    }
}
