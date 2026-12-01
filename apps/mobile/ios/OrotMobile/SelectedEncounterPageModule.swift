import Foundation
import React

/// The dedicated V1 bridge is scoped to the originating React runtime.
/// Only the native canonical bootstrap may attach this runtime's issuer.
@objc(OrotSelectedEncounterPageOwner)
final class SelectedEncounterPageModule: RCTEventEmitter {
    @MainActor private var session: SelectedEncounterPageSession?
    @MainActor private var retired = false

    override static func requiresMainQueueSetup() -> Bool {
        true
    }

    override var methodQueue: DispatchQueue! {
        DispatchQueue.main
    }

    override func supportedEvents() -> [String]! {
        []
    }

    override func constantsToExport() -> [AnyHashable: Any]! {
        ["supportsSelectedEncounterPageOwnerV1": true]
    }

    @MainActor
    func install(_ owner: SelectedEncounterPageSession) -> Bool {
        guard !retired, session == nil else { return false }
        session = owner
        return true
    }

    @objc(hasSelectedEncounterPageIssuer:rejecter:)
    func hasSelectedEncounterPageIssuer(_ resolve: RCTPromiseResolveBlock, rejecter _: RCTPromiseRejectBlock) {
        MainActor.assumeIsolated { resolve(session != nil) }
    }

    @objc(prepareSelectedEncounterPage:resolver:rejecter:)
    func prepareSelectedEncounterPage(
        _ entry: NSDictionary, resolver resolve: @escaping RCTPromiseResolveBlock, rejecter _: RCTPromiseRejectBlock,
    ) {
        guard let claim = SelectedEncounterPageClaim(entry) else {
            resolve(nil)
            return
        }
        Task { @MainActor in
            await resolve(session?.prepare(claim))
        }
    }

    @objc(armSelectedEncounterPage:resolver:rejecter:)
    func armSelectedEncounterPage(_ token: String, resolver resolve: RCTPromiseResolveBlock, rejecter _: RCTPromiseRejectBlock) {
        // React schedules these methods on the main queue. Claim and actual
        // resume happen here, so the reply is not an enqueue acknowledgement.
        MainActor.assumeIsolated { resolve(session?.arm(token) == true) }
    }

    @objc(retireSelectedEncounterPage:resolver:rejecter:)
    func retireSelectedEncounterPage(_ token: String, resolver resolve: RCTPromiseResolveBlock, rejecter _: RCTPromiseRejectBlock) {
        MainActor.assumeIsolated {
            session?.retire(token)
            resolve(nil)
        }
    }

    @objc(completeSelectedEncounterPage:resolver:rejecter:)
    func completeSelectedEncounterPage(
        _ token: String, resolver resolve: @escaping RCTPromiseResolveBlock, rejecter _: RCTPromiseRejectBlock,
    ) {
        Task { @MainActor in
            await resolve(session?.complete(token))
        }
    }

    override func invalidate() {
        MainActor.assumeIsolated {
            retired = true
            session?.invalidate()
            session = nil
        }
        super.invalidate()
    }
}
