import Darwin
import Foundation

/// Native-only half of the committed official MedGemma ordinary-text path.
/// No provider identifier, permission bit, install status, or receipt enters from RN.
/// This class is not an owner until the existing native selection commit and
/// retirement endpoints are attached. Do not instantiate it as a process global.
final class LocalMedGemmaOrdinarySelectionOwner: @unchecked Sendable {
    final class Mutation: Sendable {
        fileprivate init() {}
    }

    final class Request: Sendable {
        fileprivate let selection: Mutation
        fileprivate let originalLease: ConversationShortLeaseWitness

        fileprivate init(selection: Mutation, originalLease: ConversationShortLeaseWitness) {
            self.selection = selection
            self.originalLease = originalLease
        }
    }

    private final class Use {
        weak var originalLease: ConversationShortLeaseWitness?
        weak var request: Request?

        init(_ originalLease: ConversationShortLeaseWitness, active request: Request?) {
            self.originalLease = originalLease
            self.request = request
        }
    }

    private let lock = NSLock()
    private var pending: Mutation?
    private var selected: Mutation?
    private var uses: [ObjectIdentifier: Use] = [:]

    /// Call at the beginning of the actual native user selection transaction
    /// for the exact official local model. Never call from a readiness render.
    func beginOfficialLocalSelection() -> Mutation {
        lock.withLock {
            retireSelectionLocked()
            let mutation = Mutation()
            pending = mutation
            return mutation
        }
    }

    /// The actual native commit completion calls this, not an RN callback.
    /// Returns whether that exact mutation was still current, even if the save failed.
    /// Late/duplicate completion cannot resurrect a retired selection.
    @discardableResult
    func finishOfficialLocalSelection(_ mutation: Mutation, committed: Bool) -> Bool {
        lock.withLock {
            guard pending === mutation else { return false }
            pending = nil
            if committed {
                selected = mutation
            }
            return true
        }
    }

    /// Any other model selection, account/owner replacement, or protection loss
    /// enters here before the existing mutation or protected-window retirement.
    func revokeSelection() {
        lock.withLock { retireSelectionLocked() }
    }

    /// Native ordinary request owner passes its original short lease, never
    /// a lease recovered by a request-id string or rearmed after expiry.
    func claim(_ originalLease: ConversationShortLeaseWitness) -> Request? {
        var result: Request?
        _ = originalLease.publishWhileCurrent {
            lock.withLock {
                uses = uses.filter { $0.value.originalLease != nil }
                let key = ObjectIdentifier(originalLease)
                guard let selected, uses[key] == nil else { return false }
                let request = Request(selection: selected, originalLease: originalLease)
                uses[key] = Use(originalLease, active: request)
                result = request
                return true
            }
        }
        return result
    }

    /// Recheck before model-vault acquisition and each V2 entry/delivery.
    func isCurrent(_ request: Request) -> Bool {
        request.originalLease.publishWhileCurrent {
            lock.withLock { currentLocked(request) }
        }
    }

    /// Call synchronously on Stop, before asynchronous worker cancellation.
    /// Same lease remains spent even if the caller repeats the request.
    func retire(_ request: Request) {
        lock.withLock {
            let key = ObjectIdentifier(request.originalLease)
            guard uses[key]?.request === request else { return }
            uses[key] = Use(request.originalLease, active: nil)
        }
    }

    /// Terminal-only native receiver. Do not reenter this owner or perform
    /// asynchronous publication from the callback.
    @MainActor
    func deliver(_ request: Request, _ receive: () -> Void) -> Bool {
        request.originalLease.publishWhileCurrent {
            lock.withLock {
                guard currentLocked(request) else { return false }
                uses[ObjectIdentifier(request.originalLease)] = Use(request.originalLease, active: nil)
                receive()
                return true
            }
        }
    }

    private func currentLocked(_ request: Request) -> Bool {
        selected === request.selection &&
            uses[ObjectIdentifier(request.originalLease)]?.request === request
    }

    private func retireSelectionLocked() {
        pending = nil
        selected = nil
        uses = uses.reduce(into: [:]) { kept, entry in
            if let lease = entry.value.originalLease {
                kept[entry.key] = Use(lease, active: nil)
            }
        }
    }
}

