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
        var credentials = KeychainChatGPTCredentialStore()
        #if OROT_TESTS && targetEnvironment(simulator)
            let fixtureSource = SelectedEncounterDeviceFixture.source
            let client: ChatGPTOAuthClient
            if SelectedEncounterDeviceFixture.isRequested {
                // A malformed fixture launch must not acquire a real transport.
                guard let fixtureSource else { return nil }
                credentials = KeychainChatGPTCredentialStore(service: "com.orot.provider.openai.simulator-fixture")
                client = SelectedEncounterDeviceFixture.client(using: credentials, source: fixtureSource)
            } else {
                client = ChatGPTOAuthClient(credentialStore: credentials)
            }
        #else
            let client = ChatGPTOAuthClient(credentialStore: credentials)
        #endif
        let issuer = CanonicalEncounterPageIssuer(
            store: store,
            settings: { SelectedEncounterSettingsWitness.resolve($0, account: $1, model: $2, store: credentials) },
            protection: protection,
        )
        let owner = SelectedEncounterPageSession(
            issue: {
                #if OROT_TESTS && targetEnvironment(simulator)
                    if let fixtureSource, !SelectedEncounterDetailResponse.accepts($0.source, source: fixtureSource) {
                        return nil
                    }
                #endif
                return issuer.issue($0)
            },
            protection: protection,
            client: client,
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
            #if OROT_TESTS && targetEnvironment(simulator)
                await SelectedEncounterDeviceFixture.holdForDetailProgress(claim)
            #endif
            let token = await currentSession()?.prepare(claim)
            #if OROT_TESTS && targetEnvironment(simulator)
                if token != nil {
                    await SelectedEncounterDeviceFixture.observePrepared()
                }
            #endif
            resolve(token)
        }
    }

    @objc(armSelectedEncounterPage:resolver:rejecter:)
    func armSelectedEncounterPage(_ token: String, resolver resolve: RCTPromiseResolveBlock, rejecter _: RCTPromiseRejectBlock) {
        // React schedules these methods on the main queue. Claim and actual
        // resume happen here, so the reply is not an enqueue acknowledgement.
        MainActor.assumeIsolated {
            #if OROT_TESTS && targetEnvironment(simulator)
                let started = SelectedEncounterDeviceFixture.applyQueuedRevocation() && session?.arm(token) == true
                SelectedEncounterDeviceFixture.observeArm(started)
            #else
                let started = session?.arm(token) == true
            #endif
            resolve(started)
        }
    }

    @objc(retireSelectedEncounterPage:resolver:rejecter:)
    func retireSelectedEncounterPage(_ token: String, resolver resolve: RCTPromiseResolveBlock, rejecter _: RCTPromiseRejectBlock) {
        MainActor.assumeIsolated {
            session?.retire(token)
            #if OROT_TESTS && targetEnvironment(simulator)
                SelectedEncounterDeviceFixture.observeRetirement()
            #endif
            resolve(nil)
        }
    }

    @objc(completeSelectedEncounterPage:resolver:rejecter:)
    func completeSelectedEncounterPage(
        _ token: String, resolver resolve: @escaping RCTPromiseResolveBlock, rejecter _: RCTPromiseRejectBlock,
    ) {
        Task { @MainActor in
            let terminal = await session?.completeTurn(token)
            #if OROT_TESTS && targetEnvironment(simulator)
                SelectedEncounterDeviceFixture.observeCompletion(terminal as? String)
            #endif
            resolve(terminal)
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

#if OROT_TESTS && targetEnvironment(simulator)
    extension SelectedEncounterPageModule {
        @objc(selectedEncounterFixture:resolver:rejecter:)
        func selectedEncounterFixture(
            _ action: String, resolver resolve: RCTPromiseResolveBlock, rejecter _: RCTPromiseRejectBlock,
        ) {
            MainActor.assumeIsolated {
                guard SelectedEncounterDeviceFixture.source != nil else { return resolve(nil) }
                switch action {
                case "seed": resolve(SelectedEncounterDeviceFixture.seedReadyFile())
                case "verify-empty": resolve(SelectedEncounterDeviceFixture.seedReadyFile(create: false))
                case "hold":
                    SelectedEncounterDeviceFixture.hold()
                    resolve(SelectedEncounterDeviceFixture.report())
                case "release":
                    SelectedEncounterDeviceFixture.release()
                    resolve(SelectedEncounterDeviceFixture.report())
                case "revoke-on-arm":
                    SelectedEncounterDeviceFixture.queueRevocation()
                    resolve(SelectedEncounterDeviceFixture.report())
                case "report": resolve(SelectedEncounterDeviceFixture.report())
                default: resolve(nil)
                }
            }
        }
    }
#endif
