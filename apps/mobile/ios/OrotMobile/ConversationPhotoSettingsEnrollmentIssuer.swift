import Darwin
import Foundation

/// A one-use native Settings review. SQL success deliberately does not grant
/// photo access: the device item stays suspended until a separate final seal.
@MainActor
final class ConversationPhotoSettingsEnrollmentIssuer {
    struct Target: Equatable, Sendable {
        let issuedClientID: String
        let modelID: String
        let recipient: String

        var providerID: String {
            "chatgpt-plan:\(issuedClientID):\(modelID)"
        }
    }

    struct Primary: Equatable, Sendable {
        let connection: UUID
        let runtime: UUID
        let protectionEpoch: UUID
        let selectionEpoch: UInt64

        func sameProtectedOwner(as other: Self) -> Bool {
            connection == other.connection && runtime == other.runtime &&
                protectionEpoch == other.protectionEpoch
        }
    }

    struct Selection: Equatable, Sendable {
        let providerID: String
        let modelID: String
        let authorityGeneration: String
        let credentialEpoch: String

        func key(for target: Target) -> String? {
            let values = [providerID, modelID, target.recipient, authorityGeneration, credentialEpoch]
            guard providerID == target.providerID, modelID == target.modelID,
                  Self.isGeneration(authorityGeneration), Self.isGeneration(credentialEpoch),
                  values.allSatisfy({
                      !$0.isEmpty && $0.utf8.count <= 512 && !$0.contains("\0") &&
                          $0.trimmingCharacters(in: .whitespacesAndNewlines) == $0
                  }),
                  let bytes = try? JSONSerialization.data(withJSONObject: values, options: [.withoutEscapingSlashes])
            else { return nil }
            return String(data: bytes, encoding: .utf8)
        }

        static func isGeneration(_ value: String) -> Bool {
            value.utf8.count == 64 && value.utf8.allSatisfy { (48 ... 57).contains($0) || (97 ... 102).contains($0) }
        }
    }

    enum SQLResult: Equatable, Sendable { case committed, denied, unknown }
    enum ReviewKind { case modelSelection, localPhotoRetention }

    struct Candidate: Equatable, Sendable {
        let activationID: String
        let selectionKey: String
        let deviceGeneration: String
        let primary: Primary
    }

    struct PendingSeal: Equatable, Sendable {
        let candidate: Candidate
        let selected: Selection
    }

    struct Ports {
        /// Must be bound to the current iOS module and exact primary pointer.
        let currentPrimary: () -> Primary?
        let readSelected: () async -> Selection?
        let suspendDeviceGeneration: (String) async -> Bool
        let confirmsSuspended: (String) async -> Bool
        /// Exact native op consumes the reviewed marker + pairs the generation.
        let consumeReviewedMarker: (Candidate) async -> SQLResult
        let mintDeviceGeneration: () -> String?
    }

    /// Only the actual mounted native Settings review can supply this lease.
    /// The observer must synchronously retire on route, protected-window or
    /// protection loss, even if the same view is current again later.
    struct ReviewOwner {
        let isCurrent: @MainActor () -> Bool
        let observeLoss: (@escaping @MainActor () -> Void) -> () -> Void
    }

    final class Prepared {
        fileprivate let target: Target
        fileprivate let primary: Primary
        fileprivate let current: @MainActor () -> Bool
        fileprivate let begun: UInt64
        fileprivate let kind: ReviewKind
        fileprivate var stopObserving: (() -> Void)?

        fileprivate init(target: Target, primary: Primary, current: @escaping @MainActor () -> Bool,
                         begun: UInt64, kind: ReviewKind) {
            self.target = target
            self.primary = primary
            self.current = current
            self.begun = begun
            self.kind = kind
        }
    }

    private static var deviceWriter: ObjectIdentifier?
    private let ports: Ports
    private let continuousTicks: () -> UInt64

    /// Darwin continuous time advances across sleep and is available at 15.1.
    /// Convert elapsed ticks by the native timebase, not wall-clock time.
    static func elapsedWithinReview(begun: UInt64, now: UInt64, numerator: UInt32, denominator: UInt32) -> Bool {
        guard now >= begun, numerator > 0, denominator > 0 else { return false }
        let product = (now - begun).multipliedFullWidth(by: UInt64(numerator))
        let threshold = UInt64(300_000_000_000).multipliedFullWidth(by: UInt64(denominator))
        return product.high < threshold.high || (product.high == threshold.high && product.low < threshold.low)
    }

    private static let nativeTimebase: mach_timebase_info_data_t = {
        var timebase = mach_timebase_info_data_t()
        guard mach_timebase_info(&timebase) == KERN_SUCCESS else { return .init() }
        return timebase
    }()

    private let timebase: mach_timebase_info_data_t
    private var open: Prepared?
    private var settling = false

    init(ports: Ports) {
        self.ports = ports
        continuousTicks = mach_continuous_time
        timebase = Self.nativeTimebase
    }