#if !OROT_LITERT_TYPED_PRODUCT_ADMISSION || OROT_LITERT_ORDINARY_TURN_OWNER || OROT_LITERT_SIGNED_ORDINARY_OWNER
    /// A protected marker can veto stock fallback; it never restores a lease.
    enum LocalMedGemmaOrdinaryIntentMarker {
        private static func url() throws -> URL {
            try FileManager.default.url(
                for: .applicationSupportDirectory, in: .userDomainMask,
                appropriateFor: nil, create: false,
            ).appendingPathComponent("OrotMedGemmaOrdinarySelection.v1")
        }

        private static func isMissing(_ error: Error) -> Bool {
            let error = error as NSError
            return error.domain == NSCocoaErrorDomain &&
                (error.code == NSFileNoSuchFileError || error.code == NSFileReadNoSuchFileError)
        }

        static var isAbsent: Bool {
            do {
                _ = try FileManager.default.attributesOfItem(atPath: url().path)
                return false
            } catch {
                return isMissing(error)
            }
        }

        static func clear() -> Bool {
            do {
                let marker = try url()
                return marker.withUnsafeFileSystemRepresentation { path in
                    guard let path else { return false }
                    return unlink(path) == 0 || errno == ENOENT
                }
            } catch {
                return isMissing(error)
            }
        }

        static func persist() -> Bool {
            do {
                let marker = try url()
                let expected = Data("official-medgemma-ordinary-v1\n".utf8)
                try expected.write(to: marker, options: [.atomic, .completeFileProtection])
                return try Data(contentsOf: marker) == expected
            } catch {
                return false
            }
        }
    }
#endif

#if (OROT_LITERT_PRODUCT_SETUP && OROT_LITERT_PAIRED_CPU_V2_LINKED && OROT_LITERT_ORDINARY_TURN_OWNER) || (OROT_LITERT_SIGNED_ORDINARY_OWNER && OROT_LITERT_SIGNED_PRODUCT_SETUP && OROT_LITERT_LLGUIDANCE_SIGNED_ATTESTATION)
    import React
    import UIKit

    extension ConversationExecutionModule {
        /// Presentation only. It cannot issue a lease or clear the marker.
        /// The extra setter is not part of every legacy verified-stop image.
        /// Never advertise it without the same app-bundle receipt and owned image.
        static var ordinaryToolCallsVerified: Bool {
            LocalMedGemmaOrdinaryRuntime.ordinaryLinkageVerified && OrotHasVerifiedLocalMedGemmaToolFrames()
        }

        /// A capability observation does not grant a turn. The open response
        /// repeats it under the exact freshly captured native lease.
        @MainActor
        @objc(ordinaryLocalToolCallsAvailable:rejecter:)
        func ordinaryLocalToolCallsAvailable(
            _ resolve: RCTPromiseResolveBlock, reject _: RCTPromiseRejectBlock,
        ) {
            guard let (window, sceneSelection) = ordinarySceneSelection(),
                  sceneSelection.committedOwner(in: window) != nil
            else { resolve(false); return }
            resolve(Self.ordinaryToolCallsVerified)
        }

        @MainActor
        @objc(ordinaryStockFallbackAllowed:rejecter:)
        func ordinaryStockFallbackAllowed(_ resolve: RCTPromiseResolveBlock, reject _: RCTPromiseRejectBlock) {
            let available: Bool = if let (window, sceneSelection) = ordinarySceneSelection(),
                                     LocalMedGemmaOrdinarySceneSelection.current(in: window) === sceneSelection
            {
                !sceneSelection.hadChoice && Self.ordinaryStockFallbackIsAvailable
            } else {
                false
            }
            resolve(available)
        }

        @MainActor
        static var ordinaryStockFallbackIsAvailable: Bool {
            UIApplication.shared.isProtectedDataAvailable && LocalMedGemmaOrdinaryIntentMarker.isAbsent
        }
    }
#endif

/// Reuses the execution emitter for a presentation-only, negative signal.
func observeOrdinaryLocalChoicePresentation(
    _ center: NotificationCenter, invalidate: @escaping @Sendable () -> Void,
) -> [NSObjectProtocol] {
    #if (OROT_LITERT_PRODUCT_SETUP && OROT_LITERT_PAIRED_CPU_V2_LINKED && OROT_LITERT_ORDINARY_TURN_OWNER) || (OROT_LITERT_SIGNED_ORDINARY_OWNER && OROT_LITERT_SIGNED_PRODUCT_SETUP && OROT_LITERT_LLGUIDANCE_SIGNED_ATTESTATION)
        let changed = MainActor.assumeIsolated { LocalMedGemmaOrdinarySceneSelection.presentationChanged }
        return [center.addObserver(forName: changed, object: nil, queue: .main) { notification in
            guard let selection = notification.object as? LocalMedGemmaOrdinarySceneSelection else { return }
            MainActor.assumeIsolated {
                guard let window = (UIApplication.shared.delegate as? AppDelegate)?.window,
                      selection.committedOwner(in: window) != nil
                else { return }
                invalidate()
            }
        }]
    #else
        return []
    #endif
}
