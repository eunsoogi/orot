import Foundation
import OpenAIProvider
import React
import UIKit

extension OrotCanonicalEncounterStore: CanonicalEncounterPageReading {}

/// The dedicated V1 bridge is scoped to the originating React runtime.
/// Only the native canonical bootstrap may attach this runtime's issuer.
@objc(OrotSelectedEncounterPageOwner)
final class SelectedEncounterPageModule: RCTEventEmitter {
    @MainActor private let attempts = SelectedEncounterPageAttempts()
    @MainActor private var observingProtection = false
    @MainActor private var canonicalStore: OrotCanonicalEncounterStore?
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
    private func currentSession() -> SelectedEncounterPageSession? {
        if let session, canonicalStore?.isOpen == true {
            return session
        }
        retireSession()
        guard !retired, let moduleRegistry, let store = OrotCanonicalEncounterStore(moduleRegistry: moduleRegistry)
        else { return nil }
        func protection() -> String? {
            let application = UIApplication.shared
            return (application.delegate as? AppDelegate)?.currentEncounterProtectionGeneration(in: application)
        }
        guard protection() != nil else { return nil }
        let credentials = KeychainChatGPTCredentialStore()
        let issuer = CanonicalEncounterPageIssuer(
            store: store,
            settings: { SelectedEncounterSettingsWitness.resolve($0, account: $1, model: $2, store: credentials) },
            protection: protection,
        )
        let owner = SelectedEncounterPageSession(
            issue: { issuer.issue($0) },
            protection: protection,
            client: ChatGPTOAuthClient(credentialStore: credentials),
            attempts: attempts,
        )
        canonicalStore = store
        session = owner
        if !observingProtection {
            observingProtection = true
            // UIKit delivers these on the main queue. Foregrounding again
            // cannot restore a suspended request or the operation ledger.
            let center = NotificationCenter.default
            for name in [UIApplication.willResignActiveNotification, UIApplication.protectedDataWillBecomeUnavailableNotification] {
                center.addObserver(self, selector: #selector(nativeProtectionRetired(_:)), name: name, object: nil)
            }
        }
        return owner
    }

    @objc private func nativeProtectionRetired(_: Notification) {
        MainActor.assumeIsolated { retireSession() }
    }

    @MainActor
    private func retireSession() {
        session?.invalidate()
        session = nil
        canonicalStore = nil
    }

    @objc(hasSelectedEncounterPageIssuer:rejecter:)
    func hasSelectedEncounterPageIssuer(_ resolve: RCTPromiseResolveBlock, rejecter _: RCTPromiseRejectBlock) {
        MainActor.assumeIsolated { resolve(currentSession() != nil) }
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
            await resolve(currentSession()?.prepare(claim))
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
            retireSession()
            NotificationCenter.default.removeObserver(self)
            observingProtection = false
        }
        super.invalidate()
    }
}
