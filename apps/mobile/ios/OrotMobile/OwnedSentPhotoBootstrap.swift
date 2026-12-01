import Foundation

/// Final assembly for the app's photo path. The native runtime must supply
/// the authenticated mount-to-session mapping and sealed Settings review.
/// Until both exist, the bridge and picker remain uninstalled.
@MainActor
enum OwnedSentPhotoBootstrap {
    typealias Composition = OwnedSentPhotoCanonicalComposition

    struct MountedEnrollment {
        let route: UUID
        let sessionID: String
        let version: Int64
        let generation: Int64
        let account: String
        let enrollment: OwnedSentPhotoCanonicalOwner.Enrollment
        let current: @Sendable () -> Bool
        let observeWorkerLoss: (@escaping @Sendable () -> Void) -> () -> Void
        let observeDisplayLoss: (@escaping @MainActor () -> Void) -> () -> Void
        let admitsDisplay: @Sendable (String) -> Bool
    }

    static func install(
        registry: Any,
        displayModule: OwnedColdPhotoDisplayModule,
        pickerModule: MedicalDocumentImportModule,
        runtimeCurrent: @escaping @Sendable () -> Bool,
        // This native lock also orders logical route and enrollment retirement.
        commitGate: @escaping (@escaping () -> Bool) -> Bool,
        mountedEnrollment: @escaping @MainActor (UUID) -> MountedEnrollment?,
    ) async -> Bool {
        guard runtimeCurrent(),
              let canonical = OrotCanonicalOwnedSentPhotoConnection(moduleRegistry: registry, commitGate: commitGate)
        else { return false }
        let primary = OwnedSentPhotoPrimaryDatabase(connection: canonical)
        guard await Task.detached(operation: { primary.installSchema(current: runtimeCurrent) }).value,
              !Task.isCancelled, runtimeCurrent(), canonical.isOpen
        else { return false }

        func capture(_ route: UUID) -> Composition.Session? {
            let routeOwner = ConversationPhotoRouteOwner.shared
            guard runtimeCurrent(), canonical.isOpen, let mount = routeOwner.captureMountedSession(for: route),
                  let proof = mountedEnrollment(route), proof.route == route,
                  proof.sessionID == mount.hint.id, proof.version == mount.hint.version,
                  canonical.verifiedGeneration(session: mount.hint.id, version: mount.hint.version)?.int64Value ==
                  proof.generation, routeOwner.isCurrent(mount), proof.current(), proof.enrollment.current()
            else { return nil }
            let deviceGeneration = proof.enrollment.binding.deviceGeneration
            let session = proof.sessionID
            let version = proof.version
            let generation = proof.generation
            let mountedCurrent = proof.current
            let current: @Sendable () -> Bool = {
                runtimeCurrent() && routeOwner.isCurrent(mount) && mountedCurrent()
            }
            return .init(
                id: session, version: version, generation: generation, account: proof.account,
                enrollment: proof.enrollment, connection: primary.makeConnection(enrollment: deviceGeneration),
                current: current, observeWorkerLoss: { notify in
                    let stopRoute = routeOwner.observeLoss(of: mount, notify: notify)
                    let stopProof = proof.observeWorkerLoss(notify)
                    return { stopRoute(); stopProof() }
                }, observeDisplayLoss: { notify in
                    let stopRoute = routeOwner.observeLoss(of: mount) { MainActor.assumeIsolated { notify() } }
                    let stopProof = proof.observeDisplayLoss(notify)
                    return { stopRoute(); stopProof() }
                },
                admitsDisplay: proof.admitsDisplay,
                committedGroup: { reply in
                    guard current() else { return nil }
                    let committed = await Task.detached {
                        primary.committed(reply: reply, enrollment: deviceGeneration)
                    }.value
                    guard current(), let committed, committed.sessionID == session,
                          committed.sessionVersion == version, committed.generation == generation
                    else { return nil }
                    return committed
                },
            )
        }
        let owner = Composition.make(capture: {
            capture(ConversationPhotoRouteOwner.shared.captureLogicalGeneration())
        }, display: { route in capture(route) })
        displayModule.installCanonicalOwner(owner, picker: pickerModule)
        return true
    }
}