    #if OROT_TESTS
        init(ports: Ports, continuousTicks: @escaping () -> UInt64, numerator: UInt32, denominator: UInt32) {
            self.ports = ports
            self.continuousTicks = continuousTicks
            timebase = .init(numer: numerator, denom: denominator)
        }
    #endif

    /// Captured on the actual reviewed Settings owner before showing disclosure.
    /// Nothing is read/written in Keychain here and no persisted marker is resumed.
    func prepare(target: Target, owner: ReviewOwner, kind: ReviewKind = .modelSelection) -> Prepared? {
        guard !settling, owner.isCurrent(), !Task.isCancelled, timebase.numer > 0, timebase.denom > 0,
              (1 ... 128).contains(target.issuedClientID.utf8.count),
              (1 ... 256).contains(target.modelID.utf8.count),
              (1 ... 128).contains(target.recipient.utf8.count),
              let origin = ports.currentPrimary(), origin.selectionEpoch != 0
        else { return nil }
        if let prior = open {
            retire(prior)
        }
        let prepared = Prepared(target: target, primary: origin, current: owner.isCurrent,
                                begun: continuousTicks(), kind: kind)
        open = prepared
        let stop = owner.observeLoss { [weak self, weak prepared] in
            if let prepared {
                self?.retire(prepared)
            }
        }
        guard open === prepared else { stop(); return nil }
        prepared.stopObserving = stop
        guard current(prepared, origin) else { retire(prepared); return nil }
        return prepared
    }

    func retire(_ prepared: Prepared) {
        guard open === prepared else { return }
        open = nil
        let stop = prepared.stopObserving
        prepared.stopObserving = nil
        stop?()
    }

    /// Called only when the native review owner receives the actual settled
    /// app Settings receipt. No caller nomination can replace native reproof.
    func consume(_ prepared: Prepared, settledActivationID: String) async -> PendingSeal? {
        await settle(prepared, kind: .modelSelection, activation: { settledActivationID },
                     persist: ports.consumeReviewedMarker)
    }

    /// The native Settings confirmation calls this on its one-use prepared
    /// review. The activation reader proves the current v4 send receipt; the
    /// writer must instead commit the separate local retention enrollment.
    func consumeLocalOptIn(
        _ prepared: Prepared, currentSendActivation: () async -> String?,
        persistLocalApproval: (Candidate) async -> SQLResult,
    ) async -> PendingSeal? {
        await settle(prepared, kind: .localPhotoRetention, activation: currentSendActivation,
                     persist: persistLocalApproval)
    }

    private func settle(
        _ prepared: Prepared, kind: ReviewKind, activation: () async -> String?,
        persist: (Candidate) async -> SQLResult,
    ) async -> PendingSeal? {
        guard open === prepared, prepared.kind == kind, !settling else { return nil }
        guard Self.deviceWriter == nil else { retire(prepared); return nil }
        let writer = ObjectIdentifier(self)
        Self.deviceWriter = writer
        settling = true
        defer {
            retire(prepared)
            settling = false
            if Self.deviceWriter == writer {
                Self.deviceWriter = nil
            }
        }
        guard let settled = ports.currentPrimary(), settled.sameProtectedOwner(as: prepared.primary),
              (kind == .modelSelection
                  ? settled.selectionEpoch > prepared.primary.selectionEpoch
                  : settled == prepared.primary),
              current(prepared, settled), let settledActivationID = await activation(),
              current(prepared, settled)
        else { return nil }
        guard let selected = await ports.readSelected(),
              current(prepared, settled),
              let key = selected.key(for: prepared.target),
              [selected.authorityGeneration + "-model", selected.authorityGeneration + "-conversation-model"]
              .contains(settledActivationID),
              let generation = ports.mintDeviceGeneration(), Selection.isGeneration(generation)
        else { return nil }
        let candidate = Candidate(activationID: settledActivationID, selectionKey: key,
                                  deviceGeneration: generation, primary: settled)
        guard await ports.suspendDeviceGeneration(generation), current(prepared, settled),
              await ports.confirmsSuspended(generation), current(prepared, settled),
              await ports.readSelected() == selected, current(prepared, settled)
        else { return nil }
        guard await persist(candidate) == .committed,
              current(prepared, settled),
              await ports.readSelected() == selected, current(prepared, settled),
              await ports.confirmsSuspended(generation), current(prepared, settled)
        else { return nil }
        // Pending seal is not a media permission. Activation is fail-closed.
        return PendingSeal(candidate: candidate, selected: selected)
    }

    private func current(_ prepared: Prepared, _ expected: Primary) -> Bool {
        open === prepared && !Task.isCancelled && prepared.current() &&
            Self.elapsedWithinReview(begun: prepared.begun, now: continuousTicks(),
                                     numerator: timebase.numer, denominator: timebase.denom) &&
            ports.currentPrimary() == expected
    }
}
